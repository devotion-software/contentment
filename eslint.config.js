import js from '@eslint/js';
import globals from 'globals';

export default [
  {
    ignores: [
      '**/node_modules/',
      '**/cms-data/',
      'coverage/',
      'example/*/.svelte-kit/',
      'example/*/build/',
      'playwright-report/',
      'test-results/',
    ],
  },
  js.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['error', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
  // Browser scripts: plain scripts, not modules.
  { files: ['src/client/**/*.js'], languageOptions: { sourceType: 'script', globals: { ...globals.browser } } },
  // Browser tests: Node modules, with code passed to page.evaluate() running in the page.
  { files: ['e2e/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
