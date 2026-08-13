#!/usr/bin/env node
// @ts-check
/**
 * Keep the in-image OpenAPI contract identical to the architecture team's copy.
 *
 * The Docker image contains `backend/` only, so the contract has to live inside
 * it. A copy is a second source of truth waiting to happen — this script makes
 * the drift detectable:
 *
 *   npm run contract:sync    copy specifications/LLD/openapi.yaml into src/contracts/
 *   npm run contract:check   exit 1 if they differ (for CI and pre-commit)
 *
 * `check` degrades to a warning when the specifications folder is absent, which
 * is the normal case inside a built container.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(HERE, '..');
const SOURCE = path.resolve(APP_ROOT, '..', 'specifications', 'LLD', 'openapi.yaml');
const TARGET = path.join(APP_ROOT, 'src', 'contracts', 'openapi.yaml');

/**
 * @param {string} file
 * @returns {string}
 */
const digest = (file) =>
  crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 16);

const mode = process.argv[2] === 'check' ? 'check' : 'sync';

if (!fs.existsSync(SOURCE)) {
  const message = `Source contract not found at ${SOURCE}`;
  if (mode === 'check') {
    console.warn(`[contract:check] ${message} — skipping (expected inside a container)`);
    process.exit(0);
  }
  console.error(`[contract:sync] ${message}`);
  process.exit(1);
}

if (mode === 'check') {
  if (!fs.existsSync(TARGET)) {
    console.error(`[contract:check] FAIL — ${TARGET} is missing. Run \`npm run contract:sync\`.`);
    process.exit(1);
  }
  const source = digest(SOURCE);
  const target = digest(TARGET);
  if (source !== target) {
    console.error(
      `[contract:check] FAIL — contract has drifted.\n` +
        `  specifications/LLD/openapi.yaml  ${source}\n` +
        `  backend/src/contracts/openapi.yaml ${target}\n` +
        `  Run \`npm run contract:sync\`.`,
    );
    process.exit(1);
  }
  console.log(`[contract:check] OK — contracts identical (sha256:${source})`);
  process.exit(0);
}

fs.mkdirSync(path.dirname(TARGET), { recursive: true });
fs.copyFileSync(SOURCE, TARGET);
console.log(`[contract:sync] copied openapi.yaml (sha256:${digest(TARGET)})`);
