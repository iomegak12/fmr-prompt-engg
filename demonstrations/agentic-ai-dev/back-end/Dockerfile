# syntax=docker/dockerfile:1.7
# ===========================================================================
# Stage 1 - builder: resolve and install dependencies into a self-contained
# virtualenv. uv is used for the install, then discarded with the stage.
# ===========================================================================
FROM python:3.12-slim AS builder

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PROJECT_ENVIRONMENT=/opt/venv

# uv ships as a static binary; copying it beats a pip install.
COPY --from=ghcr.io/astral-sh/uv:0.9.16 /uv /usr/local/bin/uv

WORKDIR /build

# Dependency layer first so application edits do not invalidate the install.
COPY pyproject.toml uv.lock* ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --no-install-project --no-dev

# ===========================================================================
# Stage 2 - runtime: slim base, virtualenv copied in, no build tooling.
# ===========================================================================
FROM python:3.12-slim AS runtime

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    VIRTUAL_ENV=/opt/venv \
    HOST=0.0.0.0 \
    PORT=9890

# curl is needed by HEALTHCHECK; nothing else is installed.
RUN apt-get update \
    && apt-get install --no-install-recommends -y curl \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 fmr \
    && useradd --system --uid 1001 --gid fmr --create-home fmr

COPY --from=builder --chown=fmr:fmr /opt/venv /opt/venv

WORKDIR /srv/api
COPY --chown=fmr:fmr app ./app
COPY --chown=fmr:fmr main.py pyproject.toml ./

# /srv/data  - read-only bind mount of the source factsheets from the host
# /srv/state  - named volume for every SQLite database and the Chroma index.
#
# The databases MUST NOT live on a host bind mount: SQLite's locking and WAL
# journalling are unreliable across Docker Desktop's Windows/macOS filesystem
# bridge, which surfaces as "sqlite3.OperationalError: disk I/O error". A named
# volume is container-native storage and behaves correctly.
RUN mkdir -p /srv/data /srv/state     && chown -R fmr:fmr /srv/data /srv/state /srv/api

USER fmr
EXPOSE 9890

HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
    CMD curl -fsS "http://127.0.0.1:${PORT}/health" || exit 1

# Exec form: the process gets PID 1 and receives SIGTERM directly, which is
# what makes `docker stop` drain cleanly instead of being killed after 10s.
CMD ["python", "main.py"]
