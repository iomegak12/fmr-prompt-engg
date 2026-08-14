/**
 * Login page.
 *
 * Three jobs: fill credentials from the demo buttons, exchange them for a JWT,
 * and tell the user plainly when the API is not reachable — a dead API and a
 * wrong password should not look the same.
 */

import { DEMO_PASSWORD, DEMO_USERS } from "./config.js";
import { api, session } from "./api.js";

const form = document.getElementById("login-form");
const emailInput = document.getElementById("email");
const passwordInput = document.getElementById("password");
const submitBtn = document.getElementById("submit");
const alertBox = document.getElementById("alert");
const healthEl = document.getElementById("health");
const demoGrid = document.getElementById("demo-users");

document.getElementById("demo-password").textContent = DEMO_PASSWORD;

/* ------------------------------------------------------------------ alerts */

function showAlert(message, kind = "error") {
  alertBox.textContent = message;
  alertBox.className = `alert alert-${kind}`;
  alertBox.hidden = false;
}

function clearAlert() {
  alertBox.hidden = true;
}

/* Explain why the user landed back here, if they were sent. */
const reason = new URLSearchParams(window.location.search).get("reason");
if (reason === "expired") {
  showAlert("Your session expired. Please sign in again.", "warn");
} else if (reason === "logout") {
  showAlert("You have been signed out.", "warn");
}

/* If a still-valid token is already stored, skip the form entirely. */
if (!reason && session.isValid) {
  window.location.replace("app.html");
}

/* ------------------------------------------------------------- demo buttons */

for (const user of DEMO_USERS) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "demo-btn";
  button.innerHTML = `
    <span class="name"></span>
    <span class="meta"></span>
  `;
  button.querySelector(".name").textContent = user.name;
  button.querySelector(".meta").textContent = `${user.role} · ${user.email}`;

  // Fill only. Deliberately not auto-submitting, so the credentials stay on
  // screen long enough to read during a demo.
  button.addEventListener("click", () => {
    emailInput.value = user.email;
    passwordInput.value = DEMO_PASSWORD;
    clearAlert();
    submitBtn.focus();
  });

  demoGrid.appendChild(button);
}

/* -------------------------------------------------------------- health dot */

async function checkHealth() {
  const label = healthEl.querySelector(".label");
  try {
    const health = await api.health();
    const mcp = health.components?.mcp?.status;
    const degraded = health.status !== "ok" || mcp !== "connected";

    healthEl.className = `health ${degraded ? "warn" : "ok"}`;
    label.textContent = degraded
      ? `API up · ticketing ${mcp || "unknown"}`
      : `API healthy · ${health.components.agent.tools} tools`;
  } catch {
    healthEl.className = "health error";
    label.textContent = "API unreachable on :9890";
    showAlert(
      "Cannot reach the API at localhost:9890. Start it with " +
        "`docker compose -f back-end/docker-compose.yml up -d` or `python back-end/main.py`.",
    );
  }
}

checkHealth();

/* ------------------------------------------------------------------ submit */

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearAlert();

  const email = emailInput.value.trim();
  const password = passwordInput.value;

  if (!email || !password) {
    showAlert("Enter both an email address and a password.");
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Signing in…";

  try {
    const token = await api.login(email, password);
    session.save(token, { email });

    // Enrich the stored session with the display name, but never let a failure
    // here block a successful login.
    try {
      const profile = await api.me();
      session.save(token, { email: profile.email, full_name: profile.full_name });
    } catch {
      /* profile is cosmetic */
    }

    window.location.replace("app.html");
  } catch (error) {
    showAlert(error.message || "Sign in failed.");
    passwordInput.select();
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Sign in";
  }
});
