import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['supabase/functions/_shared/**/*.test.ts'],
          environment: 'node'
        }
      },
      {
        test: {
          name: 'db',
          include: ['supabase/tests/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['supabase/tests/helpers/global-setup.ts'],
          // DB tests share one database and reset it between tests: run serially.
          fileParallelism: false,
          sequence: { concurrent: false },
          testTimeout: 20_000,
          hookTimeout: 60_000
        }
      },
      {
        // does the web app's requests match the migrations? (needs Postgres, like db)
        test: {
          name: 'contract',
          include: ['web/tests/contract/**/*.test.ts'],
          environment: 'node',
          globalSetup: ['web/tests/contract/global-setup.ts'],
          env: {
            VITE_SUPABASE_URL: 'http://contract.invalid',
            VITE_SUPABASE_ANON_KEY: 'contract-anon-key'
          },
          testTimeout: 30_000,
          hookTimeout: 120_000
        }
      }
    ]
  }
});
