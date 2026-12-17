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
  // Browser code: modules, loaded as they are (no build step)...
  { files: ['src/client/**/*.js'], languageOptions: { sourceType: 'module', globals: { ...globals.browser } } },
  // ...except the two plain scripts: /cms/client.js, which sites include with a <script> tag and which loads the
  // modules, and the sign-in consent page's script.
  { files: ['src/client/cms.js', 'src/client/oauth.js'], languageOptions: { sourceType: 'script' } },
  // Browser tests: Node modules, with code passed to page.evaluate() running in the page.
  { files: ['e2e/**/*.js'], languageOptions: { globals: { ...globals.node, ...globals.browser } } },
];
