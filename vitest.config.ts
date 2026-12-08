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
      }
    ]
  }
});
