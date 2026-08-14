// @ts-check
/**
 * Migration entrypoint — closes HLD OI-01.
 *
 * Migrations run as an ALTERNATE INVOCATION OF THE APPLICATION IMAGE: the same
 * image, a different command. That guarantees the migration scripts are
 * bit-identical to the ones the running application expects, and holds the
 * image count at three (LLD 9.3).
 *
 * Auto-running migrations at container startup stays rejected (HLD 13.4): both
 * the application and batch images carry the scripts, so both would attempt to
 * migrate, producing non-deterministic ordering and lock contention. This runs
 * as a one-shot step that must complete before either starts.
 *
 * Usage:  node src/entrypoints/migrate.js [up|down]   (default: up)
 *
 * @module entrypoints/migrate
 */

import path from 'node:path';
import { runner } from 'node-pg-migrate';

import { APP_ROOT } from '../shared/config/index.js';
import { childLogger } from '../shared/logging/index.js';
import { printBanner } from '../bootstrap/banner.js';
import { getPool, closePool } from '../shared/db/index.js';

const log = childLogger('migrate');

const direction = process.argv[2] === 'down' ? 'down' : 'up';
const migrationsDir = path.join(APP_ROOT, 'migrations');

printBanner('migrate', {
  extra: [
    ['Direction', direction],
    ['Migrations dir', migrationsDir],
  ],
});

let exitCode = 0;

try {
  const applied = await runner({
    // node-pg-migrate types this as ClientBase, but a Pool is accepted and is
    // what lets the runner take its advisory lock on a dedicated connection.
    dbClient: /** @type {any} */ (getPool()),
    dir: migrationsDir,
    direction,
    // Plain SQL up/down files, compatible with the expand-contract rule in
    // HLD 13.6.
    migrationsTable: 'pgmigrations',
    // `down` steps back exactly one migration; `up` applies everything pending.
    count: direction === 'down' ? 1 : undefined,
    verbose: true,
    // Advisory lock: if two containers ever race despite HLD 13.4, one waits
    // rather than both writing.
    noLock: false,
  });

  if (applied.length === 0) {
    log.info({ direction }, 'no pending migrations — schema is up to date');
  } else {
    log.info({ direction, count: applied.length, applied: applied.map((m) => m.name) }, 'migrations applied');
  }
} catch (err) {
  exitCode = 1;
  log.fatal({ err, direction }, 'migration failed — the application must not start against this schema');
} finally {
  await closePool();
}

process.exit(exitCode);
