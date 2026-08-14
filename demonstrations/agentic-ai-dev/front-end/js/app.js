/**
 * The chat workspace: conversation sidebar, message thread, approval gate and
 * turn-detail panel.
 *
 * The streaming and non-streaming paths converge deliberately. Streaming paints
 * incrementally, but the final `done` frame carries the same envelope the JSON
 * endpoint returns, so both finish by calling `finishTurn()` with identical
 * data and the UI cannot drift between the two.
 */

import { JAEGER_BASE, SAMPLE_PROMPTS } from "./config.js";
import { GuardrailError, api, session } from "./api.js";
import { streamApproval, streamChat } from "./stream.js";

/* Anything below here needs a session. */
if (!session.isValid) {
  window.location.replace("login.html?reason=expired");
}

/* --------------------------------------------------------------- elements */

const el = {
  workspace: document.getElementById("workspace"),
  thread: document.getElementById("thread"),
  input: document.getElementById("input"),
  send: document.getElementById("send"),
  stop: document.getElementById("stop"),
  streamToggle: document.getElementById("stream-toggle"),
  starters: document.getElementById("starters"),
  convList: document.getElementById("conv-list"),
  convCount: document.getElementById("conv-count"),
  newConv: document.getElementById("new-conv"),
  detailBody: document.getElementById("detail-body"),
  toggleDetail: document.getElementById("toggle-detail"),
  closeDetail: document.getElementById("close-detail"),
  health: document.getElementById("health"),
  envBadge: document.getElementById("env-badge"),
  userLabel: document.getElementById("user-label"),
  logout: document.getElementById("logout"),
  toasts: document.getElementById("toasts"),
};

const state = {
  conversationId: null,
  conversations: [],
  busy: false,
  controller: null,
  turns: new Map(), // turn_id -> envelope
  selectedTurn: null,
};

el.userLabel.textContent = session.fullName || session.email;

/* ---------------------------------------------------------------- helpers */

const h = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function toast(message, kind = "error") {
  const node = h("div", `toast ${kind}`, message);
  el.toasts.appendChild(node);
  setTimeout(() => node.remove(), 7000);
}

function scrollThread() {
  el.thread.scrollTop = el.thread.scrollHeight;
}

/** Render the light markdown the model actually emits: **bold** and paragraphs. */
function renderAnswer(container, text) {
  container.textContent = "";
  const [body, ...disclaimerParts] = String(text).split(/\n---\n/);

  const bolded = document.createDocumentFragment();
  for (const piece of body.split(/(\*\*[^*]+\*\*)/g)) {
    if (piece.startsWith("**") && piece.endsWith("**") && piece.length > 4) {
      bolded.appendChild(h("strong", null, piece.slice(2, -2)));
    } else if (piece) {
      bolded.appendChild(document.createTextNode(piece));
    }
  }
  container.appendChild(bolded);

  if (disclaimerParts.length) {
    container.appendChild(h("span", "disclaimer", disclaimerParts.join("\n").trim()));
  }
}

/* ------------------------------------------------------------- thread bits */

function addUserMessage(text) {
  const wrap = h("div", "msg user");
  const body = h("div", "msg-body");
  body.appendChild(h("div", "bubble", text));
  wrap.appendChild(body);
  el.thread.appendChild(wrap);
  scrollThread();
}

/** Create the assistant message shell that a turn paints into. */
function createAssistantMessage() {
  const wrap = h("div", "msg assistant");
  const body = h("div", "msg-body");
  const bubble = h("div", "bubble");
  const progress = h("div", "progress-line");
  progress.hidden = true;
  const chips = h("div", "chips");

  body.append(bubble, progress, chips);
  wrap.appendChild(body);
  el.thread.appendChild(wrap);
  scrollThread();

  return { wrap, bubble, progress, chips };
}

function chip(className, label, title) {
  const node = h("span", `chip ${className}`, label);
  if (title) node.title = title;
  return node;
}

function toolChip(call) {
  const failed = call.status === "error";
  const duration = call.duration_ms != null ? ` · ${call.duration_ms}ms` : "";
  return chip(
    `chip-tool${failed ? " err" : ""}`,
    `${call.name}${duration}`,
    call.args ? JSON.stringify(call.args, null, 2) : "",
  );
}

function sourceChip(source) {
  const score = source.relevance != null ? ` · ${source.relevance.toFixed(2)}` : "";
  return chip(
    "chip-source",
    `${source.fund_name || "unknown"}${score}`,
    source.source_file || "",
  );
}

function guardrailChip(guardrail) {
  if (!guardrail || !guardrail.topic) return null;
  if (guardrail.blocked) return chip("chip-guard blocked", `blocked · ${guardrail.reason}`);
  return chip("chip-guard", guardrail.topic, guardrail.rationale || "");
}

/** Attach chips + selection behaviour once a turn is complete. */
function finishTurn(view, envelope) {
  if (!envelope) return;

  state.turns.set(envelope.turn_id, envelope);
  view.wrap.dataset.turnId = envelope.turn_id;
  view.wrap.classList.add("selectable");
  view.progress.hidden = true;

  if (envelope.answer) renderAnswer(view.bubble, envelope.answer);

  view.chips.textContent = "";
  const guard = guardrailChip(envelope.guardrail);
  if (guard) view.chips.appendChild(guard);
  (envelope.tool_calls || []).forEach((c) => view.chips.appendChild(toolChip(c)));

  // One chip per fund, not per chunk — the same fund often backs several passages.
  const seen = new Set();
  for (const source of envelope.rag_sources || []) {
    if (source.fund_name && seen.has(source.fund_name)) continue;
    if (source.fund_name) seen.add(source.fund_name);
    view.chips.appendChild(sourceChip(source));
  }

  if (envelope.latency_ms) {
    view.chips.appendChild(chip("chip-meta", `${(envelope.latency_ms / 1000).toFixed(1)}s`));
  }

  view.wrap.addEventListener("click", () => selectTurn(envelope.turn_id));
  selectTurn(envelope.turn_id);
  scrollThread();
}

/* ------------------------------------------------------------- refusal card */

function addRefusal(error) {
  const details = error.details || {};
  const scores = details.scores || {};

  const wrap = h("div", "msg assistant");
  const body = h("div", "msg-body");
  const card = h("div", "refusal");

  card.appendChild(h("h4", null, "⛔ Blocked by the safety gate"));
  card.appendChild(h("p", null, error.message));

  if (Object.keys(scores).length) {
    const table = h("table", "score-table");
    table.innerHTML =
      "<thead><tr><th>Category</th><th style='text-align:right'>Score</th></tr></thead>";
    const tbody = h("tbody");
    const labels = {
      harmful: "Harmful",
      hate_racial: "Hate / racial",
      vulnerable_exploitative: "Vulnerable / exploitative",
    };
    for (const [key, value] of Object.entries(scores)) {
      const row = h("tr");
      if (value >= 0.5) row.className = "breach";
      row.appendChild(h("td", null, labels[key] || key));
      row.appendChild(h("td", "num", Number(value).toFixed(2)));
      tbody.appendChild(row);
    }
    table.appendChild(tbody);
    card.appendChild(table);
  }

  if (details.topic) {
    const meta = h("div", "chips");
    meta.appendChild(chip("chip-guard blocked", `topic: ${details.topic}`));
    if (details.reason) meta.appendChild(chip("chip-meta", details.reason));
    card.appendChild(meta);
  }

  body.appendChild(card);
  wrap.appendChild(body);
  el.thread.appendChild(wrap);
  scrollThread();
}

/* ------------------------------------------------------------ approval card */

function addApprovalCard(approval, conversationId) {
  const wrap = h("div", "msg assistant");
  const body = h("div", "msg-body");
  const card = h("div", "approval");

  card.appendChild(h("h4", null, "⏸ Human approval required"));
  card.appendChild(
    h("p", "sub", `The agent wants to call ${approval.tool_name}. Review before it runs.`),
  );

  const fields = h("div", "approval-fields");
  const order = ["title", "description", "registered_by", "priority", "handled_by", "remarks"];
  const keys = Object.keys(approval.args || {}).sort(
    (a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99),
  );

  const inputs = {};
  for (const key of keys) {
    const field = h("div", "approval-field");
    field.appendChild(h("label", null, key.replace(/_/g, " ")));
    const value = String(approval.args[key] ?? "");
    field.appendChild(h("div", "value", value));
    fields.appendChild(field);
    inputs[key] = { field, value };
  }
  card.appendChild(fields);

  const actions = h("div", "approval-actions");
  const approveBtn = h("button", "btn btn-approve btn-sm", "Approve");
  const editBtn = h("button", "btn btn-sm", "Edit");
  const rejectBtn = h("button", "btn btn-reject btn-sm", "Reject");
  actions.append(approveBtn, editBtn, rejectBtn);
  card.appendChild(actions);

  body.appendChild(card);
  wrap.appendChild(body);
  el.thread.appendChild(wrap);
  scrollThread();

  /** Freeze the card and stamp what was decided, so it reads as history. */
  const resolve = (decision) => {
    card.classList.add("resolved");
    actions.textContent = "";
    actions.appendChild(h("span", `decision-stamp ${decision}`, `${decision}ed`));
    card.querySelectorAll("input, textarea").forEach((node) => (node.disabled = true));
  };

  approveBtn.addEventListener("click", async () => {
    resolve("approve");
    await runApproval(conversationId, {
      approval_id: approval.approval_id,
      decision: "approve",
    });
  });

  editBtn.addEventListener("click", () => {
    // Swap the read-only values for inputs, in place.
    for (const [key, entry] of Object.entries(inputs)) {
      const current = entry.field.querySelector(".value");
      const isLong = entry.value.length > 80;
      const control = h(isLong ? "textarea" : "input");
      control.value = entry.value;
      if (isLong) control.rows = 4;
      current.replaceWith(control);
      entry.control = control;
    }
    actions.textContent = "";
    const submit = h("button", "btn btn-approve btn-sm", "Save & approve");
    const cancel = h("button", "btn btn-sm", "Cancel");
    actions.append(submit, cancel);

    submit.addEventListener("click", async () => {
      const edited = {};
      for (const [key, entry] of Object.entries(inputs)) edited[key] = entry.control.value;
      resolve("edit");
      await runApproval(conversationId, {
        approval_id: approval.approval_id,
        decision: "edit",
        edited_args: edited,
      });
    });
    cancel.addEventListener("click", () => window.location.reload());
  });

  rejectBtn.addEventListener("click", () => {
    actions.textContent = "";
    const reason = h("input");
    reason.placeholder = "Why are you rejecting this? (sent to the model)";
    const confirm = h("button", "btn btn-reject btn-sm", "Confirm reject");
    const field = h("div", "approval-field");
    field.appendChild(reason);
    card.insertBefore(field, actions);
    actions.appendChild(confirm);
    reason.focus();

    confirm.addEventListener("click", async () => {
      field.remove();
      resolve("reject");
      await runApproval(conversationId, {
        approval_id: approval.approval_id,
        decision: "reject",
        message: reason.value.trim() || undefined,
      });
    });
  });
}

/* -------------------------------------------------------------- detail pane */

function detailSection(title, count) {
  const section = h("div", "detail-section");
  const heading = h("h3", null, title);
  if (count !== undefined) heading.appendChild(h("span", "badge", String(count)));
  section.appendChild(heading);
  return section;
}

function selectTurn(turnId) {
  const envelope = state.turns.get(turnId);
  if (!envelope) return;

  state.selectedTurn = turnId;
  el.thread.querySelectorAll(".msg.selected").forEach((n) => n.classList.remove("selected"));
  el.thread.querySelector(`[data-turn-id="${turnId}"]`)?.classList.add("selected");

  const body = el.detailBody;
  body.textContent = "";

  /* Guardrail ---------------------------------------------------------- */
  const guardrail = envelope.guardrail || {};
  const guardSection = detailSection("Guardrail");
  const guardCard = h("div", "detail-card");
  const guardHead = h("div", "head");
  guardHead.appendChild(h("span", "name", guardrail.topic || "unknown"));
  guardHead.appendChild(
    h("span", `badge ${guardrail.blocked ? "err" : "ok"}`, guardrail.blocked ? "blocked" : "passed"),
  );
  guardCard.appendChild(guardHead);
  if (guardrail.rationale) guardCard.appendChild(h("div", "excerpt", guardrail.rationale));

  const scores = guardrail.scores || {};
  if (Object.keys(scores).length) {
    const list = h("dl", "kv");
    for (const [key, value] of Object.entries(scores)) {
      list.appendChild(h("dt", null, key.replace(/_/g, " ")));
      list.appendChild(h("dd", null, Number(value).toFixed(2)));
    }
    guardCard.appendChild(list);
  }
  if (guardrail.error) {
    guardCard.appendChild(
      h("div", "excerpt", `Classifier unavailable — turn allowed through: ${guardrail.error}`),
    );
  }
  guardSection.appendChild(guardCard);
  body.appendChild(guardSection);

  /* Tools -------------------------------------------------------------- */
  const tools = envelope.tool_calls || [];
  const toolSection = detailSection("Tools called", tools.length);
  if (!tools.length) {
    toolSection.appendChild(h("p", "empty-note", "No tools were used."));
  }
  for (const call of tools) {
    const card = h("div", "detail-card");
    const head = h("div", "head");
    head.appendChild(h("span", "name", call.name));
    head.appendChild(
      h(
        "span",
        `badge ${call.status === "error" ? "err" : "ok"}`,
        call.duration_ms != null ? `${call.duration_ms}ms` : call.status,
      ),
    );
    card.appendChild(head);
    if (call.args && Object.keys(call.args).length) {
      card.appendChild(h("pre", null, JSON.stringify(call.args, null, 2)));
    }
    if (call.result_summary) card.appendChild(h("div", "excerpt", call.result_summary));
    toolSection.appendChild(card);
  }
  body.appendChild(toolSection);

  /* Sources ------------------------------------------------------------ */
  const sources = envelope.rag_sources || [];
  const sourceSection = detailSection("Document sources", sources.length);
  if (!sources.length) {
    sourceSection.appendChild(h("p", "empty-note", "No documents were retrieved."));
  }
  for (const source of sources) {
    const card = h("div", "detail-card");
    const head = h("div", "head");
    head.appendChild(h("span", "name", source.fund_name || "unknown"));
    if (source.relevance != null) {
      head.appendChild(h("span", "badge", source.relevance.toFixed(3)));
    }
    card.appendChild(head);
    if (source.source_file) card.appendChild(h("div", "excerpt", source.source_file));
    if (source.excerpt) card.appendChild(h("pre", null, source.excerpt));
    sourceSection.appendChild(card);
  }
  body.appendChild(sourceSection);

  /* Usage & trace ------------------------------------------------------ */
  const metaSection = detailSection("Usage");
  const usage = envelope.usage || {};
  const list = h("dl", "kv");
  const rows = [
    ["status", envelope.status],
    ["latency", envelope.latency_ms != null ? `${envelope.latency_ms} ms` : "—"],
    ["input tokens", usage.input_tokens ?? "—"],
    ["output tokens", usage.output_tokens ?? "—"],
    ["total tokens", usage.total_tokens ?? "—"],
  ];
  for (const [key, value] of rows) {
    list.appendChild(h("dt", null, key));
    list.appendChild(h("dd", null, String(value)));
  }
  metaSection.appendChild(list);

  if (envelope.trace_id) {
    const row = h("div", "trace-row");
    const idNode = h("code", "trace-id", envelope.trace_id);
    idNode.title = envelope.trace_id;
    const copy = h("button", "btn btn-sm", "Copy");
    copy.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(envelope.trace_id);
        copy.textContent = "Copied";
        setTimeout(() => (copy.textContent = "Copy"), 1400);
      } catch {
        toast("Clipboard unavailable — select the id manually.", "warn");
      }
    });
    const open = h("a", "btn btn-sm", "Jaeger");
    open.href = `${JAEGER_BASE}/trace/${envelope.trace_id}`;
    open.target = "_blank";
    open.rel = "noopener";
    row.append(idNode, copy, open);
    metaSection.appendChild(row);
  }
  body.appendChild(metaSection);
}

/* -------------------------------------------------------------- turn driver */

function setBusy(busy) {
  state.busy = busy;
  el.send.disabled = busy;
  el.input.disabled = busy;
  el.stop.hidden = !busy;
  if (!busy) el.input.focus();
}

/** Consume an SSE generator, painting as events arrive. */
async function consumeStream(generator, view) {
  const caret = h("span", "caret");
  view.bubble.appendChild(caret);
  let streamed = "";
  let envelope = null;

  for await (const { event, data } of generator) {
    switch (event) {
      case "token":
        streamed += data.text;
        view.bubble.textContent = streamed;
        view.bubble.appendChild(caret);
        scrollThread();
        break;

      case "progress":
        view.progress.hidden = false;
        view.progress.textContent = data.message;
        break;

      case "tool_call":
        view.progress.hidden = false;
        view.progress.textContent = `Calling ${data.name}…`;
        view.chips.appendChild(toolChip({ name: data.name, args: data.args }));
        break;

      case "tool_result":
        view.progress.hidden = true;
        break;

      case "guardrail":
        if (data.blocked) {
          view.progress.hidden = true;
        } else {
          const existing = view.chips.querySelector(".chip-guard");
          if (!existing) {
            const node = guardrailChip(data);
            if (node) view.chips.prepend(node);
          }
        }
        break;

      case "rag_sources":
        view.progress.hidden = true;
        break;

      case "interrupt":
        view.progress.hidden = true;
        state.pendingApproval = data;
        break;

      case "error":
        toast(data.message || "The stream failed.", "error");
        break;

      case "done":
        envelope = data;
        break;

      default:
        break;
    }
  }

  caret.remove();
  return envelope;
}

/** Render whatever a completed turn produced: answer, approval, or refusal. */
function applyEnvelope(view, envelope) {
  if (!envelope) {
    view.wrap.remove();
    return;
  }

  if (envelope.status === "blocked") {
    view.wrap.remove();
    addRefusal({ message: envelope.answer, details: envelope.guardrail });
    return;
  }

  if (!envelope.answer && envelope.status === "awaiting_approval") {
    view.wrap.remove();
  } else {
    finishTurn(view, envelope);
  }

  if (envelope.status === "awaiting_approval" && envelope.approval) {
    addApprovalCard(envelope.approval, envelope.conversation_id);
  }
}

async function sendMessage(text) {
  if (state.busy || !text.trim()) return;

  addUserMessage(text);
  el.input.value = "";
  el.input.style.height = "auto";
  el.starters.hidden = true;
  setBusy(true);

  const view = createAssistantMessage();
  view.progress.hidden = false;
  view.progress.textContent = "Thinking…";

  state.controller = new AbortController();

  try {
    let envelope;
    if (el.streamToggle.checked) {
      envelope = await consumeStream(
        streamChat(text, state.conversationId, state.controller.signal),
        view,
      );
    } else {
      envelope = await api.chat(text, state.conversationId, state.controller.signal);
    }

    if (envelope?.conversation_id) state.conversationId = envelope.conversation_id;
    applyEnvelope(view, envelope);
    await refreshConversations();
  } catch (error) {
    view.wrap.remove();
    if (error.name === "AbortError") {
      toast("Turn cancelled.", "warn");
    } else if (error instanceof GuardrailError) {
      addRefusal(error);
      await refreshConversations();
    } else {
      toast(error.message || "Something went wrong.", "error");
    }
  } finally {
    state.controller = null;
    setBusy(false);
  }
}

async function runApproval(conversationId, decision) {
  setBusy(true);
  const view = createAssistantMessage();
  view.progress.hidden = false;
  view.progress.textContent = "Resuming…";
  state.controller = new AbortController();

  try {
    let envelope;
    if (el.streamToggle.checked) {
      envelope = await consumeStream(
        streamApproval(conversationId, decision, state.controller.signal),
        view,
      );
    } else {
      envelope = await api.submitApproval(conversationId, decision);
    }
    applyEnvelope(view, envelope);
    await refreshConversations();
  } catch (error) {
    view.wrap.remove();
    if (error instanceof GuardrailError) addRefusal(error);
    else toast(error.message || "Could not submit the decision.", "error");
  } finally {
    state.controller = null;
    setBusy(false);
  }
}

/* ------------------------------------------------------------ conversations */

function renderConversations() {
  el.convList.textContent = "";
  el.convCount.textContent = state.conversations.length || "";

  if (!state.conversations.length) {
    el.convList.appendChild(h("p", "empty-note", "No conversations yet."));
    return;
  }

  for (const conv of state.conversations) {
    const button = h("button", "conv");
    if (conv.id === state.conversationId) button.classList.add("active");
    button.appendChild(h("div", "conv-title", conv.title));

    const meta = h("div", "conv-meta");
    meta.appendChild(h("span", null, `${conv.turn_count} turn${conv.turn_count === 1 ? "" : "s"}`));
    if (conv.awaiting_approval) meta.appendChild(h("span", "badge warn", "approval"));
    button.appendChild(meta);

    button.addEventListener("click", () => openConversation(conv));
    el.convList.appendChild(button);
  }
}

async function refreshConversations() {
  try {
    const page = await api.listConversations();
    state.conversations = page.items || [];
    renderConversations();
  } catch (error) {
    if (error.status !== 401) toast(error.message, "error");
  }
}

function showWelcome() {
  el.thread.textContent = "";
  const welcome = h("div", "welcome");
  welcome.appendChild(h("h3", null, "Ask the agent"));
  welcome.appendChild(
    h(
      "p",
      null,
      "Mutual fund research, current weather, your location, the time, and FMR developer " +
        "tickets. Anything else is refused with its safety scores.",
    ),
  );
  el.thread.appendChild(welcome);
  el.starters.hidden = false;
}

function openConversation(conv) {
  state.conversationId = conv.id;
  state.turns.clear();
  el.detailBody.textContent = "";
  el.detailBody.appendChild(h("p", "empty-note", "Select an assistant message to inspect the turn."));

  el.thread.textContent = "";
  const note = h("div", "welcome");
  note.appendChild(h("h3", null, conv.title));
  note.appendChild(
    h(
      "p",
      null,
      `${conv.turn_count} turn${conv.turn_count === 1 ? "" : "s"} so far. Earlier messages live ` +
        "in the agent's checkpointer rather than in this client, so the transcript starts " +
        "empty — but the agent still remembers the conversation. Ask a follow-up to see.",
    ),
  );
  el.thread.appendChild(note);
  el.starters.hidden = true;
  renderConversations();
  el.input.focus();
}

/* --------------------------------------------------------------- app chrome */

async function refreshHealth() {
  const label = el.health.querySelector(".label");
  try {
    const health = await api.health();
    const mcp = health.components?.mcp?.status;
    const degraded = health.status !== "ok" || mcp !== "connected";
    el.health.className = `health ${degraded ? "warn" : "ok"}`;
    label.textContent = degraded ? `ticketing ${mcp || "?"}` : `${health.components.agent.tools} tools`;
    el.envBadge.textContent = health.environment;
  } catch {
    el.health.className = "health error";
    label.textContent = "API unreachable";
  }
}

for (const prompt of SAMPLE_PROMPTS) {
  const button = h("button", "starter", prompt);
  button.addEventListener("click", () => sendMessage(prompt));
  el.starters.appendChild(button);
}

el.send.addEventListener("click", () => sendMessage(el.input.value));

el.stop.addEventListener("click", () => state.controller?.abort());

el.input.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    sendMessage(el.input.value);
  }
});

el.input.addEventListener("input", () => {
  el.input.style.height = "auto";
  el.input.style.height = `${Math.min(el.input.scrollHeight, 190)}px`;
});

el.newConv.addEventListener("click", async () => {
  try {
    const conv = await api.createConversation("New conversation");
    state.conversations.unshift(conv);
    state.conversationId = conv.id;
    state.turns.clear();
    showWelcome();
    renderConversations();
    el.input.focus();
  } catch (error) {
    toast(error.message, "error");
  }
});

const toggleDetail = () => el.workspace.classList.toggle("detail-collapsed");
el.toggleDetail.addEventListener("click", toggleDetail);
el.closeDetail.addEventListener("click", toggleDetail);

el.logout.addEventListener("click", async () => {
  state.controller?.abort();
  try {
    await api.logout(); // revoke server-side, not just locally
  } catch {
    /* revoking is best-effort; the local session goes either way */
  }
  session.clear();
  window.location.replace("login.html?reason=logout");
});

window.addEventListener("beforeunload", () => state.controller?.abort());

/* ------------------------------------------------------------------- start */

showWelcome();
refreshHealth();
refreshConversations();
setInterval(refreshHealth, 30000);
el.input.focus();
