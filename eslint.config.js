import js from '@eslint/js';
import svelte from 'eslint-plugin-svelte';
import globals from 'globals';
import ts from 'typescript-eslint';

export default ts.config(
  {
    ignores: [
      '**/node_modules/**',
      'web/build/**',
      'web/build-demo/**',
      'web/.svelte-kit-demo/**',
      'web/.svelte-kit/**',
      'web/test-results/**',
      'web/playwright-report/**'
    ]
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  ...svelte.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          // Money is integer sen. Catch accidental float math like price * 1.1 or / 100 in code.
          selector: "BinaryExpression[operator='/'][right.value=100]",
          message: 'Money is integer sen; use formatSen() instead of dividing by 100.'
        }
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }
      ]
    }
  },
  {
    // Deno entrypoints
    files: ['supabase/functions/*/index.ts'],
    languageOptions: { globals: { Deno: 'readonly' } }
  },
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: { parserOptions: { parser: ts.parser, extraFileExtensions: ['.svelte'] } }
  },
  {
    // Formatting sen as ringgit is the one place dividing by 100 is correct.
    files: ['supabase/functions/_shared/money.ts', '**/*.test.ts'],
    rules: { 'no-restricted-syntax': 'off' }
  }
);
