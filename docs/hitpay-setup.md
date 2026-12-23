# HitPay setup (owner guide)

How to switch the coffee truck's online payments from the test "mock" gateway to
**HitPay** (Touch 'n Go eWallet + FPX online banking). Read top to bottom once.

Everything here was checked against HitPay's official docs on 2026-12-24:

| Topic | Source |
| --- | --- |
| Payment requests, webhook signature, deprecated `webhook` parameter | <https://docs.hitpayapp.com/apis/guide/online-payments> |
| Webhook events, headers, per-webhook salt vs API-key salt | <https://docs.hitpayapp.com/apis/guide/events> |
| Method codes `touch_n_go`, `fpx` | <https://docs.hitpayapp.com/apis/guide/payment-methods-reference> |
| `allow_repeated_payments`, `expires_after` | <https://docs.hitpayapp.com/apis/payment-request/create-request> |
| Sandbox account, test cards, what sandbox can't simulate | <https://docs.hitpayapp.com/apis/guide/sandbox> |

Items marked **UNVERIFIED** were not confirmed by those pages; each is a one-line
change in `supabase/functions/_shared/providers/hitpay.ts`.

## How it works (one minute)

1. A customer taps **Pay** → our `create-order` function prices the order and asks
   HitPay for a *payment request* (amount in ringgit, `MYR`, Touch 'n Go or FPX).
2. The phone goes to HitPay's checkout page and pays.
3. HitPay sends a **signed webhook** to our `payment-webhook` function. Only this marks
   the order paid, and only if the amount equals the order total and the currency is MYR.
4. HitPay sends the phone back to the order status page.

The customer's name, email or phone are never sent to HitPay. HitPay's webhook may
include payer details; we throw them away and keep only ids, status, amount and currency.

## The settings (Supabase Edge Function secrets — names only)

| Name | What | Where to find it |
| --- | --- | --- |
| `PAYMENT_PROVIDER` | `hitpay` | — |
| `HITPAY_API_KEY` | Business API key | HitPay dashboard → **Settings → API Keys** |
| `HITPAY_WEBHOOK_SALT` | Salt of **your webhook endpoint** | **Developers → Webhook Endpoints** → open the endpoint |
| `HITPAY_ENV` | `sandbox` or `live` (required) | — |
| `HITPAY_SANDBOX_METHODS` | Optional, sandbox only, e.g. `card` | — |
| `HITPAY_ALLOW_SANDBOX_IN_PRODUCTION` | Leave unset. `true` only for a deliberate sandbox test on the production project | — |
| `APP_ENV` | `production` on the real project | — |

> ⚠️ **Two different "salts".** HitPay shows a salt next to the API key — that is
> **not** the one. Use the salt shown on the **webhook endpoint's own page**. With the
> wrong salt every payment is rejected (`invalid_signature`) and orders stay unpaid.

Never put these values in git, in `web/`, in chat messages or screenshots.

## 1. Create a HitPay sandbox account

1. Register at <https://dashboard.sandbox.hit-pay.com/register> (test details are fine;
   no verification). HitPay's guide says to choose **Singapore** as the business country.
2. Log in at <https://dashboard.sandbox.hit-pay.com/login>.
3. **Settings → Payment Methods**: enable **Cards**.
4. **Settings → API Keys**: generate a key → this is `HITPAY_API_KEY` (sandbox only).

Sandbox and live are **separate accounts**; sandbox keys never work on live and vice versa.

## 2. Register the webhook

1. Sandbox dashboard → **Developers → Webhook Endpoints → New Webhook**.
2. Name: `coffee truck`. URL:
   `https://<your-project-ref>.supabase.co/functions/v1/payment-webhook`
   (HTTPS, public — HitPay rejects private addresses).
3. Events: tick **`payment_request.completed`** (optionally `payment_request.failed`;
   it is recorded but never marks anything paid). Nothing else is needed.
4. Save, open the endpoint, copy its **salt** → `HITPAY_WEBHOOK_SALT`.

We do **not** pass a webhook URL in the API call (HitPay deprecated that); the dashboard
registration is the only way HitPay knows where to send payments.

## 3. Set the Supabase secrets (dashboard)

1. Supabase dashboard → your project → **Edge Functions → Secrets** (Manage secrets).
2. Add (names exactly as written): `PAYMENT_PROVIDER` = `hitpay`, `HITPAY_ENV` =
   `sandbox`, `HITPAY_API_KEY`, `HITPAY_WEBHOOK_SALT`, `HITPAY_SANDBOX_METHODS` = `card`.
3. Make sure `ALLOW_MOCK_PAYMENTS` is **not** set to `true`.
4. Redeploy `create-order` and `payment-webhook` (secrets are read when they start).
   Do not deploy `mock-gateway` to the real project.

If a setting is wrong, the functions answer `misconfigured` and the log says which name
is missing — never its value.

## 4. Sandbox test checklist

HitPay's sandbox **cannot simulate Touch 'n Go or FPX**, so the sandbox test pays by card
(`HITPAY_SANDBOX_METHODS=card`). The code path is identical; only the method code changes.

- [ ] Place an order on the site, tap Pay → you land on a `securecheckout.sandbox.hit-pay.com` page showing the right amount in **MYR**.
- [ ] Pay with test card `4242 4242 4242 4242`, any future expiry, any CVC.
- [ ] You are sent back to the order page; within ~5 s it shows **Received** with an order number (A001…).
- [ ] The order appears on the staff board.
- [ ] Sandbox dashboard → **Developers → Request Logs** shows the payment request; the webhook endpoint shows a successful delivery.
- [ ] Declined card `4000 0000 0000 0002`: the order stays unpaid and expires after 15 min.
- [ ] Unsigned test: `curl -X POST https://<ref>.supabase.co/functions/v1/payment-webhook -d '{}'` → `401 invalid_signature`.
- [ ] Supabase logs: no `amount_mismatch` / `currency_mismatch` warnings.

**UNVERIFIED:** whether a Singapore sandbox business can take a card payment in **MYR**.
If the checkout refuses MYR, the sandbox can only test the webhook path; do the first
real test as the small live transaction below.

## 5. Go live

1. Create the **production** HitPay account (separate from sandbox), complete HitPay's
   business verification, enable **Touch 'n Go** and **FPX** only.
2. Production dashboard: new API key, new webhook endpoint (same URL, event
   `payment_request.completed`), copy **its** salt.
3. Supabase secrets: `HITPAY_ENV` = `live`, new `HITPAY_API_KEY`, new
   `HITPAY_WEBHOOK_SALT`; **delete** `HITPAY_SANDBOX_METHODS` (it is refused in live);
   `APP_ENV` = `production`. Redeploy both functions.
4. Do one real **RM 1–2** order with Touch 'n Go and one with FPX, check each turns
   **Received**, then refund them (below).

`APP_ENV=production` with `HITPAY_ENV=sandbox` is refused on purpose, so a forgotten
sandbox setting cannot take fake payments on the real site.

## 6. Refunds

Refunds are done **in the HitPay dashboard**, not in the app (the app has no refund
button). Cancel the order in the staff app (the customer's page then says a refund
will follow), then in HitPay open the payment and refund it. Touch 'n Go and FPX both support refunds per HitPay's
payment-methods table.

## Known limits

- **UNVERIFIED:** `expires_after` (we send the remaining minutes of the 15-minute order
  window) is documented, but not confirmed to apply to single-payment requests. A late
  payment is still accepted (it is real money).
- **UNVERIFIED:** HitPay's webhook body has no event id; we use the payment id inside it.
- **UNVERIFIED:** HitPay's retry policy for failed webhook deliveries.
- The return link to HitPay still contains the order's status token (security review
  RT-04, low risk: name and items only).
