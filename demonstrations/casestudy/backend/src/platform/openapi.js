// @ts-check
/**
 * Contract publication: `/openapi.json` and Swagger UI.
 *
 * The YAML under `src/contracts/` is a build-time copy of the architecture
 * team's `specifications/LLD/openapi.yaml`. The copy exists because the Docker
 * image contains `backend/` only. `npm run contract:sync` refreshes it and
 * `npm run contract:check` fails if the two have drifted, so the copy can never
 * quietly become a second source of truth.
 *
 * @module platform/openapi
 */

import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import yaml from 'js-yaml';
import swaggerUi from 'swagger-ui-express';

import config, { APP_ROOT } from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';

const log = childLogger('platform.openapi');

/** Absolute path to the contract shipped inside the image. */
export const CONTRACT_PATH = path.join(APP_ROOT, 'src', 'contracts', 'openapi.yaml');

/** @type {Record<string, any> | null} */
let cached = null;

/**
 * Load and parse the contract. Parsed once and cached: it is immutable for the
 * life of the process, and Swagger UI would otherwise re-read it per request.
 *
 * @param {string} [file]
 * @returns {Record<string, any>}
 */
export function loadContract(file = CONTRACT_PATH) {
  if (cached && file === CONTRACT_PATH) return cached;

  if (!fs.existsSync(file)) {
    throw new Error(
      `OpenAPI contract not found at ${file}. Run \`npm run contract:sync\` to copy it ` +
        `from specifications/LLD/openapi.yaml.`,
    );
  }

  const parsed = /** @type {Record<string, any>} */ (yaml.load(fs.readFileSync(file, 'utf8')));
  if (!parsed?.openapi) {
    throw new Error(`${file} does not look like an OpenAPI document (no \`openapi\` key)`);
  }

  if (file === CONTRACT_PATH) cached = parsed;
  return parsed;
}

/** Test seam. */
export function resetContractCache() {
  cached = null;
}

/**
 * Mount `/openapi.json` and the Swagger UI.
 *
 * Both are unauthenticated and enabled in every environment (decision D-07):
 * R1 serves synthetic data on an isolated on-premise network, and developer
 * access to the contract is the point of the requirement.
 *
 * @returns {import('express').Router}
 */
export function createDocsRouter() {
  const router = Router();
  if (!config.docs.enabled) {
    log.info('API documentation disabled by configuration');
    return router;
  }

  const contract = loadContract();
  const pathCount = Object.keys(contract.paths ?? {}).length;

  router.get(config.docs.openapiPath, (_req, res) => {
    res.type('application/json').send(JSON.stringify(contract, null, 2));
  });

  // The YAML is served too — it is what `express-openapi-validator` enforces,
  // and a developer diffing behaviour against the contract wants the original.
  router.get('/openapi.yaml', (_req, res) => {
    res.type('application/yaml').send(fs.readFileSync(CONTRACT_PATH, 'utf8'));
  });

  router.use(
    config.docs.docsPath,
    swaggerUi.serve,
    swaggerUi.setup(contract, {
      customSiteTitle: `${config.service.name} — API reference`,
      swaggerOptions: {
        docExpansion: 'list',
        defaultModelsExpandDepth: 2,
        tryItOutEnabled: true,
        persistAuthorization: true,
      },
    }),
  );

  log.info(
    { openapi: config.docs.openapiPath, docs: config.docs.docsPath, paths: pathCount },
    'API documentation mounted',
  );

  return router;
}

export default createDocsRouter;
