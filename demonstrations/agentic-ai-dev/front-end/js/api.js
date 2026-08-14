/**
 * API client.
 *
 * Everything cross-cutting lives in `request()` so no caller has to remember it:
 * the bearer header, the shape of the error envelope, and what a 401 means.
 */

import { API_BASE, STORAGE } from "./config.js";

/* ------------------------------------------------------------------ errors */

/** A failure the API described in its error envelope. */
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details || {};
  }
}

/**
 * The safety gate refused the turn (HTTP 403).
 *
 * Separate from ApiError because it is not really a failure: the request was
 * understood and deliberately not acted on, and the UI renders it as a turn in
 * the transcript rather than as an error toast.
 */
export class GuardrailError extends ApiError {
  constructor(status, code, message, details) {
    super(status, code, message, details);
    this.name = "GuardrailError";
  }
}

/* ------------------------------------------------------------------ session */

export const session = {
  get token() {
    return localStorage.getItem(STORAGE.token);
  },
  get email() {
    return localStorage.getItem(STORAGE.email) || "";
  },
  get fullName() {
    return localStorage.getItem(STORAGE.fullName) || "";
  },
  get expiresAt() {
    const raw = localStorage.getItem(STORAGE.expiresAt);
    return raw ? new Date(raw) : null;
  },
  get isValid() {
    if (!this.token) return false;
    const expiry = this.expiresAt;
    return !expiry || expiry.getTime() > Date.now();
  },
  save({ access_token, expires_at }, { email, full_name } = {}) {
    localStorage.setItem(STORAGE.token, access_token);
    if (expires_at) localStorage.setItem(STORAGE.expiresAt, expires_at);
    if (email) localStorage.setItem(STORAGE.email, email);
    if (full_name) localStorage.setItem(STORAGE.fullName, full_name);
  },
  clear() {
    Object.values(STORAGE).forEach((key) => localStorage.removeItem(key));
  },
};

/** Drop the session and bounce to the login page with an explanation. */
export function redirectToLogin(reason = "expired") {
  session.clear();
  window.location.replace(`login.html?reason=${encodeURIComponent(reason)}`);
}

/* ------------------------------------------------------------------ request */

export function authHeaders(extra = {}) {
  const headers = { ...extra };
  const token = session.token;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

/**
 * Read an error body and turn it into the right exception type.
 * Falls back gracefully when the body is not our envelope (e.g. a proxy error).
 */
async function toError(response) {
  let code = "http_error";
  let message = `${response.status} ${response.statusText}`;
  let details = {};

  try {
    const body = await response.json();
    if (body && body.error) {
      code = body.error.code || code;
      message = body.error.message || message;
      details = body.error.details || {};
    }
  } catch {
    /* Not JSON. Keep the status-line message. */
  }

  if (response.status === 429) {
    const retryAfter = response.headers.get("Retry-After");
    if (retryAfter) message += ` Try again in ${retryAfter}s.`;
  }

  if (response.status === 403 && code === "guardrail_blocked") {
    return new GuardrailError(response.status, code, message, details);
  }
  return new ApiError(response.status, code, message, details);
}

/**
 * Perform an authenticated request against the API.
 *
 * @param {string} path      e.g. "/chat"
 * @param {object} options   { method, body, auth, signal }
 */
export async function request(path, { method = "GET", body, auth = true, signal } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) Object.assign(headers, authHeaders());

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (cause) {
    // fetch only rejects on network-level failure, so this is genuinely "no API".
    throw new ApiError(
      0,
      "network_error",
      `Cannot reach the API at ${API_BASE}. Is it running?`,
      { cause: String(cause) },
    );
  }

  if (response.status === 401 && auth) {
    redirectToLogin("expired");
    throw new ApiError(401, "authentication_failed", "Session expired.");
  }
  if (!response.ok) throw await toError(response);
  if (response.status === 204) return null;
  return response.json();
}

/* ---------------------------------------------------------------- endpoints */

export const api = {
  health: () => request("/health", { auth: false }),

  login: (email, password) =>
    request("/auth/login", { method: "POST", body: { email, password }, auth: false }),

  me: () => request("/auth/me"),

  logout: () => request("/auth/logout", { method: "POST" }),

  listConversations: (limit = 50) => request(`/conversations?limit=${limit}`),

  createConversation: (title) =>
    request("/conversations", { method: "POST", body: { title } }),

  chat: (message, conversationId, signal) =>
    request("/chat", {
      method: "POST",
      body: { message, conversation_id: conversationId || null },
      signal,
    }),

  submitApproval: (conversationId, decision) =>
    request(`/conversations/${conversationId}/approvals`, {
      method: "POST",
      body: decision,
    }),
};
