// @ts-check
/**
 * Vitest configuration for the suites that need a RUNNING stack.
 *
 * Kept separate from `vitest.config.js` on purpose. `npm test` must be runnable
 * on a laptop with nothing started, and a suite that quietly skips when its
 * dependencies are missing reads exactly like a suite that passed. These fail
 * loudly instead — see the `beforeAll` probe in each file.
 *
 *     docker compose up -d
 *     docker compose run --rm batch
 *     npm run test:integration
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/integration/**/*.test.js', 'tests/batch/**/*.test.js'],
    environment: 'node',
    // These talk to Postgres and re-run the batch; running files in parallel
    // would have them fighting over the same published As-Of date.
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 60_000,
    reporters: ['default'],
  },
});
