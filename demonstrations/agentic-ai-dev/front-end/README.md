# FMR Agent — Web UI

Plain HTML, CSS and vanilla JavaScript. No frameworks, no build step, no dependencies.
ES modules only, which is why it must be served over `http://` rather than opened
from the filesystem.

## Run

```bash
# 1. the API must be up on :9890
python back-end/main.py            # or: docker compose -f back-end/docker-compose.yml up -d

# 2. serve the UI
cd front-end
python -m http.server 5500
```

Open **http://localhost:5500/login.html** and click a demo account button — it fills the
form, then press Sign in. All four seeded accounts share the password `Demo@12345`.

## Files

```
login.html          sign-in card, demo credential buttons, API health dot
app.html            three-column workspace shell
css/styles.css      design tokens + every component
js/config.js        API base URL, demo accounts, sample prompts
js/api.js           fetch wrapper: bearer header, 401 redirect, typed errors
js/stream.js        SSE over fetch — the native EventSource cannot send auth headers
js/login.js         login page behaviour
js/app.js           sidebar, thread, approval card, turn detail
```

## What the screen shows

**Left** — your conversations, with turn counts and an amber badge when one is waiting on
an approval. **Centre** — the thread; under every assistant answer sit chips for the
guardrail topic, each tool that ran with its duration, and each fund document that backed
the answer. **Right** — the full turn envelope: tool arguments and results, document
excerpts with relevance scores, all three harm scores, token usage, and the trace id with
a link straight into Jaeger.

Toggle **Stream response** to switch between `/chat/stream` and `/chat`. Both render
identically — the streaming path's final `done` frame carries the same envelope the JSON
endpoint returns, so the two cannot drift.

A refused request renders as a red card in the thread with its category scores, not as an
error popup: the turn genuinely happened and is recorded server-side.

When the agent wants to register a ticket it pauses, and an approval card appears inline
with **Approve**, **Edit** and **Reject**. Edit turns the proposed arguments into editable
fields in place. Once resolved the card stays in the transcript, greyed out and stamped
with the decision.

## Notes

- `js/config.js` holds the API and Jaeger URLs. Change them there if you move either service.
- The token lives in `localStorage`. Any 401 clears it and returns you to the login page with
  an explanation; **Sign out** also revokes it server-side, so a copied token stops working
  rather than merely being forgotten.
- Selecting an older conversation shows its metadata but an empty transcript. The API has no
  history endpoint — messages live in the agent's checkpointer — so the client cannot replay
  them. The agent still remembers: ask a follow-up and it answers in context.
- SSE frames from `sse-starlette` are **CRLF**-terminated, so `js/stream.js` splits on
  `/\r?\n\r?\n/`. Splitting on `\n\n` silently yields nothing.
