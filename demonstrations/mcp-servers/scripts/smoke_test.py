"""End-to-end smoke test against a running FMR ticketing MCP server.

Start the server first (``uv run main.py``), then in a second terminal:

    uv run python scripts/smoke_test.py

Exits non-zero if any check fails.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
from datetime import date, timedelta

from fastmcp import Client

SERVER_URL = os.environ.get("FMR_SMOKE_URL", "http://127.0.0.1:8005/mcp")
TICKET_ID_RE = re.compile(r"^FMR-TKT-\d{7}$")

_failures: list[str] = []


def check(label: str, condition: bool, detail: str = "") -> None:
    """Record and report a single assertion."""
    if condition:
        print(f"  [PASS] {label}")
    else:
        print(f"  [FAIL] {label}{f' -- {detail}' if detail else ''}")
        _failures.append(label)


def resource_json(result) -> dict:
    """Extract the JSON payload from a read_resource result."""
    contents = getattr(result, "contents", result)
    first = contents[0]
    return json.loads(first.text)


async def main() -> int:
    print(f"\nConnecting to {SERVER_URL}\n")

    async with Client(SERVER_URL) as client:
        # -- 1. surface -----------------------------------------------------
        print("1. Server surface")
        tools = await client.list_tools()
        resources = await client.list_resources()
        templates = await client.list_resource_templates()
        prompts = await client.list_prompts()

        tool_names = sorted(t.name for t in tools)
        check("6 tools registered", len(tools) == 6, f"got {len(tools)}: {tool_names}")
        check("2 static resources", len(resources) == 2, f"got {len(resources)}")
        check("4 resource templates", len(templates) == 4, f"got {len(templates)}")
        check("4 prompts", len(prompts) == 4, f"got {len(prompts)}")
        check(
            "expected tool names",
            tool_names
            == [
                "close_ticket",
                "get_ticket",
                "get_ticket_statistics",
                "register_ticket",
                "search_tickets",
                "update_ticket",
            ],
            str(tool_names),
        )

        # -- 2. register ----------------------------------------------------
        print("\n2. register_ticket")
        created = (
            await client.call_tool(
                "register_ticket",
                {
                    "title": "Smoke test: LOGIN redirect loop",
                    "description": "Smoke test ticket exercising the LOGIN flow end to end.",
                    "registered_by": "smoke.tester",
                    "priority": "HIGH",
                },
            )
        ).structured_content
        ticket_id = created["ticket_id"]
        check("ticket id matches FMR-TKT-#######", bool(TICKET_ID_RE.match(ticket_id)), ticket_id)
        check("new ticket is OPEN", created["status"] == "OPEN", created["status"])
        check("registered_date populated", bool(created["registered_date"]))
        print(f"       -> {ticket_id}")

        # -- 3. get ---------------------------------------------------------
        print("\n3. get_ticket")
        fetched = (await client.call_tool("get_ticket", {"ticket_id": ticket_id})).structured_content
        check("round-trips by id", fetched["ticket_id"] == ticket_id)

        try:
            await client.call_tool("get_ticket", {"ticket_id": "FMR-TKT-9999999"})
            check("unknown id raises", False, "no error raised")
        except Exception as exc:
            check("unknown id raises", "9999999" in str(exc), str(exc))

        # -- 4. search ------------------------------------------------------
        print("\n4. search_tickets")
        # Lowercase query against an uppercase title proves case-insensitive matching.
        by_text = (await client.call_tool("search_tickets", {"query": "login"})).structured_content
        check(
            "case-insensitive partial match finds the ticket",
            any(t["ticket_id"] == ticket_id for t in by_text["tickets"]),
            f"total={by_text['total']}",
        )

        by_desc = (await client.call_tool("search_tickets", {"query": "END TO END"})).structured_content
        check("matches description too", by_desc["total"] >= 1, f"total={by_desc['total']}")

        by_dev = (await client.call_tool("search_tickets", {"registered_by": "SMOKE.TESTER"})).structured_content
        check("developer filter is case-insensitive", by_dev["total"] >= 1, f"total={by_dev['total']}")

        today = date.today()
        in_range = (
            await client.call_tool(
                "search_tickets",
                {
                    "from_date": (today - timedelta(days=1)).isoformat(),
                    "to_date": today.isoformat(),
                    "status": "OPEN",
                },
            )
        ).structured_content
        check(
            "date range + status finds today's ticket",
            any(t["ticket_id"] == ticket_id for t in in_range["tickets"]),
            f"total={in_range['total']}",
        )

        out_of_range = (
            await client.call_tool(
                "search_tickets", {"to_date": (today - timedelta(days=365)).isoformat()}
            )
        ).structured_content
        check("date range excludes newer tickets", out_of_range["total"] == 0, f"total={out_of_range['total']}")

        wildcard = (await client.call_tool("search_tickets", {"query": "%"})).structured_content
        check("LIKE wildcards are escaped", wildcard["total"] == 0, f"total={wildcard['total']}")

        try:
            await client.call_tool("search_tickets", {"from_date": "not-a-date"})
            check("bad date raises", False, "no error raised")
        except Exception as exc:
            check("bad date raises", "date" in str(exc).lower(), str(exc))

        paged = (await client.call_tool("search_tickets", {"limit": 3, "offset": 0})).structured_content
        check("limit is honoured", paged["returned"] <= 3, f"returned={paged['returned']}")
        check("total exceeds page size", paged["total"] > paged["returned"], f"total={paged['total']}")

        # -- 5. update ------------------------------------------------------
        print("\n5. update_ticket")
        updated = (
            await client.call_tool(
                "update_ticket",
                {"ticket_id": ticket_id, "status": "IN_PROGRESS", "handled_by": "smoke.owner"},
            )
        ).structured_content
        check("status updated", updated["status"] == "IN_PROGRESS", updated["status"])
        check("assignee updated", updated["handled_by"] == "smoke.owner", str(updated["handled_by"]))
        check("updated_date stamped", bool(updated["updated_date"]))

        try:
            await client.call_tool("update_ticket", {"ticket_id": ticket_id})
            check("empty update raises", False, "no error raised")
        except Exception as exc:
            check("empty update raises", "no fields" in str(exc).lower(), str(exc))

        # -- 6. close -------------------------------------------------------
        print("\n6. close_ticket")
        closed = (
            await client.call_tool(
                "close_ticket",
                {
                    "ticket_id": ticket_id,
                    "closed_by": "smoke.owner",
                    "remarks": "Verified by the automated smoke test.",
                },
            )
        ).structured_content
        check("status is CLOSED", closed["status"] == "CLOSED", closed["status"])
        check("closed_date stamped", bool(closed["closed_date"]))
        check("closure note appended", "smoke.owner" in (closed["remarks"] or ""), str(closed["remarks"]))

        try:
            await client.call_tool(
                "close_ticket",
                {"ticket_id": ticket_id, "closed_by": "smoke.owner", "remarks": "Second attempt."},
            )
            check("double close raises", False, "no error raised")
        except Exception as exc:
            check("double close raises", "already closed" in str(exc).lower(), str(exc))

        try:
            await client.call_tool("update_ticket", {"ticket_id": ticket_id, "priority": "LOW"})
            check("editing a closed ticket raises", False, "no error raised")
        except Exception as exc:
            check("editing a closed ticket raises", "closed" in str(exc).lower(), str(exc))

        reopened = (
            await client.call_tool("update_ticket", {"ticket_id": ticket_id, "status": "OPEN"})
        ).structured_content
        check("reopen clears closed_date", reopened["closed_date"] is None, str(reopened["closed_date"]))

        # -- 7. statistics --------------------------------------------------
        print("\n7. get_ticket_statistics")
        stats = (await client.call_tool("get_ticket_statistics", {})).structured_content
        check("total is positive", stats["total"] > 0, str(stats["total"]))
        check(
            "all statuses present in breakdown",
            set(stats["by_status"]) == {"OPEN", "IN_PROGRESS", "CLOSED"},
            str(stats["by_status"]),
        )
        check(
            "all priorities present in breakdown",
            set(stats["by_priority"]) == {"LOW", "MEDIUM", "HIGH"},
            str(stats["by_priority"]),
        )

        # -- 8. resources ---------------------------------------------------
        print("\n8. resources")
        one = resource_json(await client.read_resource(f"tickets://ticket/{ticket_id}"))
        check("tickets://ticket/{id}", one["ticket_id"] == ticket_id)

        open_set = resource_json(await client.read_resource("tickets://status/OPEN"))
        check("tickets://status/{status}", open_set["count"] >= 1, str(open_set["count"]))

        dev_set = resource_json(await client.read_resource("tickets://developer/smoke.tester"))
        check("tickets://developer/{name}", dev_set["count"] >= 1, str(dev_set["count"]))

        recent = resource_json(await client.read_resource("tickets://list/recent?limit=5"))
        check("tickets://list/recent query params", recent["count"] <= 5, str(recent["count"]))

        recent_open = resource_json(
            await client.read_resource("tickets://list/recent?limit=50&status=CLOSED")
        )
        check(
            "recent status filter",
            all(t["status"] == "CLOSED" for t in recent_open["tickets"]),
            str(recent_open["count"]),
        )

        stats_res = resource_json(await client.read_resource("tickets://summary/stats"))
        check("tickets://summary/stats", stats_res["total"] == stats["total"])

        schema_res = resource_json(await client.read_resource("tickets://meta/schema"))
        check("tickets://meta/schema statuses", schema_res["statuses"] == ["OPEN", "IN_PROGRESS", "CLOSED"])
        check("tickets://meta/schema id format", schema_res["ticket_id_format"] == "FMR-TKT-0000000")

        # -- 9. prompts -----------------------------------------------------
        print("\n9. prompts")
        triage = await client.get_prompt("triage_ticket", {"ticket_id": ticket_id})
        triage_text = " ".join(str(m.content) for m in triage.messages)
        check("triage_ticket embeds the ticket", "Smoke test: LOGIN redirect loop" in triage_text)
        check("triage_ticket has 2 messages", len(triage.messages) == 2, str(len(triage.messages)))

        standup = await client.get_prompt("daily_standup_summary", {"developer": "smoke.tester", "days": "7"})
        standup_text = " ".join(str(m.content) for m in standup.messages)
        check("daily_standup_summary embeds data", "smoke.tester" in standup_text)

        bug = await client.get_prompt(
            "draft_bug_report", {"component": "auth-service", "symptom": "timeout on refresh"}
        )
        check("draft_bug_report renders", "auth-service" in str(bug.messages[0].content))

        closure = await client.get_prompt(
            "ticket_closure_review", {"ticket_id": ticket_id, "resolution": "Fixed the redirect."}
        )
        check("ticket_closure_review renders", ticket_id in str(closure.messages[0].content))

        # -- 10. concurrency -------------------------------------------------
        print("\n10. concurrent registration (20 parallel calls)")
        results = await asyncio.gather(
            *(
                client.call_tool(
                    "register_ticket",
                    {
                        "title": f"Concurrency probe {i:02d}",
                        "description": f"Parallel registration probe number {i}.",
                        "registered_by": "load.tester",
                        "priority": "LOW",
                    },
                )
                for i in range(20)
            ),
            return_exceptions=True,
        )
        errors = [r for r in results if isinstance(r, BaseException)]
        check("no errors under concurrency", not errors, str(errors[:2]))

        ids = [r.structured_content["ticket_id"] for r in results if not isinstance(r, BaseException)]
        check("20 tickets created", len(ids) == 20, str(len(ids)))
        check("all ids unique", len(set(ids)) == len(ids), f"{len(set(ids))} unique of {len(ids)}")
        check("all ids well-formed", all(TICKET_ID_RE.match(i) for i in ids))

        numbers = sorted(int(i.rsplit("-", 1)[1]) for i in ids)
        check(
            "ids are gap-free and sequential",
            numbers == list(range(numbers[0], numbers[0] + 20)),
            f"{numbers[0]}..{numbers[-1]}",
        )

    print("\n" + "=" * 60)
    if _failures:
        print(f"FAILED: {len(_failures)} check(s) -> {_failures}")
        return 1
    print("All checks passed.")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
