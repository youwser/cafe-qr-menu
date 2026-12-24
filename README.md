# Kopi Kinari (placeholder) — QR ordering

QR ordering for a takeaway-only coffee truck in Malaysia. Customers scan a QR code,
order on their phone, pay online (Touch 'n Go eWallet or FPX via a payment gateway),
and watch their order status live. The owner runs the order board on an iPad.

> **Status: foundation only.** Database, security model, payment plumbing, Edge
> Functions, tests and CI are in place. Customer and staff UIs are placeholders that
> prove the wiring. The **mock** provider and **HitPay** (see `docs/hitpay-setup.md`) work; CHIP is a stub.

Agents and contributors: read [`CLAUDE.md`](./CLAUDE.md) first. It lists the rules
that must not be broken (money in sen, RLS, secrets, status lifecycle).

---

## Architecture

```
 Phone (customer)                    iPad (owner)
 SvelteKit static SPA  ───────────── SvelteKit static SPA (/staff)
 Cloudflare Pages (free)             supabase-js: Auth + Realtime + RPCs
        │  fetch (anon key)                    │  owner JWT (app_metadata.role=owner)
        ▼                                      ▼
 ┌───────────────────────── Supabase (free tier) ─────────────────────────┐
 │ PostgREST: SELECT menu/settings (RLS)   rpc get_order_status(token),    │
 │            get_order_status_by_return_ref(ref) (status/number/total)    │
 │            owner RPCs: advance_order, cancel_order, create_cash_order,  │
 │            set_item_sold_out, set_online_paused, get_today_stats,       │
 │            mark_cash_paid, undo_advance_order                           │
 │ Edge Functions (Deno, service role):                                    │
 │   create-order ──► create_online_order (validate + price from DB)       │
 │        └─► provider.createPayment ──► redirect to gateway               │
 │   payment-webhook ◄── gateway  verify signature ──► apply_payment_event │
 │   check-payment ◄── status page: webhook late? ask gateway ──► same RPC │
 │   mock-gateway (DEV ONLY) signs fake webhooks                           │
 │ Postgres: RLS on every table, pg_cron expiry job, Realtime on orders    │
 └─────────────────────────────────────────────────────────────────────────┘
```

**Payment flow**

1. Customer submits item ids + options + qty + pickup name (+ note). No prices.
2. `create-order` validates, then `create_online_order` (SQL) prices every line from
   the DB and inserts an `awaiting_payment` order (expires in 15 min, no order number yet).
3. The provider creates a payment; the customer is redirected to pay. The gateway's
   return link is `/r/<return_ref>` (an opaque per-order ref, never the status token);
   the phone that ordered maps it to its `/order/<token>` page, any other browser sees
   status, order number and total only.
4. The gateway calls `payment-webhook`. The signature is verified, then
   `apply_payment_event` (one DB transaction) records the event idempotently, checks
   amount == `total_sen` and currency == MYR, marks the order `received` and assigns
   the next order number for the business day (`A001`, `A002`, …, Asia/Kuala_Lumpur).
5. The customer's `/order/<token>` page polls `get_order_status` every 5 s. The staff
   board receives the paid order through Supabase Realtime. If the webhook is late (order
   unpaid for > 20 s), the page also asks `check-payment`, which looks the payment up at
   the gateway and applies a completed one through the same `apply_payment_event`
   (event id `status-check:<gateway ref>`; at most every 15 s, 20 per order, 60 per IP / 10 min).

**Order status lifecycle**

```
awaiting_payment ──(verified webhook)──► received ─► preparing ─► ready ─► collected
       │                                     └──────────┴──────────┴──► cancelled (owner; refund outside app)
       └──(15 min, pg_cron)──► expired   (a late verified payment still moves it to received)
cash order (owner) ─────────────────────► received (numbered at creation;
                                           cash_pending until "Mark paid" if cash not yet received)
```

## Repository layout

```
.
├── CLAUDE.md                     rules for agents (read first)
├── package.json                  npm workspaces root: lint, typecheck, tests
├── vitest.config.ts              projects: unit (shared TS) + db (Postgres)
├── eslint.config.js
├── .github/workflows/
│   ├── ci.yml                    lint, typecheck, deno check, tests, build, e2e
│   └── keepalive.yml             pings Supabase every 3 days (free-tier pause)
├── supabase/
│   ├── config.toml               Supabase CLI config (signups off, verify_jwt per fn)
│   ├── migrations/               schema, private fns, RPCs, RLS/grants, realtime/cron
│   ├── seed.sql                  placeholder menu: 41 items, 6 categories, option prices
│   ├── functions/
│   │   ├── .env.example          Edge Function secrets template
│   │   ├── _shared/              runtime-agnostic TS (also imported by web/)
│   │   │   ├── pricing.ts        TS mirror of SQL pricing (parity-tested)
│   │   │   ├── validation.ts     limits, cleanText, OrderError codes
│   │   │   ├── money.ts          formatSen (integer sen only)
│   │   │   ├── store.ts          RPC-only data access (RpcClient interface)
│   │   │   ├── config.ts         env loading/validation
│   │   │   ├── providers/        PaymentProvider + MockProvider, HitPayProvider, Chip stub
│   │   │   └── handlers/         create-order, payment-webhook, check-payment, mock-gateway
│   │   ├── create-order/index.ts      Deno entrypoints (thin)
│   │   ├── payment-webhook/index.ts
│   │   ├── check-payment/index.ts
│   │   └── mock-gateway/index.ts
│   └── tests/                    DB + handler tests against real Postgres
│       ├── shim/supabase_shim.sql   fake auth schema/roles (TEST ONLY)
│       └── *.test.ts
└── web/                          SvelteKit 3 + adapter-static (SPA)
    ├── vite.config.ts            SvelteKit config lives here in Kit 3
    ├── playwright.config.ts      projects: phone (iPhone 13), ipad
    ├── static/_headers           Cloudflare Pages security/cache headers
    └── src/
        ├── app.css               design tokens from the prototype
        ├── lib/
        │   ├── i18n/             en.ts dictionary + t() (zh/ms later)
        │   ├── customer/         customer app: CustomerApi seam, cart/menu/order stores,
        │   │                     components (sheet, item rows, cart lines, tracker)
        │   ├── demo/             demo-only adapters + shared demo db (--mode demo only)
        │   ├── api/public.ts     customer API (plain fetch, anon key)
        │   ├── api/staff.ts      owner API (lazy supabase-js, Realtime stub)
        │   ├── shared.ts         re-exports supabase/functions/_shared
        │   ├── cart/, util/      cart ops, polling, CSV export
        └── routes/               (customer)/: / , /cart, /order/[token], /pay/mock/[ref]
                                  staff/: /staff, /staff/stats, /staff/menu
```

## Prerequisites

- Node.js **22.17+** (`.nvmrc`), npm 10+
- For DB tests: any PostgreSQL **15+** server you can reach as a superuser
  (local install, or `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16`)
- For the full local stack: [Supabase CLI](https://supabase.com/docs/guides/local-development) + Docker
- Deno is installed as an npm devDependency (used for `npm run check:deno`)

## Setup

```bash
npm install                                    # installs root + web workspace

# Full local stack (optional, needs Docker + Supabase CLI)
supabase start                                 # prints API URL + anon key
supabase db reset                              # applies migrations + seed.sql
cp supabase/functions/.env.example supabase/functions/.env   # fill in secrets
supabase functions serve --env-file supabase/functions/.env

cp web/.env.example web/.env.local             # VITE_SUPABASE_URL + anon key
npm run dev                                    # http://localhost:5173
```

Without a backend the web app still runs and shows a "backend not configured" notice.

### Demo mode (no backend)

`npm run build:demo` builds the app with in-browser demo data adapters into
`web/build-demo/` (`npm run dev:demo` for a dev server).

- **Customer** (`/`): the full flow works (menu, options, cart, mock Touch 'n Go / FPX
  payment with success or failure, live status). A "DEMO" bar is always shown; on the
  status page "Barista: next step" moves the order along.
- **Staff** (`/staff`): sign in with any email and password; seed orders and buttons to
  simulate an online order, a dropped connection and an expired session.
- Both share one demo "database" in the browser's localStorage (`web/src/lib/demo/db.ts`,
  reseeded each business day), so a customer order paid in one tab appears on the staff
  board in another, and the staff sold-out / pause switches reach the demo menu.
 Demo code exists only
in `--mode demo` builds: `npm run build` (production) fails if any of it reaches
`web/build` (`web/scripts/assert-no-demo.mjs`). Never deploy `build-demo`.

### Create the owner account

Sign-ups are disabled. Create the single owner user in Supabase Studio
(Authentication → Add user, email + password), then mark it as owner in the SQL editor:

```sql
update auth.users
   set raw_app_meta_data = raw_app_meta_data || '{"role": "owner"}'
 where email = 'owner@example.com';
```

The role is read from the JWT, so sign out and in again after changing it.
`app_metadata` can only be changed with the service role, never by the user.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Vite dev server for `web/` |
| `npm run build` | Static build to `web/build` |
| `npm run lint` | ESLint + Prettier check |
| `npm run typecheck` | `tsc` for shared/tests + `svelte-check` for web |
| `npm run check:deno` | `deno check` of the three Edge Function entrypoints |
| `npm run test:unit` | Pure TS tests for `supabase/functions/_shared` |
| `npm run test:db` | Creates a fresh `cafe_qr_test` DB, applies shim + migrations + seed, runs RLS / pricing parity / order / webhook tests |
| `npm run test -w web` | Web unit tests (i18n, cart, polling, CSV) |
| `npm test` | unit + db + web |
| `npm run test:e2e` | Playwright smoke tests, then e2e on the demo build: staff app (iPad landscape + portrait) and customer app (iPhone 13 + 360×640 Android) |
| `npm run build:demo` | Demo build (in-memory data, labelled DEMO) to `web/build-demo` |
| `npm run test:owner` | Owner iPad flows S1–S12, edge cases E7/E8/E17 and security headers (`web/tests/owner`; demo build + production build with mocked Supabase, ports 4450/4451) |
| `npm run test:a11y` | axe-core scan of every customer and staff screen + keyboard-only order (`web/tests/a11y`) |

DB tests connect with `TEST_PG_ADMIN_URL`
(default `postgres://postgres:postgres@localhost:5432/postgres`) and recreate the
database `cafe_qr_test` (override with `TEST_PG_DB`). They never touch other databases.

Review screenshots (not part of the normal run):
`SCREENSHOT_DIR=/path npm run test:e2e:demo -w web -- --project=iphone-13 customer-screenshots`
(and `--project=ipad-landscape screenshots` for the staff app).

E2E: CI uses WebKit for the Apple device projects. If WebKit cannot be downloaded,
run the same device emulation on Chromium:
`PW_FORCE_CHROMIUM=1 PW_CHROMIUM_EXECUTABLE=/path/to/chrome npm run test:e2e`.

## Deploy (RM0/month): nothing is deployed yet

**Supabase (free tier)**

1. Create a project in the Singapore region (closest to Malaysia).
2. `supabase link --project-ref <ref>` then `supabase db push` (applies migrations;
   pg_cron jobs are scheduled automatically when the extension is available).
3. Load the placeholder menu once: run `supabase/seed.sql` in the SQL editor.
   Then fill in what customers are told (SQL editor): `settings.payment_gateway` (name shown
   before the redirect), `settings.halal_cert_no` (nothing about halal is shown without
   it) and `menu_items.allergens` (check every item; the seed's are placeholders).
   When updating an existing project, run `supabase db push` **before** deploying the web
   app: the menu query reads the new columns.
4. Auth: keep sign-ups disabled; create the owner (see above).
5. Secrets: `supabase secrets set --env-file <prod env file>` with `APP_ENV=production`,
   `SITE_URL`, `ALLOWED_ORIGINS`, `PAYMENT_PROVIDER`, `RATE_LIMIT_SALT`, the gateway keys
   and `BUSINESS_EMAIL` (a business-owned address; CHIP requires a payer email and we
   never ask customers for one). Optional: `TURNSTILE_SECRET` turns on the Cloudflare
   Turnstile robot check at checkout (set it together with the web app's
   `VITE_TURNSTILE_SITE_KEY`, see `docs/security-review.md` RT-02).
   **Never set `ALLOW_MOCK_PAYMENTS=true` in production**;
   with `APP_ENV=production` every mock payment path refuses to load anyway.
6. `supabase functions deploy create-order payment-webhook check-payment` (do not deploy
   `mock-gateway` to production; it is inert anyway without the flag).
7. Register `https://<ref>.supabase.co/functions/v1/payment-webhook` as the
   gateway's webhook/callback URL once a real provider is implemented.

**Cloudflare Pages (free)**

- Connect the GitHub repo. Root directory: repository root.
- Build command: `npm ci && npm run build`. Output directory: `web/build`.
- Environment variables: `NODE_VERSION=22`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`,
  and optionally `VITE_TURNSTILE_SITE_KEY` (public Turnstile site key; the CSP then allows
  `https://challenges.cloudflare.com` for its script and iframe).
- No `404.html` is emitted, so Pages serves `index.html` for every path (SPA mode);
  `web/static/_headers` sets security and cache headers, and the build adds a
  Content-Security-Policy to `build/_headers` (`web/scripts/csp.mjs`: inline bootstrap
  script by hash, `connect-src` = `VITE_SUPABASE_URL`). Extend it when a payment gateway
  needs `form-action` / `connect-src`.
- Point the truck's QR code at the Pages URL (or custom domain) and set `SITE_URL` to match.

**Free-tier caveats:** Supabase pauses free projects after a period of inactivity;
`.github/workflows/keepalive.yml` pings the API every 3 days (configure its secret and
variable). Backup options on the free tier are limited, so export orders regularly
(CSV from `/staff/stats` once built) or with `supabase db dump`.

## Testing approach

- `supabase/tests/shim/supabase_shim.sql` recreates just enough of Supabase (roles
  `anon` / `authenticated` / `service_role`, `auth.jwt()`, `auth.uid()`, permissive
  default grants) on plain Postgres. Tests switch roles exactly like PostgREST
  (`SET LOCAL ROLE` + `request.jwt.claims`), so RLS and grants are really exercised.
- Webhook tests run the real handler code (`_shared/handlers/*`) against Postgres
  through the same `RpcClient` interface supabase-js satisfies in production.
- `pricing-parity.test.ts` checks the TS pricing mirror against SQL on 3,000 random carts.
