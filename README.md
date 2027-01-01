# Kopi Kinari (placeholder) — QR ordering

QR ordering for a takeaway-only coffee truck in Malaysia. Customers scan a QR code,
order on their phone, pay online (Touch 'n Go eWallet or DuitNow QR via a payment gateway),
and watch their order status live. The owner runs the order board on an iPad.

> **Status: built, not yet launched.** The customer app, the owner's iPad app, the
> database, the Edge Functions and the tests are in place. Nothing is deployed. The
> **mock** payment provider and **HitPay** (`docs/hitpay-setup.md`) are implemented
> (HitPay has not been run against a real account yet); CHIP is a stub.

| For | Read |
| --- | --- |
| The owner, when something goes wrong | [`docs/when-things-break.md`](./docs/when-things-break.md) |
| Accounts, and handing over to another developer | [`docs/handover.md`](./docs/handover.md) |
| Payments | [`docs/hitpay-setup.md`](./docs/hitpay-setup.md) |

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
 │ PostgREST: SELECT menu/settings (RLS), order status RPCs (by token),   │
 │            owner RPCs (orders, cash, refunds, payment problems,        │
 │            menu, prices, shop hours, sales figures)                    │
 │ Edge Functions (Deno, service role):                                   │
 │   create-order        validate + price from DB, start the payment      │
 │   payment-webhook     gateway calls it; signature checked              │
 │   check-payment       status page: webhook late? ask the gateway       │
 │   reconcile-payments  owner's iPad: ask the gateway about unpaid orders│
 │   mock-gateway        DEV ONLY, signs fake webhooks                    │
 │ Postgres: RLS on every table, pg_cron expiry and clean-up jobs         │
 └────────────────────────────────────────────────────────────────────────┘
 GitHub Actions: tests, uptime check, encrypted backup, keep-alive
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
6. If the webhook is lost **and** the customer has closed the page, the owner's iPad is
   the safety net: while the order board is open it calls `reconcile-payments` every
   2 minutes, which asks the gateway about unpaid online orders of the last 24 hours.
   With the board closed, nothing checks until it is opened again.

**Order status lifecycle**

```
awaiting_payment ──(verified webhook)──► received ─► preparing ─► ready ─► collected
       │                                     └──────────┴──────────┴──► cancelled (owner; money is refunded by hand, the app lists what is owed)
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
│   ├── ci.yml                    lint, typecheck, tests, build, browser tests
│   ├── keepalive.yml             pings Supabase every 3 days (free-tier pause)
│   ├── uptime.yml                hourly check of site, menu and payment functions
│   └── backup.yml                nightly encrypted database backup
├── .github/scripts/              what those workflows run, plus restore.sh
├── docs/
├── supabase/
│   ├── config.toml               Supabase CLI config (signups off, verify_jwt per fn)
│   ├── migrations/               schema, private fns, RPCs, RLS/grants, realtime/cron
│   ├── seed.sql                  placeholder menu; only fills EMPTY tables
│   ├── functions/
│   │   ├── .env.example          Edge Function secrets template
│   │   ├── _shared/              runtime-agnostic TS (also imported by web/)
│   │   │   ├── pricing.ts        TS mirror of SQL pricing (parity-tested)
│   │   │   ├── validation.ts     limits, cleanText, OrderError codes
│   │   │   ├── money.ts          formatSen (integer sen only)
│   │   │   ├── store.ts          RPC-only data access (RpcClient interface)
│   │   │   ├── config.ts         env loading/validation
│   │   │   ├── providers/        PaymentProvider + MockProvider, HitPayProvider, Chip stub
│   │   │   └── handlers/         one per function below
│   │   ├── create-order/index.ts      Deno entrypoints (thin)
│   │   ├── payment-webhook/index.ts
│   │   ├── check-payment/index.ts
│   │   ├── reconcile-payments/index.ts
│   │   └── mock-gateway/index.ts
│   └── tests/                    DB + handler tests against real Postgres
│       ├── shim/supabase_shim.sql   fake auth schema/roles (TEST ONLY)
│       └── *.test.ts
└── web/                          SvelteKit 3 + adapter-static (SPA)
    ├── vite.config.ts            SvelteKit config lives here in Kit 3
    ├── playwright.config.ts      projects: phone (iPhone 13), ipad
    ├── static/_headers           Cloudflare Pages security/cache headers
    ├── scripts/                  build checks (CSP, no demo code, release check)
    ├── tests/contract/           web requests vs database, ops scripts, release check
    └── src/
        ├── app.css               design tokens from the prototype
        ├── lib/
        │   ├── i18n/             en.ts, ms.ts, zh.ts + t()
        │   ├── customer/         customer app: CustomerApi seam, cart/menu/order stores,
        │   │                     components (sheet, item rows, cart lines, tracker)
        │   ├── demo/             demo-only adapters + shared demo db (--mode demo only)
        │   ├── api/public.ts     customer API (plain fetch, anon key)
        │   ├── api/staff.ts      owner API (lazy supabase-js, Realtime)
        │   ├── shared.ts         re-exports supabase/functions/_shared
        │   ├── cart/, util/      cart ops, polling, CSV export
        └── routes/               (customer)/: / , /cart, /order/[token], /pay/mock/[ref]
                                  staff/: /staff, /staff/stats, /staff/menu
```

## Prerequisites

- Node.js **22.17+** (`.nvmrc`), npm 10+
- For DB tests: any PostgreSQL **15+** server you can reach as a superuser
  (local install, or `docker run -d -p 5432:5432 -e POSTGRES_PASSWORD=postgres postgres:16`),
  plus `psql`, `pg_dump` and `gpg` for the backup test
- For browser tests: `npx -w web playwright install webkit chromium` (once)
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

- **Customer** (`/`): the full flow works (menu, options, cart, mock Touch 'n Go / DuitNow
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
| `npm run build` | Static build to `web/build` (release check first, see Deploy) |
| `npm run lint` | ESLint + Prettier check |
| `npm run typecheck` | `tsc` for shared/tests + `svelte-check` for web |
| `npm run check:deno` | `deno check` of the Edge Function entrypoints |
| `npm run test:unit` | Pure TS tests for `supabase/functions/_shared` |
| `npm run test:db` | Creates a fresh `cafe_qr_test` DB, applies shim + migrations + seed, runs RLS / pricing parity / order / webhook tests |
| `npm run test -w web` | Web unit tests (i18n, cart, polling, CSV) |
| `npm run test:contract` | Sends every request the web app makes to a database built from the migrations (columns, filters, RPC and argument names); tests backup/restore, uptime and release-check scripts |
| `npm test` | unit + db + contract + web |
| `npm run test:e2e` | Playwright smoke tests, then e2e on the demo build: staff app (iPad landscape + portrait) and customer app (iPhone 13 + 360×640 Android) |
| `npm run build:demo` | Demo build (in-memory data, labelled DEMO) to `web/build-demo` |
| `npm run test:owner` | Owner iPad flows S1–S12, edge cases E7/E8/E17 and security headers (`web/tests/owner`; demo build + production build with mocked Supabase, ports 4450/4451) |
| `npm run test:flows` | Customer flows and edge cases on phone sizes (`web/tests/flows`) |
| `npm run test:ux` | Speed and smoothness checks; timing-sensitive, so not in CI |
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

Do the parts in this order: database, functions, web. Accounts should belong to the
owner (see `docs/handover.md`). Commands use the
[Supabase CLI](https://supabase.com/docs/guides/local-development).

### 1. Database

1. Create a free Supabase project in the Singapore region.
2. `supabase login`, `supabase link --project-ref <ref>`, then `supabase db push`
   (applies the migrations; pg_cron jobs are scheduled when the extension is there).
3. Run `supabase/seed.sql` in the SQL editor. It only fills **empty** tables, so running it
   again changes nothing. A database that already had the placeholder menu gets its new
   Malay and Chinese descriptions from the migrations instead.
4. Auth: keep sign-ups disabled; create the owner account (see above). Use the email of
   the owner's own Supabase account: the built-in mail sender only delivers to members of
   the organisation ([docs](https://supabase.com/docs/guides/auth/auth-smtp)), and
   "Forgot password?" needs it.
5. Authentication > URL Configuration: set **Site URL** to the web address and add
   `<web address>/staff/login?reset=1` to **Redirect URLs** (the password reset link).
6. Authentication > Providers > Email: turn on **Require current password when updating**
   (the wording may differ). The app only changes the password from the emailed link; this
   makes Supabase refuse any other way, for example from an unlocked iPad. Test
   "Forgot password?" once afterwards.

### 2. Edge Functions and payments

1. Put the production secrets in a file **outside the repository** and run
   `supabase secrets set --env-file <that file>`:
   `APP_ENV=production`, `SITE_URL` and `ALLOWED_ORIGINS` (the web address from step 3),
   `RATE_LIMIT_SALT` (`openssl rand -hex 16`), `PAYMENT_PROVIDER=hitpay`, `HITPAY_ENV`,
   `HITPAY_API_KEY`, `HITPAY_WEBHOOK_SALT`, `RECONCILE_KEY` (`openssl rand -hex 32`, also a
   GitHub secret, step 5). `create-order` answers "misconfigured" until `TURNSTILE_SECRET`
   is set too (step 4). All are explained in
   `supabase/functions/.env.example`. **Never set `ALLOW_MOCK_PAYMENTS=true` here.**
2. `supabase functions deploy create-order payment-webhook check-payment reconcile-payments`
   (not `mock-gateway`; it is inert anyway without the flag).
3. In HitPay, register the webhook
   `https://<ref>.supabase.co/functions/v1/payment-webhook` and copy **that endpoint's**
   salt. Follow `docs/hitpay-setup.md`. Without this step customers can pay and never
   reach the board once they close the page.

### 3. Web app (Cloudflare Pages)

- Connect the GitHub repo. Root directory: repository root.
- Build command: `npm ci && npm run build`. Output directory: `web/build`.
- Environment variables: `NODE_VERSION=22`, `VITE_SUPABASE_URL`,
  `VITE_SUPABASE_ANON_KEY` (the public one, never the service-role key) and
  `VITE_TURNSTILE_SITE_KEY`.
- No `404.html` is emitted, so Pages serves `index.html` for every path (SPA mode);
  `web/static/_headers` sets security and cache headers, and the build adds a
  Content-Security-Policy to `build/_headers` (`web/scripts/csp.mjs`). Extend it when a
  payment gateway needs `form-action` / `connect-src`.
- Point the truck's QR code at the Pages URL (or custom domain) and set `SITE_URL`
  (a Supabase secret) to match, then deploy the functions again.

### 4. Turn on the robot check (Turnstile) before launch

**Required.** The shop accepts at most 100 unpaid online orders at once, and each network
address at most 6, so about 17 addresses working together can still fill it and block
everyone for 15 minutes. The robot check is the real defence.

1. Cloudflare dashboard > Turnstile: add a widget for the site's domain.
2. Set `VITE_TURNSTILE_SITE_KEY` in Pages and redeploy the web app **first**.
3. Then `supabase secrets set TURNSTILE_SECRET=<secret key>` and
   `supabase functions deploy create-order`.
4. Check it is on (this item does not exist, so nothing is ordered either way):

   ```bash
   curl -X POST https://<ref>.supabase.co/functions/v1/create-order \
     -d '{"lines":[{"item_id":"nope","qty":1}],"pickup_name":"test","method":"tng"}'
   ```

   The answer must be `captcha_failed`. Then place one normal order on the site.

### 5. Alerts and backups (GitHub)

Repository > Settings > Secrets and variables > Actions:

| Name | Kind | Value |
| --- | --- | --- |
| `SITE_URL` | variable | the site address |
| `SUPABASE_URL` | variable | `https://<ref>.supabase.co` |
| `SUPABASE_ANON_KEY` | secret | the public anon key |
| `RECONCILE_KEY` | secret | `openssl rand -hex 32`; the **same value** as the Supabase secret `RECONCILE_KEY` |
| `BACKUP_DB_URL` | secret | Supabase > Connect > **Session pooler** connection string (with the database password) |
| `BACKUP_PASSPHRASE` | secret | `openssl rand -base64 32`; **also keep it in a password manager** |
| `PROJECT_LIVE` | variable | `true`, from launch day |

**The repository must be private** (Settings > General > Danger Zone). Anyone signed in to
GitHub can download files saved by a public repository's workflows, so the backup refuses to
run while it is public.

Then run **Uptime check** and **Database backup** once by hand (Actions tab > the
workflow > Run workflow) and do one trial restore (below). Who gets the failure emails:
whoever last changed the schedule line (or last re-enabled the workflow), with GitHub
Actions email notifications on. Not the truck owner.

What this does **not** do:

- The uptime check runs hourly from 06:17 to 20:17 Malaysia time, and GitHub may start
  scheduled runs late: an outage can go unnoticed for over an hour. Change the hours
  in `.github/workflows/uptime.yml` to the trading hours.
- It asks HitPay about unpaid orders of the last 24 hours and emails if it had to rescue
  one. A wrong webhook salt still looks healthy until someone pays.
- Private repository: 2,000 free minutes a month, rounded up per job. Uptime uses about
  465, backups about 60, keep-alive about 11; the rest is for CI (see `ci.yml`). If the
  minutes run out, **all workflows stop until next month**, including these three.
- GitHub switches scheduled workflows off after 60 days without repository activity
  ([documented for public repositories](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)).
  Re-enable them in the Actions tab. Check once a month that all three have recent runs.
- Before `PROJECT_LIVE=true`, uptime and backup are skipped and cost nothing.

### 6. Test with real money, page closed

The status page can rescue an order when the webhook is broken, so a test where you
stay on the page proves nothing.

1. Close the staff board on the iPad (it also checks payments).
2. Order something cheap with Touch 'n Go. After paying, **close the browser tab at
   once**, before the order page loads.
3. Wait one minute. In HitPay > Developers > Webhook Endpoints, the delivery must show
   success.
4. Only then open the staff board: the order must be in **New**.
5. Repeat with DuitNow, then refund both (DuitNow: by hand, HitPay cannot).

### 7. Launch

1. Fill in the seller details and set `POLICIES_DRAFT = false` in
   `web/src/lib/customer/business.ts` after someone qualified has read the policies.
2. Replace the placeholder name (`BRAND_FALLBACK` in `web/src/lib/config.ts`).
3. In the app (Menu screen): shop name, phone, location, opening hours, prices, and
   **check every allergen line**, including the extras. In the SQL editor:
   `settings.payment_gateway` (e.g. `HitPay`, shown before the redirect) and
   `settings.halal_cert_no` (only with a real certificate).
4. In Cloudflare Pages, **Production** environment only, add `RELEASE_CHECK=production`
   and redeploy. The build now fails while anything above is missing (it also asks your
   database, so an unapplied migration fails here instead of breaking the menu).
   Branch previews and demo builds are not affected. To try it locally:
   `RELEASE_CHECK=production node web/scripts/release-check.mjs`.
5. Set the GitHub variable `PROJECT_LIVE=true`.

## Updates after launch

Cloudflare deploys as soon as `main` changes, so the database and functions go **first**:

1. Outside trading hours. Run the **Database backup** workflow by hand.
2. `supabase db push --dry-run`, read it, then `supabase db push`.
3. `supabase functions deploy create-order payment-webhook check-payment reconcile-payments`
4. Merge to `main` (web deploys). Reload the iPad page and place one test order.

Never edit an applied migration; add a new one. Make changes that the web app already
online can live with (add first, remove in a later release).

## Restore a backup

Download the `shop-backup` artifact from a **Database backup** run (kept 7 days), unzip
it, and use `psql` version 17 or newer. **This replaces all data in the target.**

```bash
TARGET_DB_URL='<session pooler string of the target>' \
BACKUP_PASSPHRASE='<passphrase>' CONFIRM=replace-all-data \
  .github/scripts/restore.sh shop-YYYYMMDD-HHMM.sql.gz.gpg
```

Menu photos are files in Supabase Storage (`menu-photos`), not in the backup: keep the
originals on the iPad. After a restore into a new project, add them again.

It runs as one transaction and compares row counts with the backup; any error changes
nothing. Into a **new** project: first `supabase link` and `supabase db push` there, then
restore, create the owner account again, and redo steps 2 to 5 of Deploy. Delete the
downloaded file afterwards: it holds customers' pickup names. (The app removes names
after 90 days; a backup can hold one for up to 7 days longer.) The restore is tested on
plain PostgreSQL (`npm run test:contract`), not yet against a hosted Supabase project:
do one trial restore into a second free project before launch.

## Testing approach

- `supabase/tests/shim/supabase_shim.sql` recreates just enough of Supabase (roles
  `anon` / `authenticated` / `service_role`, `auth.jwt()`, `auth.uid()`, permissive
  default grants) on plain Postgres. Tests switch roles exactly like PostgREST
  (`SET LOCAL ROLE` + `request.jwt.claims`), so RLS and grants are really exercised.
- Webhook tests run the real handler code (`_shared/handlers/*`) against Postgres
  through the same `RpcClient` interface supabase-js satisfies in production.
- `pricing-parity.test.ts` checks the TS pricing mirror against SQL on 3,000 random carts.
- `web/tests/contract` records the requests `api/public.ts` and `api/staff.ts` really
  send (arguments are generated from their TypeScript types, so new calls are covered
  automatically) and checks them against the migrated database.
- CI runs the smoke, demo, owner and accessibility browser tests on pull requests, and
  the customer flows too on `main`.
