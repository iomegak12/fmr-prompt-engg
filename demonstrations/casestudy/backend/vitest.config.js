// @ts-check
/**
 * Vitest configuration.
 *
 * Coverage thresholds are configured but NOT enforced in R1, per the delivery
 * decision to cover smoke, happy paths and common failures first. Raising
 * `thresholds.lines` to 90 is the single change needed once the application has
 * been validated end to end from the user's perspective.
 */
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.js'],
    // `tests/integration` and `tests/batch` need a running stack and live in
    // vitest.integration.config.js, so `npm test` stays runnable with nothing
    // started.
    exclude: ['tests/integration/**', 'tests/batch/**', 'node_modules/**'],
    environment: 'node',
    reporters: ['default'],
    coverage: {
      provider: 'v8',
      reportsDirectory: 'coverage',
      include: ['src/**/*.js'],
      exclude: ['src/contracts/**', 'src/entrypoints/**'],
      // Not enforced yet — see the note above.
      thresholds: undefined,
    },
  },
});
