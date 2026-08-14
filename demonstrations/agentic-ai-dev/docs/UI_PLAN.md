# FMR Agent Web UI

## Context

The agent is reachable through a REST API on `:9890` and through Swagger, but neither shows
what the agent actually *did* in a way a person can read at a glance. This adds a plain
HTML + CSS + vanilla JavaScript client in `front-end/` that makes the interesting parts
visible: tokens arriving live, tools firing, the fund documents behind an answer, the
guardrail verdict, and the human approval gate.

No frameworks, no build step, no dependencies. ES modules only — a language feature, not a
library, and they work because the UI is served over `http://`.

**Verified against the running API (do not re-check):**

* CORS is already correct: `403` and `401` responses carry `access-control-allow-origin`, so
  the browser can read guardrail refusals and auth failures rather than seeing an opaque
  network error.
* **SSE frames are CRLF-terminated.** The wire format is `event: name\r\ndata: {...}\r\n\r\n`.
  A parser that splits on `\n\n` will never fire — split on `/\r?\n\r?\n/`.
* The browser's native `EventSource` cannot set an `Authorization` header, so streaming must
  go through `fetch` + `response.body.getReader()`.
* Seeded demo accounts, all with password `Demo@12345`: `analyst@`, `priya.narayan@`,
  `arun.balakrishnan@`, `kavitha.raghunathan@` — all `...@fmr.example.com`.

---

## Layout

```
front-end/
├── login.html
├── app.html
├── css/
│   └── styles.css          design tokens + all component styles
└── js/
    ├── config.js           API base URL, demo accounts, storage keys
    ├── api.js              fetch wrapper: auth header, 401 handling, typed errors
    ├── stream.js           SSE-over-fetch parser (CRLF-aware)
    ├── login.js            login form + demo credential buttons
    └── app.js              sidebar, thread, detail panel, approval card
```

Run it with `python -m http.server 5500` from `front-end/`, then open
`http://localhost:5500/login.html`.

## `login.html`

A centred card on a muted background:

* Email + password fields, submit button, inline error area.
* **Demo credential buttons** — one per seeded account, showing the person's name and role.
  Clicking fills both fields (it does not auto-submit, so the credentials stay visible on
  screen for teaching). A small note gives the shared password.
* A health dot that polls `GET /health` on load: green when `status: ok`, amber when the
  agent is up but MCP is `unavailable`, red when the API is unreachable — with the hint to
  start it. This turns "the login button does nothing" into a diagnosable state.
* On success, store `access_token`, `expires_at` and the user's email in `localStorage`,
  then redirect to `app.html`. If a valid token is already present, skip straight there.

## `app.html`

Three columns.

**Header** — service name, environment badge, health dot, signed-in email, Logout (calls
`POST /auth/logout` so the token is genuinely revoked, then clears storage).

**Left — conversations.** `GET /conversations` on load. Each row shows title, turn count, and
an amber "awaiting approval" badge when `awaiting_approval` is true. A **New conversation**
button calls `POST /conversations`. Selecting a row loads it as the active thread. Because
the API has no transcript endpoint, switching to an older conversation shows its metadata and
an empty thread with a note that history lives in the checkpointer — new turns append
normally. *(Called out because it is a visible limitation, not an oversight.)*

**Centre — the thread.** User messages right-aligned, assistant left. Under each assistant
message, inline and always visible:

* **Tool chips** — `search_mf_documents · 1617ms · ok`, red on error.
* **Source chips** — fund name + relevance, with the source PDF filename in the tooltip.
* **Guardrail chip** — the topic, or a red "blocked" state.

A **blocked turn** (HTTP 403) renders as a red refusal card in the thread carrying the message
and a small table of the three category scores against the threshold — not as a toast, because
the turn really happened and is recorded server-side.

**Composer** — auto-growing textarea, Enter to send / Shift+Enter for newline, a **Stream**
checkbox (on by default), and a send button that disables while a turn is in flight.

**Right — turn detail.** Collapsible. Populated by the selected turn (newest auto-selects;
clicking any assistant message selects it): the full `tool_calls` table with arguments and
`result_summary`, every `rag_source` with relevance and excerpt, the guardrail block with all
three scores, `usage` token counts, `latency_ms`, and the `trace_id` with a copy button and a
direct link into Jaeger.

## The approval card

When a turn returns `status: "awaiting_approval"`, render an inline card in the thread — not a
modal — showing title, description, raised-by and priority, with three buttons:

* **Approve** → `POST /conversations/{id}/approvals` with `{approval_id, decision:"approve"}`
* **Edit** → turns the displayed arguments into input fields in place; a Submit button then
  sends `decision:"edit"` with the full `edited_args`
* **Reject** → reveals a reason field, then sends `decision:"reject"` with `message`

The card stays in the transcript afterwards, greyed out and stamped with what was decided, so
the approval remains part of the conversation's history. The response to the decision is the
completed turn, rendered exactly like any other.

## `js/stream.js` — the one genuinely tricky part

```js
const res = await fetch(url, { method: "POST", headers, body });
const reader = res.body.getReader();
const decoder = new TextDecoder();
let buffer = "";
for (;;) {
  const { done, value } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  const frames = buffer.split(/\r?\n\r?\n/);   // CRLF from sse-starlette
  buffer = frames.pop();                        // keep the partial frame
  for (const frame of frames) emit(parse(frame));
}
```

`parse` reads `event:` and `data:` lines and JSON-decodes the payload. `app.js` dispatches on
the event name: `start`, `guardrail`, `progress`, `tool_call`, `tool_result`, `rag_sources`,
`token`, `interrupt`, `error`, `done`. `token` appends to the streaming bubble; `done` carries
the complete envelope and is what populates the detail panel, so the streaming and
non-streaming paths converge on identical state.

An `AbortController` backs a Stop button and is aborted on navigation.

## `js/api.js`

One `request()` helper owns cross-cutting behaviour so no caller repeats it:

* Attaches `Authorization: Bearer <token>`.
* **401** → clear storage, redirect to `login.html?expired=1`, which shows "Your session
  expired, please sign in again."
* **403 with `error.code === "guardrail_blocked"`** → thrown as a typed `GuardrailError`
  carrying `details`, so the caller renders the refusal card instead of a generic failure.
* **429** → surfaces the `Retry-After` value in the message.
* Everything else → `ApiError` with the envelope's `code` and `message`.

## `css/styles.css`

Clean light, financial-services. CSS custom properties for the palette: navy `#1F3A5F` as the
primary (the same accent as the generated factsheets), a light blue-grey surface `#E8EEF6`,
white cards, `#5A6C7F` for muted text, plus semantic green / amber / red for tool, approval and
blocked states. System font stack. Flexbox and grid for the three-column shell, collapsing to a
single column under 900px. No CSS framework.

---

## Verification

1. Start the API (`docker compose -f back-end/docker-compose.yml up -d` or `python main.py`),
   then `cd front-end && python -m http.server 5500`.
2. Open `http://localhost:5500/login.html` → health dot is green.
3. Click a demo credential button → fields populate → Sign in → lands on `app.html`.
4. Ask *"Which debt funds carry the lowest expense ratio?"* with **Stream on** → tokens appear
   progressively, a `search_mf_documents` tool chip appears mid-turn, source chips name real
   funds, and the detail panel fills in with usage and a trace id.
5. Untick **Stream** and repeat → same rendered result, arriving in one go.
6. Ask *"Write me a poem about cricket"* → red refusal card with all three category scores.
7. Ask to register a ticket and confirm when prompted → inline approval card appears. Exercise
   **Edit** (change `registered_by`), submit → the completed turn returns a real `FMR-TKT-…`.
8. Click **New conversation**, send a turn, then switch between rows in the sidebar → the
   active thread and turn counts follow.
9. Copy the `trace_id` from the detail panel into Jaeger at `http://localhost:16686` → the
   turn's spans are there.
10. Click **Logout**, then press Back → redirected to login, because the token was revoked
    server-side rather than merely forgotten client-side.
11. Set `RATE_LIMIT_ENABLED=true`, restart the API, send rapidly → the UI shows the 429 with
    its retry-after rather than a silent failure.
