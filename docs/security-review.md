# Security review (red team), 2026-12-10

Scope: this repository (branch `sec/pentest`), a local Postgres 16 with the repo's shim +
migrations + seed (`TEST_PG_DB=sec_test`), the Edge Function handlers run through the
existing Node harness, and the production/demo static builds served locally. The live
project `fucwdxfvvpcghiqqhbiz` was inspected **read-only** (advisors, catalog queries in
`begin read only … rollback`). No live writes, no logins, no gateway calls, no load.

## Threat model (summary)

| Asset | Attacker | Entry points |
| --- | --- | --- |
| Money: an order must be paid before it reaches the board, for the right amount | Anyone on the internet with the QR URL (has the anon key + project URL, both public) | `create-order`, `payment-webhook`, `mock-gateway` Edge Functions; PostgREST `/rest/v1` + `/rpc`; Realtime |
| Owner board integrity (iPad), CSV export opened in Excel | A customer typing a pickup name / notes | Free text stored in `orders` / `order_items` |
| Customer order status (pickup name, items) | Someone guessing or harvesting status tokens | `get_order_status(token)`, status URL, Referer |
| Owner account (`app_metadata.role = 'owner'`) | Anyone who can sign up / edit own metadata | Supabase Auth |
| Free-tier quota (RM0/month budget) | Bot / script kiddie | Order flooding, Realtime, Edge invocations |

Trust boundaries: browser → Supabase (anon key, RLS) · gateway → `payment-webhook`
(signature only) · Edge Functions → DB (service role, RPC only) · owner iPad → DB (owner
JWT, SECURITY DEFINER RPCs that re-check the role).

## Findings

Severity = impact × likelihood. "Fixed" means PoC test written first (seen failing),
minimal fix, test now passing.

| ID | Sev | Finding | Where | PoC | Status |
| --- | --- | --- | --- | --- | --- |
| SEC-01 | **Medium** | Unbounded unpaid-order creation → denial of wallet / service. The only brake is 30 orders / 10 min **per IP**; failed attempts are not counted (the hit rolls back with the order); expired `awaiting_payment` orders (up to 30 lines × 80-char notes each) are **never deleted**. A botnet / rotating proxies fills the 500 MB free DB, burns Edge invocations and egress, and Supabase pauses or blocks the project (the truck cannot take orders). | `create_online_order`, `private.hit_rate_limit`, `expire_unpaid_orders` | Reasoned + `orders.test.ts` rate-limit test shows per-key buckets only | **Fixed** (owner decision: options 1, 2, 4; migration `20261210000400`, `quality.test.ts` Q16) |
| SEC-02 | Low | Rate-limit key could be chosen by the client: `clientIp()` used a client-sent `x-real-ip` or the left-most `x-forwarded-for` whenever `cf-connecting-ip` was absent, so rotating a header gave each request a new bucket. | `_shared/http.ts` | `_shared/security.test.ts` "SEC-02" | **Fixed** a0971c9 |
| SEC-03 | Low | `undo_advance_order` can be chained: each undo refreshes `status_updated_at`, re-opening the 60 s window, so an owner (or a stolen owner session) can walk `collected → ready → preparing → received`. CLAUDE.md says undo "steps back once", but `staff.test.ts` expects chaining and the demo adapter does it too. | `20261208000700_staff_cash_undo.sql` | `supabase/tests/security.test.ts` "SEC-03" | **Decided**: multi-step undo kept (owner-only, one step per call, 60 s per step); tests pin it |
| SEC-04 | Low | Invisible / bidi-control characters accepted in pickup name and notes. `U+202E` (RLO) reverses the rest of the line on the owner board (spoofed names/notes); a name of only `U+200B` renders blank yet passes "1–30 chars". | `private.clean_text`, `cleanText` | `security.test.ts` "SEC-04" (3 tests incl. SQL/TS parity) | **Fixed** 608cac1 (migration `20261210000200`) |
| SEC-05 | Low | `loadConfig` accepted the committed `.env.example` placeholders for `MOCK_WEBHOOK_SECRET` (≥ 32 chars) and `RATE_LIMIT_SALT` (≥ 16 chars). A dev/staging deploy copied from the example has public secrets: anyone can sign mock "paid" webhooks. | `_shared/config.ts` | `_shared/security.test.ts` "SEC-05" | **Fixed** a0971c9 |
| SEC-06 | Low | `readTextLimited` buffered a chunked body without `content-length` completely before checking the size (memory DoS on the function). | `_shared/http.ts` | `_shared/security.test.ts` "SEC-06" (10 MB stream) | **Fixed** a0971c9 |
| SEC-07 | Low | (= RT-04 below) Status token goes to the gateway: `returnUrl = SITE_URL/order/<token>` is passed to `provider.createPayment` (a third party; CLAUDE.md §7). Low impact (token shows name + items only) and the redirect needs to land somewhere. | `handlers/create-order.ts` | Code review | **Fixed** (RT-04, migration `20261225000100`) |
| SEC-08 | Info | `U+0000` inside a line note reached Postgres (jsonb rejects it) → generic 500 instead of a 4xx. No data impact. | `validation.ts` | `security.test.ts` "SEC-08" | **Fixed** 608cac1 |
| SEC-09 | Info | CSV guard missed a leading LF and the full-width `＝ ＋ － ＠` forms (some spreadsheet locales normalise them). Hardening; pickup text is already cleaned of control chars. | `web/src/lib/util/csv.ts` | `csv.test.ts` | **Fixed** 53c931b |
| SEC-10 | Info | No `Strict-Transport-Security` header. | `web/static/_headers` | `security-headers.prod.spec.ts` SEC-H1 | **Fixed** 53c931b |
| SEC-11 | Info | Live migration history drift: `staff_cash_undo` objects exist live (`cash_pending`, `mark_cash_paid`, `undo_advance_order`) but the migration is **not** in `supabase_migrations` history; live versions are timestamps from 2026-12-09, not the repo's. The next `supabase db push` may try to re-apply it and fail (`drop function` / `add column`). | live project | read-only `list_migrations` + catalog | **Open** (`supabase migration repair` by the owner) |
| SEC-12 | Info | Realtime: anyone with the anon key can open public Broadcast/Presence channels (quota use, not data). `orders` change events are protected (anon has no SELECT; non-owners fail `orders_owner_read`). | Realtime settings | read-only catalog | **Open**: consider "private channels only" + a `realtime.messages` policy for the board channel |
| SEC-13 | Info | `APP_ENV` defaults to `development` when unset. Production is still safe (mock needs `PAYMENT_PROVIDER=mock` + `ALLOW_MOCK_PAYMENTS=true`), but the marker fails open. | `_shared/config.ts` | Code review | **Open**: set `APP_ENV=production`; consider requiring it in deployed functions |
| SEC-14 | Info | Auth settings of the live project (sign-ups, anonymous sign-ins, leaked-password protection, email rate limits) are not readable read-only via SQL. | Dashboard | n/a | **Open**: verify sign-ups + anonymous sign-ins are OFF in Auth settings |

### Fixes needing a decision

**SEC-01 (Medium).** Options, cheapest first; pick one or more:
1. Retention: a daily pg_cron job deleting `expired` orders older than e.g. 7 days
   (payment_events keep their audit row; `order_id` is `on delete set null`). A real
   payment arriving after deletion becomes `unknown_order` and must be handled by hand.
2. A global ceiling next to the per-IP one, e.g. at most N `awaiting_payment` orders
   created per 10 min overall (bucket `create_order:global`). Bounds the damage, but an
   attacker can then block online ordering for everyone until the window rolls (cash
   orders still work).
3. Cloudflare Turnstile (free) on checkout, verified in `create-order`.
4. Count failed attempts too (needs the hit committed outside the order transaction,
   e.g. a separate RPC call before `create_online_order`).

**SEC-01 decision (quality pass).** Implemented 1 (daily `private.purge_expired_orders()`,
7 days after expiry), 2 (at most 100 simultaneous `awaiting_payment` orders, error `busy`,
503, "We're very busy") and 4 (`note_rejected_order_attempt()` counts every rejected
attempt in its own transaction; over the limit every request gets 429). Turnstile (3) not
done.

**SEC-03 decision (quality pass).** Multi-step undo stays (owner convenience). The tests
below were the sketch for the rejected "once" rule.

**SEC-03 (Low).** If "once" is the rule: add `orders.advanced_at timestamptz`, set it in
`advance_order`, require `advanced_at > now() - 60 s` in `undo_advance_order` and clear
it there; update `staff.test.ts` (it currently asserts two undos in a row), the demo
adapter (`staff-demo.ts`), and un-skip the PoC.

## Hardening pass, 2026-12-24 (SR-01, RT-02, RT-04, privacy)

Sources: `review/security-review` (SR-01), `review/redteam-2` (RT-02, RT-04),
`review/policies` (privacy gaps). Tests first; all in `supabase/tests/hardening.test.ts`
unless noted.

| ID | Sev | Finding | Status |
| --- | --- | --- | --- |
| SR-01 | Low | A repeated `request_id` skipped the rate limit and, while the order had no payment page yet, called `provider.createPayment()` again for every copy (N parallel copies = N gateway purchases; also after expiry). | **Fixed** (migration `20261224000100`) |
| RT-02 | Medium | The global 100-order cap is a cheap outage lever (≈4 IPs fill it). | **Mitigation ready, off by default**: Cloudflare Turnstile behind `TURNSTILE_SECRET` / `VITE_TURNSTILE_SITE_KEY` |
| RT-04 | Low/Info | The 192-bit status token travels to the gateway in `returnUrl`. | **Resolved** (migration `20261225000100`, see "RT-04 resolved" below) |
| PRIV-1 | Privacy | `payment_events.raw` stored the whole webhook (may hold payer name, email, phone, bank details). | **Fixed** (migration `20261224000200`) |
| PRIV-2 | Privacy | No retention: names and notes on old orders were kept forever. | **Fixed** (migration `20261224000300`) |

**SR-01 fix.** `orders.payment_started_at` is a claim on creating the order's payment.
`create_online_order` gives it to the creator of a new order; for a repeated id
`private.replayed_order` takes it with one atomic
`UPDATE … WHERE gateway_ref IS NULL AND status = 'awaiting_payment' AND expires_at > now()
AND (payment_started_at IS NULL OR payment_started_at < now() - 30 s) RETURNING`, and
answers `payment: 'create' | 'ready' | 'pending'`. Only `'create'` calls the gateway; a
failed call frees the claim with `release_payment_claim(order, claim)` (service role) so
the customer's retry works at once. A `'pending'` caller waits up to 3 s in-request for
the winner's page, then gets `409 payment_pending` + `Retry-After: 2`; the phone retries
by itself (same id, twice). An order that can no longer be paid (expired, past
`expires_at`, cancelled) raises `order_expired` (409) without a gateway call; the phone
then starts a new checkout id. Every repeat of a request id now counts toward the
per-IP limit (30 / 10 min). Stale-claim timeout: 30 s, so the gateway call must time out
sooner than that. Tests: 20 parallel copies → 1 `createPayment` and 1 gateway payment;
20 parallel retries after a failed first call → 1 new call; 31st repeat → 429; expired /
cancelled → `order_expired`, no call; stale claim taken over; release only by the holder,
service role only. Q9 idempotency tests unchanged and green. Phone: `hardening.net.spec.ts` H1/H2.

**RT-02 (Turnstile).** Off unless configured.
- Server: with `TURNSTILE_SECRET` set (Edge env), create-order verifies `turnstile_token`
  at `https://challenges.cloudflare.com/turnstile/v0/siteverify` before any DB work
  (`_shared/turnstile.ts`; `fetch` injected, tests use a fake). Missing / invalid /
  reused / wrong-action token → `403 captcha_failed` (counted toward the limit);
  Cloudflare unreachable or slow (5 s) → `503 captcha_unavailable`. Only secret + token
  are sent (no IP).
- Web: with `VITE_TURNSTILE_SITE_KEY` set (public site key), the cart imports
  `#lib/customer/turnstile.ts` only when Pay is tapped, loads Cloudflare's script once,
  and gets a fresh token per create-order request from an invisible widget
  (`execution: 'execute'`, `appearance: 'interaction-only'`; a box appears only if
  Cloudflare needs a tick). Failures show "We couldn't confirm you're not a robot. Please
  tap Retry." Unset key: nothing loads, no token is sent (demo build unchanged).
- CSP (`web/scripts/csp-policy.mjs`): `script-src` and `frame-src` get
  `https://challenges.cloudflare.com` only when the key is set; never in the demo build.
- To turn on: create a Turnstile widget (managed mode) for the site's domain, set
  `TURNSTILE_SECRET` with `supabase secrets set`, build the web app with
  `VITE_TURNSTILE_SITE_KEY`, deploy both together (a secret without the key = every
  online order refused). Owner decision still open: per-IP budget / cap size.
- Note for the project manager: CLAUDE.md §1 lists only two `VITE_*` variables for `web/`;
  `VITE_TURNSTILE_SITE_KEY` is a third public value and should be added there.

**RT-04 design (original note, superseded by "RT-04 resolved" below).** Replace
`returnUrl = SITE_URL/order/<public_token>` with `SITE_URL/order/return?ref=<return_ref>`:
1. Migration: `orders.return_ref text not null unique default encode(gen_random_bytes(16),'hex')`
   (separate from `public_token`).
2. `create-order` passes the return ref to `createPayment` and also returns `returnRef` to
   the phone, which stores it beside the token in `recentOrders`.
3. New route `/order/return`: if `recentOrders` has that ref, go to `/order/<token>`
   (the usual case: same browser). Otherwise (the payment app reopened the link in
   another browser) call a new anon RPC `get_order_status_by_return_ref(ref)` that
   returns status, order number and total only (no name, no items), valid while the
   order is open, and show a reduced status page.
4. `MockProvider` must keep the query string (`pathname + search`) and the mock page's
   return check must accept `/order/return?ref=[0-9a-f]{32}`; e2e fixtures that expect
   `/order/<token>` after paying change with it.
Why not now: it touches the mock gateway, the fixtures of four Playwright suites and a
new customer page, and the real gateway may impose its own return parameters (CHIP
`success_redirect`, HitPay `redirect_url` + `reference`). Do it with the CHIP/HitPay work.

**PRIV-1 (payment_events).** Kept per event: provider, event_id, event_type,
gateway_ref, amount_sen, currency, `gateway_status` (new), outcome, timestamps, and
`raw` = a redacted copy with an allowlist of non-personal keys (`id, type, event,
event_type, created, created_at, status, ref, reference, amount, amount_sen, currency,
payment_id, purchase_id`, scalars only, one nested `data` level). Redacted twice:
`parseEvent` (`_shared/providers/redact.ts`) and `apply_payment_event`
(`private.redact_payment_payload`, keep the two lists in sync). Existing rows are
scrubbed by the migration. Real providers must build `raw` with `redactPayload()`.
Tests: a webhook full of payer name / email / phone / card digits through the real
handler stores none of them; the SQL function redacts a raw payload by itself.

**PRIV-2 (retention).** `settings.personal_data_retention_days` (default 90, 7–3650,
public read). Daily pg_cron job `anonymise-finished-orders` (19:53 UTC) runs
`private.anonymise_finished_orders()`: collected / cancelled / expired orders older than
the period lose `pickup_name`, `note` and item notes; amounts, items, status, order number
and timestamps stay. `pickup_name` may be NULL only on finished orders (check
constraint); `get_order_status` returns `''` for it; the owner board / CSV export show
blank. Expired unpaid orders are still deleted after 7 days (`purge_expired_orders`).
`payment_events` hold no personal data after PRIV-1, so they are kept for accounting.

## Tried and held up

All kept as regression tests in `supabase/tests/security.test.ts` unless noted.

- **Price tampering**: any `price`/`total`/unknown field rejected (envelope + per line);
  server prices from `menu_items`/`option_prices` (existing tests).
- **Quantities**: `"1"`, `1.5`, `-1`, `0`, `21`, `2^31`, `1e300`, `true`, `null`, arrays,
  objects → `invalid_qty`. Max legal cart (30 × 20 × max prices) stays < 2^31 sen.
- **Options**: options not allowed for the item, duplicate extras, non-extra codes as
  extras, string sugar, unknown option keys → rejected. Sold-out / inactive / paused
  checks happen in SQL (existing tests).
- **Payments**: event for order A with B's amount → `amount_mismatch`; non-MYR →
  `currency_mismatch`; other provider name → `unknown_order`; replay / duplicate event ids
  (incl. concurrent) are no-ops; 20 concurrent payments → 20 distinct numbers, no gaps.
- **Webhook forgery**: missing/empty header, wrong secret, ±301 s timestamps, uppercase
  hex, truncated signature, signature for another timestamp, missing `t`/`v1`, fractional
  `t`, body changed after signing → all 401 and nothing stored. Comparison is constant
  time over fixed-length hex.
- **Cancel/advance race**: row-level `update … where status = …` serialises; never corrupt.
- **Data access**: anon/non-owner cannot read `orders`, `order_items`, `payment_events`,
  `private.*`; owner check reads `app_metadata` only (spoofed `user_metadata.role=owner`
  → `owner_only`); every function in `public`/`private` pins `search_path=""`; anon and
  authenticated cannot CREATE in `public`/`private`; `private` is not exposed
  (`config.toml` `schemas = ["public"]`). `rls-matrix.test.ts` already pins every grant.
- **Status tokens**: 192-bit `gen_random_bytes`, strict `^[0-9a-f]{48}$` check, SQL-ish
  and all-zero guesses → null. `Referrer-Policy: no-referrer` (header + meta).
- **Realtime**: publication contains only `public.orders`; RLS limits events to the owner
  and PAID orders. Live project matches.
- **XSS**: no `{@html}` with user data (only static icon SVGs); Svelte escapes names and
  notes; CSP `script-src 'self' 'sha256-…'`, `object-src 'none'`, `base-uri 'none'`,
  `frame-ancestors 'none'` + `X-Frame-Options: DENY` (clickjacking).
- **Open redirects**: staff `?next=` only accepts `/staff…` (not `//`); mock page only
  returns to `^/r/[0-9a-f]{32}$` (RT-04) or `^/order/[0-9a-f]{48}$`; gateway redirects only `http(s):`.
- **Bundles**: production build has no source maps, no service-role / gateway secret
  strings, no demo code (`assert-no-demo`), no `/staff` links from customer pages.
- **Mock gateway in production**: refused by `loadConfig`, `createProvider`, the
  `MockProvider` constructor and the handler when `APP_ENV=production` (existing tests).
  No Edge Functions are deployed on the live project yet.
- **Live project (read-only)**: RLS on all 10 tables, grants match the repo, anon can
  execute only `get_order_status`, `pg_graphql` not installed, cron jobs active. Advisor
  WARNs (SECURITY DEFINER callable by anon/authenticated) are the intended RPC surface.

## HitPay provider (2026-12-24)

`_shared/providers/hitpay.ts`, setup in `docs/hitpay-setup.md`. Checklist status for
HitPay: **done** — raw-body HMAC-SHA256 (`Hitpay-Signature`, per-webhook salt),
constant-time, 64 KiB cap, fixture tests (valid / wrong salt / tampered / missing /
malformed / replay = duplicate); exact decimal → sen (> 2 decimals refused); "paid" only
when the signed body says `completed` (the unsigned `Hitpay-Event-*` headers can only
downgrade); event id = `payment_request.<status>:<payment id>`; `raw` via
`redactPayload()`; 10 s gateway timeout (< 30 s SR-01 window); secrets only in Edge env;
production refuses `HITPAY_ENV=sandbox` unless `HITPAY_ALLOW_SANDBOX_IN_PRODUCTION=true`.
CSP: no change needed (the cart navigates to the checkout with `location.assign`, which
CSP does not restrict). `reference_number` is the internal order id, not the status token.

Still open:
- ~~RT-04~~ resolved 2026-12-25: HitPay's `redirect_url` is now `SITE_URL/r/<return_ref>`
  (HitPay appends `?reference=<payment request id>&status=…`, which the page ignores).
- HitPay signatures have **no timestamp**: a captured delivery can be replayed, but it is a
  duplicate event id or `already_paid`, never a second payment.
- ~~No "fetch payment request status" fallback~~ added 2026-12-25 (webhook-miss fallback
  below). HitPay's retry policy for failed deliveries is still UNVERIFIED.

## RT-04 resolved + webhook-miss fallback (2026-12-25)

Tests first. Server: `supabase/tests/payment-return.test.ts` (real create-order,
payment-webhook, check-payment and mock-gateway handlers against Postgres; gateways are
injected fakes, no network); unit: `providers/hitpay.test.ts`, `providers/mock.test.ts`;
phone: `web/src/lib/customer/paycheck.test.ts`, `persist.test.ts`, demo adapter tests,
`web/tests/flows/rt04.net.spec.ts` R1–R4b.

**RT-04 (migration `20261225000100_return_ref.sql`).**
- `orders.return_ref`: random 128-bit hex (`gen_random_bytes(16)`), unique, separate from
  `public_token`. `create_online_order` / `replayed_order` also answer it (a retried
  checkout gets the same ref); `create-order` returns `returnRef` to the phone and passes
  `returnUrl = SITE_URL/r/<return_ref>` to `createPayment`. Tests assert the token is in
  no part of the outgoing gateway request: the whole mock `createPayment` input, and the
  HitPay request URL, headers and form body.
- `/r/<ref>` (web): the phone that ordered keeps `returnRef` beside the token in
  `recentOrders` and is sent to `/order/<token>` (replaceState). Any other browser calls
  the anon RPC **`get_order_status_by_return_ref(p_ref)`**: `{status, order_no (only once
  paid), total_sen}`, nothing else (no token, name, items). Unknown, malformed or older
  than 24 h (from `created_at`) → `NULL`, one generic answer. Rate limit: 150 lookups per
  order per 10 min (a 5 s poll uses 120), then `rate_limited`; misses write nothing, so
  guessing cannot grow `private.rate_limits`. Guessing a 128-bit ref is not feasible anyway.
- Mock gateway: `get_order_by_gateway_ref` answers `return_ref` instead of `public_token`;
  the mock page returns to `/r/<ref>` (it still accepts old `/order/<token>` links).
- `Referrer-Policy: no-referrer` unchanged (header + meta); `/r/<ref>` added to the SEC-H1
  header check, and R2 asserts the meta tag on the return page.

**Webhook-miss fallback (migration `20261225000200_payment_status_check.sql`).**
- New Edge Function `check-payment` (`verify_jwt = false`), body `{token}` or
  `{return_ref}`. Answers only `paid | pending | wait (retryAfterS) | closed | unknown`,
  429 `rate_limited`, 502 `gateway_unavailable`; never order details.
- Service-role RPC `claim_payment_status_check(p_token, p_return_ref, p_rate_key)` decides
  atomically: per hashed IP 60 calls / 10 min (every call counts, unknown tokens too); per
  order not before 20 s after creation, then at most once per 15 s
  (`orders.status_checked_at`) and 20 times in all (`orders.status_check_count`); only
  unpaid online orders (`awaiting_payment` or `expired`, gateway ref set) up to 24 h old.
  It never touches the SR-01 payment claim (`payment_started_at`).
- `PaymentProvider.getPaymentStatus(ref)` (optional). HitPay:
  `GET {base}/v1/payment-requests/{id}` with `X-BUSINESS-API-KEY` (verified, see
  `docs/hitpay-setup.md`); `completed` + a `succeeded` payment → `payment.paid`, amount
  parsed exactly, payment and request must agree, response id must equal the asked id,
  404 → unknown, other errors / 10 s timeout → 502. Mock: injectable `statusLookup`
  (tests); without it every payment reads as pending.
- A paid answer goes through the SAME `apply_payment_event` with event id
  `status-check:<gateway ref>`: repeats are duplicates; the DB re-checks amount == total
  and MYR (`amount_mismatch` / `currency_mismatch` recorded, order unpaid); a race with the
  real webhook is serialised by the row lock → exactly one `applied`, the other
  `already_paid`. Pending / failed / unknown write nothing.
- Phone: the status page (and `/r/<ref>`) asks when the order has been unpaid for ≥ 20 s,
  at most every 15 s, honouring `retryAfterS`, silent on errors.
- No pg_cron sweep (it would need `pg_net` and the gateway key inside Postgres).

Remaining risks: the status endpoint has no documented rate limit (we stay far below any
sane one); a customer who closes the page before the webhook-miss check runs still
depends on the webhook (the late payment is accepted whenever it arrives; the owner can
also see it in the HitPay dashboard); `return_ref` is visible to the gateway and to the
browser history of the paying app (status/number/total only, 24 h).

## Checklist for the real gateway (CHIP / HitPay)

- [ ] `verifyWebhook`: verify over the **raw** body with the gateway's documented scheme
      (CHIP: RSA public key `X-Signature`; HitPay: HMAC with the salt), constant-time,
      return `false` on any parse doubt. Fixture tests for: valid, wrong key, tampered
      body, missing header, replayed event id, stale timestamp if the gateway signs one.
- [ ] `parseEvent`: amount → integer sen **without floats** (parse the decimal string);
      reject events whose status is not a final "paid"; map the gateway's unique event /
      transaction id to `eventId` (not the purchase id, or later events are dropped as
      duplicates).
- [x] Never trust the browser return (`success_redirect`) as payment proof; only the
      webhook (or the server-side status check, `check-payment`) marks paid, always
      through `apply_payment_event`. CHIP still needs its own `getPaymentStatus`.
- [ ] Refunds stay manual; `cancel_order` reports `refund_required`.
- [x] SEC-07 / RT-04: return URL without the status token (`/r/<return_ref>`).
- [ ] `parseEvent` builds `raw` with `redactPayload()` and fills `status` (PRIV-1).
- [ ] Gateway `createPayment` call times out in < 30 s (SR-01 stale-claim window).
- [ ] Secrets only via `supabase secrets set`; add the new names to `.env.example` as
      placeholders (the SEC-05 check rejects `replace-with…` values).
- [ ] CSP: extend `form-action` / `connect-src` only for the gateway origin, if needed.
- [ ] `APP_ENV=production`, `ALLOW_MOCK_PAYMENTS` unset, do not deploy `mock-gateway`.
- [ ] After deploy: confirm the function sees `cf-connecting-ip` (SEC-02; log only that
      the header exists, never its value) and that `payment-webhook` rejects an unsigned POST.
- [ ] Gateway dashboard: restrict webhook URL to `…/functions/v1/payment-webhook`,
      enable only Touch 'n Go + FPX, set the payment expiry ≤ the 15 min order window.

## Re-run

```bash
pg_ctlcluster 16 main start
export TEST_PG_DB=sec_test
npm run lint && npm run typecheck && npm run check:deno && npm test
npm run build && npm run build:demo
npx vitest run --project db supabase/tests/security.test.ts      # findings + held-up
npx vitest run --project unit supabase/functions/_shared/security.test.ts
cd web && PW_DEMO_PORT=4510 PW_FORCE_CHROMIUM=1 PW_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome \
  npx playwright test -c playwright.demo.config.ts
T2_DEMO_PORT=4511 T2_PROD_PORT=4512 PW_FORCE_CHROMIUM=1 PW_CHROMIUM_EXECUTABLE=/usr/bin/google-chrome \
  npx playwright test -c tests/owner/playwright.owner.config.ts security-headers
```

The new migration `20261210000200_clean_text_invisible_chars.sql` is **not** applied to the
live project (out of scope: read-only). Apply it with the normal `supabase db push` after
fixing SEC-11.

Migrations of the 2026-12-24 hardening pass, **not** applied live; apply in this order:
`20261224000100_payment_creation_claim.sql`, `20261224000200_payment_events_redaction.sql`,
`20261224000300_personal_data_retention.sql` (deploy the Edge Functions from the same
commit right after: the new `create-order` expects the `payment` field, and the new store
sends `p_status`).
