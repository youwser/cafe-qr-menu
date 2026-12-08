/**
 * Picks the StaffApi implementation at BUILD time.
 *
 * `import.meta.env.MODE === 'demo'` is a compile-time constant. In a normal
 * build (`vite build`, MODE = 'production') the demo branch is dead code and Rollup
 * drops it together with the dynamic import, so no demo code or data is emitted.
 * `npm run build` additionally fails if any demo marker reaches web/build
 * (scripts/assert-no-demo.mjs). Demo builds: `npm run build:demo` (-> web/build-demo).
 */
import type { StaffApi } from './types.ts';

let api: Promise<StaffApi> | null = null;

export function loadStaffApi(): Promise<StaffApi> {
  // Inline (not the DEMO const) so Vite's MODE replacement is folded right here.
  api ??=
    import.meta.env.MODE === 'demo'
      ? import('#lib/demo/staff-demo.ts').then((m) => m.createDemoStaffApi())
      : import('#lib/api/staff.ts').then((m) => m.createSupabaseStaffApi());
  return api;
}
