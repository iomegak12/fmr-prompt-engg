/**
 * Static configuration for the FMR Agent UI.
 *
 * No build step, so everything environment-specific lives here.
 */

/** Base URL of the FMR Agent REST API. */
export const API_BASE = "http://localhost:9890";

/** Jaeger UI, used to turn a trace_id into a clickable link. */
export const JAEGER_BASE = "http://localhost:16686";

/** localStorage keys. Namespaced so they cannot collide with anything else on localhost. */
export const STORAGE = {
  token: "fmr.access_token",
  expiresAt: "fmr.expires_at",
  email: "fmr.email",
  fullName: "fmr.full_name",
};

/**
 * Seeded demo accounts. These are created by the API on first boot
 * (SEED_DEMO_USERS=true) and all share DEMO_PASSWORD.
 */
export const DEMO_PASSWORD = "Demo@12345";

export const DEMO_USERS = [
  {
    email: "analyst@fmr.example.com",
    name: "Research Analyst",
    role: "Fund research",
  },
  {
    email: "priya.narayan@fmr.example.com",
    name: "Priya Narayan",
    role: "Fund manager — equity",
  },
  {
    email: "arun.balakrishnan@fmr.example.com",
    name: "Arun Balakrishnan",
    role: "Fund manager — hybrid",
  },
  {
    email: "kavitha.raghunathan@fmr.example.com",
    name: "Kavitha Raghunathan",
    role: "Fund manager — small cap",
  },
];

/** Prompts offered as one-click starters on an empty conversation. */
export const SAMPLE_PROMPTS = [
  "Which debt funds carry the lowest expense ratio?",
  "Show me funds similar to the Meridian Bluechip Equity Fund.",
  "What's the weather where I am, and what time is it here?",
  "Show me all open HIGH priority tickets.",
];
