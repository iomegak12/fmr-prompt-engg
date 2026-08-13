// @ts-check
/**
 * ESLint flat configuration.
 *
 * Two rule groups here are architectural controls, not style preferences:
 *
 *  - The batch/serving boundary (LLD 20.3). `bor` and `bff` run on the request
 *    path and must never import a calculation module, because ADR-04 puts every
 *    displayed figure in a stored column. A build failure is the only reliable
 *    enforcement — code review misses "it's just one SUM" under delivery
 *    pressure.
 *
 *  - MC-03 (LLD 4.4). JavaScript has one numeric type. `parseFloat`, `Number()`
 *    and friends on a NUMERIC column silently produce a plausible wrong rupee
 *    figure. Inside the calculation modules they are banned outright; arithmetic
 *    goes through `decimal.js`.
 */

import js from '@eslint/js';
import globals from 'globals';

/** Calculation modules — the four places a wrong type becomes a wrong number. */
const MONEY_PATHS = [
  'src/shared/money/**/*.js',
  'src/modules/lots/**/*.js',
  'src/modules/valuation/**/*.js',
  'src/modules/aggregation/**/*.js',
  'src/modules/snapshot/**/*.js',
];

/** Modules that run on the request path and must stay calculation-free. */
const SERVING_PATHS = ['src/modules/bor/**/*.js', 'src/modules/bff/**/*.js'];

/** Modules that only the batch may reach. */
const BATCH_ONLY = ['ingestion', 'lots', 'valuation', 'aggregation'];

export default [
  {
    ignores: ['node_modules/**', 'coverage/**', 'dist/**', 'data/**'],
  },

  js.configs.recommended,

  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': ['warn', { allow: ['error'] }],
      eqeqeq: ['error', 'always'],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },

  // --- LLD 20.3: the batch / serving contract ------------------------------
  {
    files: SERVING_PATHS,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: BATCH_ONLY.flatMap((m) => [`**/modules/${m}`, `**/modules/${m}/**`]),
              message:
                'Serving-path modules must not import a batch calculation module (LLD 20.3). ' +
                'Every displayed figure is a stored column — read it, do not compute it.',
            },
          ],
        },
      ],
    },
  },

  // --- LLD 4.4 MC-03: no float arithmetic on money -------------------------
  {
    files: MONEY_PATHS,
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'parseFloat',
          message: 'MC-03: use Decimal from decimal.js. parseFloat loses precision on money.',
        },
        {
          name: 'parseInt',
          message: 'MC-03: use Decimal from decimal.js. parseInt truncates quantities.',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'Number',
          property: 'parseFloat',
          message: 'MC-03: use Decimal from decimal.js.',
        },
        {
          object: 'Math',
          property: 'round',
          message: 'MC-03: rounding mode must be explicit — use Decimal.toDecimalPlaces().',
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.name='Number']",
          message: 'MC-03: Number() on a NUMERIC value produces an IEEE-754 double. Use Decimal.',
        },
        {
          selector: "UnaryExpression[operator='+'][argument.type!='Literal']",
          message: 'MC-03: unary + coerces to float. Use Decimal.',
        },
      ],
    },
  },

  // --- Tests and scripts run outside the production constraints ------------
  {
    files: ['tests/**/*.js', 'tests/**/*.mjs', 'scripts/**/*.js'],
    rules: {
      'no-console': 'off',
      'no-restricted-syntax': 'off',
      'no-restricted-globals': 'off',
    },
  },
];
