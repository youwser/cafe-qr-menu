import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [
    sveltekit({
      compilerOptions: {
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes('node_modules') ? undefined : true
      },
      // Static SPA for Cloudflare Pages. Every route is client-rendered from the
      // fallback page; Pages serves index.html for unknown paths (no 404.html present).
      adapter: adapter({ fallback: 'index.html', strict: true })
    })
  ],
  server: {
    // src/lib/shared.ts re-exports ../supabase/functions/_shared (shared with Edge Functions)
    fs: { allow: ['..'] }
  },
  build: {
    target: 'es2020'
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node'
  }
});
