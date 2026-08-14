// @ts-check
/**
 * Runtime contract enforcement (LLD 4.5).
 *
 * `express-openapi-validator` validates BOTH directions. Request validation is
 * ordinary defensive hygiene; response validation is the interesting one.
 *
 * HLD ADR-03 accepted that contract conformance would be checked at design
 * review only, and HLD RSK-11 records that a mismatched SPA and back-end pair
 * could reach UAT undetected. Turning on response validation converts
 * `openapi.yaml` from documentation into an executable gate: a handler that
 * returns an undeclared field fails in Dev, not in front of the business owner.
 *
 * This is a PARTIAL mitigation of RSK-11 — it does not close it, because the
 * SPA is still versioned independently.
 *
 * @module platform/contract
 */

import * as OpenApiValidator from 'express-openapi-validator';

import config from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';
import { CONTRACT_PATH } from './openapi.js';
import { contractViolations } from './metrics.js';
import { ValidationError, NotFoundError, AppError } from '../shared/errors/index.js';

const log = childLogger('platform.contract');

/**
 * Paths the validator must not police: the platform endpoints are deliberately
 * outside the customer contract, so the OpenAPI document says nothing about
 * them and the validator would reject every one as an unknown path.
 */
/** Exact platform paths, plus the Swagger UI asset tree under /docs. */
const IGNORED_PREFIXES = [
  '/health',
  '/openapi.json',
  '/openapi.yaml',
  config.docs.docsPath,
  config.observability.metricsPath,
];

/**
 * @param {string} requestPath
 * @returns {boolean} true when the validator must not police this path
 */
function isIgnored(requestPath) {
  return IGNORED_PREFIXES.some((p) => requestPath === p || requestPath.startsWith(`${p}/`));
}

/**
 * Build the validator middleware stack.
 *
 * @returns {import('express').RequestHandler[]}
 */
export function createContractValidator() {
  if (!config.contract.validateRequests && !config.contract.validateResponses) {
    log.warn('OpenAPI runtime validation is disabled — RSK-11 is unmitigated in this environment');
    return [];
  }

  log.info(
    {
      requests: config.contract.validateRequests,
      responses: config.contract.validateResponses,
      spec: CONTRACT_PATH,
    },
    'OpenAPI runtime validation enabled',
  );

  return OpenApiValidator.middleware({
    apiSpec: CONTRACT_PATH,
    validateRequests: config.contract.validateRequests,
    validateResponses: config.contract.validateResponses
      ? {
          // A response that violates the contract is a defect in OUR code. It
          // must fail loudly in Dev and UAT rather than be coerced into shape,
          // which would hide the very drift this exists to catch.
          removeAdditional: false,
          onError: (err, body) => {
            contractViolations.inc({ kind: 'response' });
            log.error({ err: err.message, body }, 'response violated the OpenAPI contract');
          },
        }
      : false,
    // R1 exposes no file upload and no security scheme the validator can
    // enforce; session auth is checked by our own middleware in Phase 8.
    validateSecurity: false,
    validateApiSpec: true,
    ignorePaths: (/** @type {string} */ p) => isIgnored(p),
  });
}

/**
 * Translate the validator's own error shape into the PortGate taxonomy, so a
 * contract failure reaches the client in the same problem+json envelope as
 * every other error.
 *
 * Mounted directly after the validator, before the generic error handler.
 *
 * @returns {import('express').ErrorRequestHandler}
 */
export function contractErrorHandler() {
  return (err, _req, _res, next) => {
    // Already ours — pass it through untouched.
    if (err instanceof AppError) return next(err);

    const isValidatorError =
      err && typeof err === 'object' && 'status' in err && Array.isArray(err.errors);

    if (!isValidatorError) return next(err);

    const violations = err.errors
      .map(/** @param {{ path?: string, message?: string }} e */ (e) => `${e.path}: ${e.message}`)
      .join('; ');

    // A 500 from the validator means the RESPONSE was invalid — our defect, not
    // the caller's. It is deliberately not downgraded to a 400.
    if (err.status >= 500) {
      contractViolations.inc({ kind: 'response' });
      return next(err);
    }

    contractViolations.inc({ kind: 'request' });

    // The validator reports an undeclared path as 404 and a malformed request as
    // 400. Collapsing both to 400 would tell a caller their body was wrong when
    // the real problem is that the endpoint does not exist in the contract.
    if (err.status === 404) {
      return next(new NotFoundError(`No operation is declared for this path in the API contract`));
    }

    // The violation list goes into `detail`, not into an extension member:
    // Problem declares additionalProperties: false.
    return next(new ValidationError(violations || err.message || 'Request does not satisfy the API contract'));
  };
}

export default createContractValidator;
