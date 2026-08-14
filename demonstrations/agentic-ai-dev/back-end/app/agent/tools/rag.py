"""Retrieval over the mutual fund factsheet corpus.

Two tools, because they answer two genuinely different questions:

* :func:`search_mf_documents` - *semantic*. Free-text meaning match, optionally
  narrowed by category or risk level.
* :func:`find_similar_mf_documents` - *similarity*. Takes a fund's own centroid
  vector and returns its nearest neighbours, excluding itself.

Both emit structured JSON with fund attribution, which is what lets the API
report ``rag_sources`` without a second retrieval pass.
"""

from __future__ import annotations

import json
import logging
from difflib import get_close_matches
from pathlib import Path
from typing import Any, Literal

from langchain.tools import tool
from langchain_chroma import Chroma
from langgraph.config import get_stream_writer

from app.agent.llm import build_embeddings
from app.agent.telemetry import instrument, instrumented
from app.core.config import get_settings

log = logging.getLogger("fmr.agent")

# Populated by build_rag_tools(); module-level so the tool closures can reach them.
_vectorstore: Chroma | None = None
_fund_names: list[str] = []


class CorpusUnavailableError(RuntimeError):
    """The Chroma collection is missing or empty."""


def get_vectorstore() -> Chroma:
    if _vectorstore is None:
        msg = "Vector store has not been initialised; call build_rag_tools() first."
        raise CorpusUnavailableError(msg)
    return _vectorstore


def corpus_stats() -> dict[str, Any]:
    """Health-check summary of the indexed corpus."""
    if _vectorstore is None:
        return {"status": "uninitialised", "chunks": 0, "funds": 0}
    try:
        return {
            "status": "ready",
            "chunks": _vectorstore._collection.count(),
            "funds": len(_fund_names),
        }
    except Exception as exc:  # noqa: BLE001
        return {"status": "error", "detail": str(exc), "chunks": 0, "funds": 0}


def _load_catalog(docs_dir: Path) -> dict[str, dict[str, Any]]:
    catalog_path = docs_dir / "catalog.json"
    if not catalog_path.exists():
        log.warning("catalog.json not found at %s - fund metadata will be sparse", catalog_path)
        return {}
    records = json.loads(catalog_path.read_text(encoding="utf-8"))
    return {rec["source_file"]: rec for rec in records}


def ingest_corpus(*, force: bool = False) -> int:
    """Embed every factsheet into Chroma. Idempotent unless ``force=True``.

    Returns the number of chunks in the collection.
    """
    settings = get_settings()
    store = get_vectorstore()

    existing = store._collection.count()
    if existing and not force:
        log.info("corpus already indexed: %d chunks", existing)
        return existing
    if force and existing:
        store.reset_collection()

    from langchain_community.document_loaders import PyPDFLoader
    from langchain_text_splitters import RecursiveCharacterTextSplitter

    docs_dir = settings.mf_docs_dir
    pdfs = sorted(docs_dir.glob("*.pdf"))
    if not pdfs:
        msg = f"No factsheet PDFs found in {docs_dir}. Run generate_mf_documents.py first."
        raise CorpusUnavailableError(msg)

    catalog = _load_catalog(docs_dir)
    splitter = RecursiveCharacterTextSplitter(
        chunk_size=1000, chunk_overlap=150, separators=["\n\n", "\n", ". ", " ", ""]
    )

    chunks = []
    for pdf in pdfs:
        meta = catalog.get(pdf.name, {})
        for doc in splitter.split_documents(PyPDFLoader(str(pdf)).load()):
            doc.metadata.update(
                {
                    "source_file": pdf.name,
                    "fund_id": meta.get("fund_id", ""),
                    "fund_name": meta.get("fund_name", ""),
                    "amc": meta.get("amc", ""),
                    "category": meta.get("category", ""),
                    "sub_category": meta.get("sub_category", ""),
                    "risk_level": meta.get("risk_level", ""),
                    "fund_manager": meta.get("fund_manager", ""),
                    "benchmark": meta.get("benchmark", ""),
                    "expense_ratio": float(meta.get("expense_ratio", 0.0)),
                    "doc_type": meta.get("doc_type", "factsheet"),
                }
            )
            chunks.append(doc)

    store.add_documents(chunks)
    log.info("embedded %d chunks from %d factsheets", len(chunks), len(pdfs))
    return len(chunks)


def _resolve_fund_name(query: str) -> str | None:
    """Map a loose reference like 'bluechip' onto an exact catalog fund name."""
    lowered = query.lower().strip()
    for name in _fund_names:
        if lowered == name.lower():
            return name
    partial = [n for n in _fund_names if lowered in n.lower() or n.lower() in lowered]
    if partial:
        return partial[0]
    fuzzy = get_close_matches(query, _fund_names, n=1, cutoff=0.4)
    return fuzzy[0] if fuzzy else None


def _emit(message: str) -> None:
    """Push a progress line onto the custom stream, if inside a graph run."""
    try:
        get_stream_writer()({"progress": message})
    except Exception:  # noqa: BLE001 - called outside a graph run; nothing to write to
        pass


@tool
@instrumented
def search_mf_documents(
    query: str,
    category: Literal["Equity", "Debt", "Hybrid", "Index"] | None = None,
    risk_level: str | None = None,
    k: int = 4,
) -> str:
    """Semantic search across the mutual fund factsheet library.

    Use this for any question about fund objectives, strategies, holdings, sector
    allocation, performance, expense ratios, risk profiles, exit loads or taxation.

    Args:
        query: What to look for, in natural language.
        category: Optionally restrict to one fund category.
        risk_level: Optionally restrict by riskometer reading, e.g. "Very High".
        k: Number of chunks to return (1-10).
    """
    _emit(f"Searching fund documents for: {query}")

    clauses: list[dict[str, Any]] = []
    if category:
        clauses.append({"category": {"$eq": category}})
    if risk_level:
        clauses.append({"risk_level": {"$eq": risk_level}})
    where = clauses[0] if len(clauses) == 1 else ({"$and": clauses} if clauses else None)

    hits = get_vectorstore().similarity_search_with_relevance_scores(
        query, k=max(1, min(k, 10)), filter=where
    )
    instrument("retrieval_results").record(len(hits), {"tool": "search_mf_documents"})
    _emit(f"Found {len(hits)} matching passages")

    if not hits:
        return "No matching passages found. Try relaxing the category or risk level filter."

    return json.dumps(
        [
            {
                "fund_name": doc.metadata.get("fund_name"),
                "category": doc.metadata.get("category"),
                "sub_category": doc.metadata.get("sub_category"),
                "risk_level": doc.metadata.get("risk_level"),
                "expense_ratio": doc.metadata.get("expense_ratio"),
                "source_file": doc.metadata.get("source_file"),
                "relevance": round(score, 4),
                "excerpt": doc.page_content.strip(),
            }
            for doc, score in hits
        ],
        indent=2,
    )


@tool
@instrumented
def find_similar_mf_documents(fund_name: str, k: int = 3) -> str:
    """Find mutual funds similar to a given fund.

    Computes the reference fund's centroid vector from its indexed chunks and
    returns the nearest other funds. Use for "funds like X", "alternatives to X",
    or "comparable schemes" questions.

    Args:
        fund_name: The reference fund. Partial names are resolved automatically.
        k: How many similar funds to return (1-6).
    """
    resolved = _resolve_fund_name(fund_name)
    if resolved is None:
        return f"Unknown fund '{fund_name}'. Available funds: {', '.join(_fund_names)}"

    store = get_vectorstore()
    _emit(f"Locating vectors for {resolved}")
    stored = store._collection.get(where={"fund_name": {"$eq": resolved}}, include=["embeddings"])
    vectors = stored.get("embeddings")
    if vectors is None or len(vectors) == 0:
        return f"No indexed content found for '{resolved}'."

    # Average the fund's chunk embeddings into a single representative vector.
    centroid = [sum(col) / len(vectors) for col in zip(*vectors, strict=False)]

    _emit(f"Searching for funds similar to {resolved}")
    neighbours = store.similarity_search_by_vector(
        centroid, k=k * 6, filter={"fund_name": {"$ne": resolved}}
    )

    # Collapse chunk-level hits to one entry per fund, preserving rank order.
    seen: dict[str, dict[str, Any]] = {}
    for doc in neighbours:
        name = doc.metadata.get("fund_name")
        if name and name not in seen:
            seen[name] = {
                "fund_name": name,
                "category": doc.metadata.get("category"),
                "sub_category": doc.metadata.get("sub_category"),
                "risk_level": doc.metadata.get("risk_level"),
                "expense_ratio": doc.metadata.get("expense_ratio"),
                "benchmark": doc.metadata.get("benchmark"),
                "source_file": doc.metadata.get("source_file"),
            }
        if len(seen) >= max(1, min(k, 6)):
            break

    instrument("retrieval_results").record(len(seen), {"tool": "find_similar_mf_documents"})
    return json.dumps({"reference_fund": resolved, "similar_funds": list(seen.values())}, indent=2)


# Tool names whose output carries RAG source attribution, used by the runner.
RAG_TOOL_NAMES = frozenset({"search_mf_documents", "find_similar_mf_documents"})


def build_rag_tools() -> list[Any]:
    """Open the persisted Chroma collection, index if needed, return the tools."""
    global _vectorstore, _fund_names

    settings = get_settings()
    settings.chroma_persist_dir.mkdir(parents=True, exist_ok=True)

    _vectorstore = Chroma(
        collection_name=settings.chroma_collection,
        embedding_function=build_embeddings(),
        persist_directory=str(settings.chroma_persist_dir),
        # OpenAI embeddings are unit-normalised, so cosine is the correct metric.
        # Chroma defaults to L2, which pushes relevance scores outside [0, 1].
        collection_metadata={"hnsw:space": "cosine"},
    )

    catalog = _load_catalog(settings.mf_docs_dir)
    _fund_names = [rec["fund_name"] for rec in catalog.values()]

    ingest_corpus()
    log.info("rag ready: %s", corpus_stats())
    return [search_mf_documents, find_similar_mf_documents]
