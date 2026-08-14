/**
 * Server-Sent Events over fetch.
 *
 * The browser's native EventSource cannot set an Authorization header, and the
 * chat stream is authenticated, so we read the response body ourselves.
 *
 * Two details that will bite an implementation that assumes otherwise:
 *
 *  1. sse-starlette terminates frames with CRLF, so frames are separated by
 *     "\r\n\r\n", not "\n\n".
 *  2. A chunk from the reader is an arbitrary slice of bytes, not a whole
 *     frame. The trailing partial frame has to be carried into the next read.
 */

import { API_BASE } from "./config.js";
import { ApiError, GuardrailError, authHeaders, redirectToLogin } from "./api.js";

const FRAME_SEPARATOR = /\r?\n\r?\n/;

/** Parse one raw SSE frame into `{ event, data }`. */
function parseFrame(raw) {
  let event = "message";
  const dataLines = [];

  for (const line of raw.split(/\r?\n/)) {
    if (!line || line.startsWith(":")) continue; // blank or comment/keep-alive
    if (line.startsWith("event:")) {
      event = line.slice(6).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice(5).trim());
    }
  }

  if (!dataLines.length) return null;

  const payload = dataLines.join("\n");
  try {
    return { event, data: JSON.parse(payload) };
  } catch {
    return { event, data: payload };
  }
}

/**
 * POST to an SSE endpoint and yield `{ event, data }` objects as they arrive.
 *
 * @param {string} path            e.g. "/chat/stream"
 * @param {object} body            JSON request body
 * @param {AbortSignal} signal     cancels the stream
 * @returns {AsyncGenerator<{event: string, data: any}>}
 */
export async function* streamEvents(path, body, signal) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: authHeaders({
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      }),
      body: JSON.stringify(body),
      signal,
    });
  } catch (cause) {
    if (signal?.aborted) return;
    throw new ApiError(
      0,
      "network_error",
      `Cannot reach the API at ${API_BASE}. Is it running?`,
      { cause: String(cause) },
    );
  }

  if (response.status === 401) {
    redirectToLogin("expired");
    throw new ApiError(401, "authentication_failed", "Session expired.");
  }

  // An error before the stream opens arrives as ordinary JSON, not as events.
  if (!response.ok) {
    let code = "http_error";
    let message = `${response.status} ${response.statusText}`;
    let details = {};
    try {
      const payload = await response.json();
      if (payload?.error) {
        code = payload.error.code || code;
        message = payload.error.message || message;
        details = payload.error.details || {};
      }
    } catch {
      /* keep the status line */
    }
    if (response.status === 403 && code === "guardrail_blocked") {
      throw new GuardrailError(response.status, code, message, details);
    }
    throw new ApiError(response.status, code, message, details);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split(FRAME_SEPARATOR);
      buffer = frames.pop() ?? ""; // last element is an incomplete frame

      for (const raw of frames) {
        const parsed = parseFrame(raw);
        if (parsed) yield parsed;
      }
    }

    // Flush anything the server sent without a trailing blank line.
    buffer += decoder.decode();
    if (buffer.trim()) {
      const parsed = parseFrame(buffer);
      if (parsed) yield parsed;
    }
  } finally {
    // Releasing matters when the consumer breaks out early (e.g. Stop pressed).
    try {
      reader.releaseLock();
    } catch {
      /* already released */
    }
  }
}

/** Stream one chat turn. */
export function streamChat(message, conversationId, signal) {
  return streamEvents(
    "/chat/stream",
    { message, conversation_id: conversationId || null },
    signal,
  );
}

/** Stream the continuation of a turn paused at an approval gate. */
export function streamApproval(conversationId, decision, signal) {
  return streamEvents(`/conversations/${conversationId}/approvals/stream`, decision, signal);
}
