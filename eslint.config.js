import { existsSync } from 'node:fs'
import js from '@eslint/js'
import prettier from 'eslint-config-prettier/flat'
import reactHooks from 'eslint-plugin-react-hooks'
import { reactRefresh } from 'eslint-plugin-react-refresh'
import { defineConfig, globalIgnores } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

export default defineConfig(
  globalIgnores([
    // Build and test output. ESLint does not read .gitignore, so it is listed again here.
    '**/dist/**',
    '**/coverage/**',
    '**/playwright-report/**',
    '**/test-results/**',
    '**/.vite/**',
    '**/.aws-sam/**',
    '**/cdk.out/**',
    'infra/.build/**',
    'infra/.cache/**',
    // Written by the msw command line tool, not by us.
    '**/mockServiceWorker.js',
  ]),

  js.configs.recommended,

  // No `vitest` globals anywhere: tests import what they use.
  {
    files: ['**/*.{js,mjs,cjs,ts}'],
    languageOptions: { globals: globals.node },
  },

  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      // Each file is checked against the nearest tsconfig.json, the same one `typecheck` uses.
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // A promise nobody awaits can lose a database error, or commit before its queries have run.
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      // tsconfig has verbatimModuleSyntax: an import used only as a type has to say so.
      '@typescript-eslint/consistent-type-imports': 'error',
      // A leading underscore marks a parameter that a fixed signature requires but the body ignores.
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Fastify plugins and test fakes are async to match a signature, often with nothing to await.
      '@typescript-eslint/require-await': 'off',
    },
  },

  // infra/ is not an npm workspace. Until it has a tsconfig.json there are no types to check it with.
  existsSync(new URL('./infra/tsconfig.json', import.meta.url))
    ? []
    : { files: ['infra/**/*.ts'], extends: [tseslint.configs.disableTypeChecked] },

  {
    files: ['apps/web/src/**/*.{ts,tsx}', 'apps/web/tests/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
  {
    // Fast Refresh only matters for components served by the dev server, not for tests.
    files: ['apps/web/src/**/*.tsx'],
    extends: [reactRefresh.configs.vite()],
  },

  // Last, so that it switches off every rule that would argue with Prettier about layout.
  prettier,
)
