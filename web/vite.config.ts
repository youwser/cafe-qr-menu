import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig, type ViteUserConfig } from 'vitest/config';

// `--mode demo` builds the in-memory demo (see src/lib/staff/api.ts) into build-demo/,
// so it can never be confused with (or deployed as) the real build in build/.
export default defineConfig(({ mode }) => {
  // SvelteKit's post-build "analyse" worker re-resolves this config with
  // `process.env.MODE ?? 'production'` (it never sees --mode). Without this, a demo build
  // looks for .svelte-kit/output instead of .svelte-kit-demo/output and fails on a clean
  // checkout. The worker inherits this process's env, so pass the mode on.
  if (mode === 'demo') process.env.MODE = 'demo';
  return config(mode);
});

function config(mode: string): ViteUserConfig {
  return {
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
      target: 'es2020',
      rolldownOptions: {
        output: {
          // Fewer, larger chunks for the customer's first load on mobile data (each request
          // costs a round trip). Staff-only code and supabase-js are NOT grouped, so they
          // stay out of the customer's download.
          codeSplitting: {
            groups: [
              // SvelteKit's boot values are filled in by start() before the app's modules
              // may read them. Grouped with them, `version` was read first (undefined),
              // so every error page thought a new version was out and reloaded for ever.
              {
                name: 'kit-boot',
                test: /@sveltejs[\\/]kit[\\/]src[\\/]runtime[\\/]client[\\/]payload/,
                priority: 30
              },
              {
                // ms.ts and zh.ts stay out: English visitors never download them; en-staff.ts:
                // no customer does
                name: 'framework',
                test: /node_modules[\\/](svelte|esm-env|clsx)[\\/]|src[\\/]lib[\\/](i18n[\\/](?!ms\.ts|zh\.ts|en-staff\.ts)|config\.ts|status\.ts|shared\.ts|util|cart)|functions[\\/]_shared[\\/](money|pricing|validation)/,
                priority: 20
              },
              { name: 'customer', test: /src[\\/]lib[\\/](customer|api[\\/]public)/, priority: 10 }
            ]
          }
        }
      }
    },
    test: {
      include: ['src/**/*.test.ts'],
      environment: 'node'
    }
  };
}
