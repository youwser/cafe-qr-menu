# CLAUDE.md: rules for agents working in this repo

QR ordering for a takeaway coffee truck (Malaysia). SvelteKit 3 static SPA on
Cloudflare Pages + Supabase (Postgres, Auth, Realtime, Edge Functions). Budget: RM0/month.
See README.md for setup and architecture. **These rules are non-negotiable.** If a task
seems to need breaking one, stop and ask the project manager.

## 1. Never commit secrets
- Real env files (`.env`, `.env.local`, `supabase/functions/.env`) are gitignored. Only
  `*.env.example` files are committed, with placeholder values.
- The **service-role key** and **gateway secrets/keys** (`MOCK_WEBHOOK_SECRET`,
  `RATE_LIMIT_SALT`, `TURNSTILE_SECRET`, `CHIP_*`, `HITPAY_*`) live ONLY in Edge Function env
  (`supabase secrets set`). Never in `web/`, never in `VITE_*` vars, never in logs,
  error messages or test fixtures that look real.
- `web/` may only use `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and the optional
  `VITE_TURNSTILE_SITE_KEY` (all public by design).
- CI fails if a real `.env` file is tracked or `web/src` mentions the service role.

## 2. Money is integer sen
- RM 12.50 = `1250`. Columns are `integer` named `*_sen`. No float/numeric money anywhere
  (DB test `no money column uses a floating point or numeric type` enforces it).
- Convert to text only with `formatSen()` (`supabase/functions/_shared/money.ts`).
  ESLint forbids `/ 100` outside money.ts. Gateways that want decimals: convert from sen
  with string formatting, never `amount / 100`.

## 3. The server prices everything
- Clients send ONLY `item_id`, `options`, `qty`, `note` per line, plus pickup name, order
  note and method. Any price/total field is rejected (`invalid_cart` / `invalid_line`).
- **Authority:** SQL `private.price_lines()` (migration `..._private_functions.sql`).
  **Mirror for UI:** `supabase/functions/_shared/pricing.ts`.
  Change both together; `npm run test:db` (pricing-parity) must pass.
- Option surcharges come from `public.option_prices` (iced, large, extras), not code.

## 4. Payments
- An order becomes paid ONLY via `apply_payment_event` (requires amount == `total_sen` and MYR),
  reached from `payment-webhook` → `provider.verifyWebhook()` (signature check), or from the
  `check-payment` status check → `provider.getPaymentStatus()` (server-side gateway query,
  event id `status-check:<gateway ref>`, rate-limited via `claim_payment_status_check`).
- `payment_events` has `unique(provider, event_id)`: duplicates are no-ops. Keep it that way.
- New providers implement `PaymentProvider` (`_shared/providers/types.ts`): `createPayment`,
  `verifyWebhook`, `parseEvent`. `HitPayProvider` is implemented (fixture-tested, not yet
  run against a real account; see docs/hitpay-setup.md). `ChipProvider` is a stub that throws;
  implement with signature verification + fixture tests before enabling. Do not call any
  real gateway from tests.
- Mock provider: HMAC-SHA256 over `${t}.${rawBody}` with `MOCK_WEBHOOK_SECRET`, header
  `x-mock-signature: t=..,v1=..`. Needs `ALLOW_MOCK_PAYMENTS=true`. **Never in production.**
  With `APP_ENV=production` the config loader, `createProvider`, the `MockProvider`
  constructor and the mock-gateway handler all refuse to run (fail closed).
- Gateways that require a payer email (CHIP) get `BUSINESS_EMAIL` (business-owned, from
  Edge Function env, required when `PAYMENT_PROVIDER=chip`). Never ask customers for one.

## 5. Database security (RLS)
- RLS is enabled on **every** table (public and private). New tables: enable RLS, add
  explicit grants and policies in the same migration. Default privileges were revoked,
  so nothing is reachable unless you grant it. `rls.test.ts` checks all of this.
- `anon`: SELECT active `categories`, `menu_items`, `option_prices`, and `settings`;
  EXECUTE `get_order_status(token)` and `get_order_status_by_return_ref(ref)` only. No access to orders/order_items/payment_events.
- Owner = authenticated user with JWT `app_metadata.role = 'owner'` (set via SQL/service
  role; users cannot change app_metadata). Checked by `private.is_owner()` in RPCs and
  inline in RLS policies. Owner reads only PAID orders (`paid_at is not null`).
- All writes go through SECURITY DEFINER RPCs with `set search_path = ''` and explicit
  `grant execute`. Owner RPCs: `advance_order(id, from)`, `undo_advance_order(id, from)`,
  `cancel_order(id)`, `create_cash_order(lines, name, note, cash_received)`,
  `mark_cash_paid(id)`, `undo_mark_cash_paid(id)` (≤60 s), `set_item_sold_out`, `set_item_featured`, `set_online_paused`,
  `get_today_stats`. Service-role-only RPCs: `create_online_order` (takes `p_request_id`, an
  idempotency key: a retry returns the same order), `attach_payment_ref` (also stores
  `payment_url`), `apply_payment_event`, `get_order_by_gateway_ref`, `note_rejected_order_attempt`
  (rejected create-order attempts count toward the per-IP rate limit), `release_payment_claim`
  (frees a payment-creation claim after a failed gateway call), `claim_payment_status_check`
  (rate-limits gateway status checks).
- `private` schema is not exposed by the API. Put helpers there.
- Errors for clients: `private.order_error(code, detail)` (hint `order_error`). Codes are
  listed in `_shared/validation.ts` `ORDER_ERROR_CODES`. Never leak raw DB errors.

## 6. Order status lifecycle
`awaiting_payment` → (verified webhook) → `received` → `preparing` → `ready` → `collected`.
`awaiting_payment` → (15 min, `private.expire_unpaid_orders` via pg_cron) → `expired`.
`received|preparing|ready` → (owner) → `cancelled` (refund done manually outside the app).
Cash orders start at `received`. A cash order entered before the money is handed over has
`cash_pending = true` (badge "Unpaid") until `mark_cash_paid`; for cash orders `paid_at`
means "accepted and numbered". `undo_advance_order` steps back one status per call, each ≤60 s after the last change;
chaining is allowed (owner only). A verified late payment on an `expired` order is still
accepted (real money). `advance_order` requires the expected current status (stale taps fail).
- Order numbers (`A001`…) are assigned **when the order becomes paid** (cash: at
  creation), per business day in `settings.timezone` (Asia/Kuala_Lumpur), so unpaid
  orders never consume numbers.
- The staff board only ever shows paid statuses; customers see status via the token RPC only.

## 7. Input limits and privacy
- qty 1–20 per line, ≤30 lines, pickup name 1–30 chars, notes ≤80 chars (code points),
  text normalised by `cleanText` / `private.clean_text` (keep in sync).
- create-order is rate-limited per hashed client IP (30 per 10 min); raw IPs are never stored.
- Reject sold-out/inactive items, and online orders while `settings.online_paused`.
- Store NO personal data beyond pickup name. No phone, email or address fields
  (the prototype's phone field was intentionally dropped). Gateways that require an
  email get the business-owned `BUSINESS_EMAIL` (see section 4).
- Status URLs contain a secret token: keep `Referrer-Policy: no-referrer`, and do not
  send tokens to analytics or third parties.

## 8. Web app conventions
- SvelteKit **3**: config lives in `web/vite.config.ts` (`sveltekit({...})`), no
  `svelte.config.js`. Import app code with `#lib/...` (package.json subpath imports,
  include the file extension) and shared code from `#lib/shared.ts`.
- Svelte 5 runes. All user-facing text goes through `t()` from `#lib/i18n/index.svelte.ts`;
  add keys to `en.ts` (zh/ms dictionaries come later as `Partial<Messages>`).
- Use the CSS variables in `web/src/app.css` (prototype design tokens). Touch targets ≥44px.
- Keep customer pages light: plain `fetch` (`#lib/api/public.ts`). `supabase-js` is only
  lazy-loaded on staff pages (`#lib/api/staff.ts`).
- Staff UI talks only to the `StaffApi` interface (`#lib/staff/types.ts`) via
  `loadStaffApi()`. The demo adapter (`#lib/demo/`) is selected by
  `import.meta.env.MODE === 'demo'` inline at the import site so production builds drop
  it; `npm run build` fails if demo code leaks. Never import `#lib/demo/*` elsewhere.
- Customer status page polls every 5 s (`STATUS_POLL_MS`), stopping at terminal statuses.
  Staff board uses Realtime (`subscribeToOrders`, Supabase Realtime on `orders`): refetch on events.

## 9. Folder layout
```
supabase/migrations/        append-only. Never edit an applied migration; add a new one
supabase/seed.sql           placeholder menu (idempotent upserts)
supabase/functions/_shared/ runtime-agnostic TS shared by Edge Functions + web
supabase/functions/<fn>/    thin Deno entrypoints (Deno.serve + supabase-js wiring)
supabase/tests/             vitest DB tests (shim = test-only fake Supabase)
web/src/lib, web/src/routes SvelteKit app
```

## 10. Before you finish a change
Run `npm run lint && npm run typecheck && npm run check:deno && npm test && npm run build`
(DB tests need Postgres, see README). Add tests for new RPCs (as anon, non-owner and owner).
Commit messages end with the co-author line used in this repo. Never push without approval.
