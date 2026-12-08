import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';

// `--mode demo` builds the in-memory demo (see src/lib/staff/api.ts) into build-demo/,
// so it can never be confused with (or deployed as) the real build in build/.
export default defineConfig(({ mode }) => ({
  plugins: [
    sveltekit({
      compilerOptions: {
        runes: ({ filename }) =>
          filename.split(/[/\\]/).includes('node_modules') ? undefined : true
      },
      // Static SPA for Cloudflare Pages. Every route is client-rendered from the
      // fallback page; Pages serves index.html for unknown paths (no 404.html present).
      adapter: adapter({
        pages: mode === 'demo' ? 'build-demo' : 'build',
        assets: mode === 'demo' ? 'build-demo' : 'build',
        fallback: 'index.html',
        strict: true
      }),
      // keep the demo build's intermediate output apart from the real one
      outDir: mode === 'demo' ? '.svelte-kit-demo' : '.svelte-kit'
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
}));
