# HitPay setup (owner guide)

How to switch the coffee truck's online payments from the test "mock" gateway to
**HitPay** (Touch 'n Go eWallet + DuitNow QR). Read top to bottom once.

Everything here was checked against HitPay's official docs on 2026-12-24:

| Topic | Source |
| --- | --- |
| Payment requests, webhook signature, deprecated `webhook` parameter | <https://docs.hitpayapp.com/apis/guide/online-payments> |
| Webhook events, headers, per-webhook salt vs API-key salt | <https://docs.hitpayapp.com/apis/guide/events> |
| Method codes `touch_n_go`, `duitnow` | <https://docs.hitpayapp.com/apis/guide/payment-methods-reference> |
| `allow_repeated_payments`, `expires_after` | <https://docs.hitpayapp.com/apis/payment-request/create-request> |
| DuitNow QR: on for verified Malaysian businesses, **no refunds through HitPay** (read 2027-01-01) | <https://docs.hitpayapp.com/payment-methods/duitnow> |
| Sandbox account, test cards, what sandbox can't simulate | <https://docs.hitpayapp.com/apis/guide/sandbox> |
| Get payment request status (`GET /v1/payment-requests/{request_id}`, statuses, `payments[]`, 404) — read 2026-12-25 | <https://docs.hitpayapp.com/apis/payment-request/get-payment-status> |

**Why not FPX?** HitPay's price page (read 2027-01-01) takes a flat RM 2.50 for each FPX
payment: half of a RM 5 kopi. DuitNow is 1.2 % and Touch 'n Go 1.9 %. Another HitPay page
gives FPX as 1.8 % + RM 0.40, so check the real fees in the dashboard after signing up.

Items marked **UNVERIFIED** were not confirmed by those pages; each is a one-line
change in `supabase/functions/_shared/providers/hitpay.ts`.

## How it works (one minute)

1. A customer taps **Pay** → our `create-order` function prices the order and asks
   HitPay for a *payment request* (amount in ringgit, `MYR`, Touch 'n Go or DuitNow).
2. The phone goes to HitPay's checkout page and pays.
3. HitPay sends a **signed webhook** to our `payment-webhook` function. Only this marks
   the order paid, and only if the amount equals the order total and the currency is MYR.
4. HitPay sends the phone back to `/r/<return ref>` (an opaque per-order reference, not
   the order's status token); the phone that ordered opens its order page from there.
5. If the webhook is late or lost, the order page asks our `check-payment` function
   after ~20 s; it asks HitPay for the payment request's status and, if it is
   `completed` with the right amount in MYR, marks the order paid exactly like the
   webhook would (the late webhook is then ignored as "already paid").
6. If the customer has closed the page, the owner's iPad does the same through
   `reconcile-payments`, every 2 minutes while the order board is open.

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
> wrong salt every webhook is rejected (`invalid_signature`), and because the fallback
> checks still work, it can look fine while you test. See "How to spot a wrong salt".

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
4. `supabase functions deploy create-order payment-webhook check-payment reconcile-payments`
   (secrets are read when they start). The two checking functions use the same
   `HITPAY_API_KEY`.
   Do not deploy `mock-gateway` to the real project.

If a setting is wrong, the functions answer `misconfigured` and the log says which name
is missing — never its value.

## 4. Sandbox test checklist

HitPay's pages disagree on whether the sandbox can simulate Touch 'n Go and DuitNow, so the
sandbox test pays by card
(`HITPAY_SANDBOX_METHODS=card`). The code path is identical; only the method code changes.

- [ ] Place an order on the site, tap Pay → you land on a `securecheckout.sandbox.hit-pay.com` page showing the right amount in **MYR**.
- [ ] Pay with test card `4242 4242 4242 4242`, any future expiry, any CVC.
- [ ] You are sent back to `/r/…` and then the order page; within ~5 s it shows **Received** with an order number (A001…).
- [ ] **Closed-page test (the one that proves the webhook):** close the staff board on the iPad. Order, pay, and close the browser tab at once, before the order page loads. Wait a minute. The webhook endpoint's page must show a successful delivery. Then open the staff board: the order must be there.
- [ ] Webhook-miss test: temporarily disable the webhook endpoint in the HitPay dashboard, pay again, stay on the order page: after ~20–35 s it still turns **Received** (via `check-payment`). Re-enable the endpoint.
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
   business verification, enable **Touch 'n Go** and **DuitNow** only (not
   FPX, see the fees above).
2. Production dashboard: new API key, new webhook endpoint (same URL, event
   `payment_request.completed`), copy **its** salt.
3. Supabase secrets: `HITPAY_ENV` = `live`, new `HITPAY_API_KEY`, new
   `HITPAY_WEBHOOK_SALT`; **delete** `HITPAY_SANDBOX_METHODS` (it is refused in live);
   `APP_ENV` = `production`. Deploy the four functions again.
4. Do one real **RM 1–2** order with Touch 'n Go and one with DuitNow, **each with the
   closed-page test** of section 4: staff board closed, tab closed right after paying,
   webhook delivery successful in HitPay, order then on the board. Staying on the order
   page proves nothing, because `check-payment` marks it paid even when the webhook is
   broken. Then refund them (below). For DuitNow use one phone only: save the QR, then open
   it from the photos in the bank app, as a customer would.

`APP_ENV=production` with `HITPAY_ENV=sandbox` is refused on purpose, so a forgotten
sandbox setting cannot take fake payments on the real site.

## How to spot a wrong salt (or a dead webhook)

| Sign | Where |
| --- | --- |
| Deliveries failing with **401** | HitPay > Developers > Webhook Endpoints > the endpoint |
| "A payment message was refused" | the staff app's **Payments** screen |
| `payment-webhook refused: invalid_signature` | Supabase > Edge Functions > payment-webhook > Logs |
| Orders reach the board only after 20 s to 2 min, never at once | the staff board |

Fix: open the webhook endpoint in HitPay, copy its salt again,
`supabase secrets set HITPAY_WEBHOOK_SALT=<salt>`, then
`supabase functions deploy payment-webhook`, and repeat the closed-page test. Payments
made meanwhile: staff app > Payments > "Not paid yet" > **Check payment**.

The uptime workflow cannot detect this: an unsigned request is rejected either way.

## 6. Refunds

**Touch 'n Go:** the money is sent back **in the HitPay dashboard**; the app cannot do it.
**DuitNow: HitPay cannot refund it.** Give cash, or send the money by DuitNow from her own
bank app. HitPay keeps its fee either way.

One wrong or missing item: on the order, **… > Refund one item**. The rest of the order
stays. The whole order: cancel it in the staff app (the customer's page then says a refund will follow, and the Payments
screen lists it under "Money to give back"), refund the payment in HitPay, then tap
**Refunded** in the app. Cash taken from the box for a DuitNow refund leaves the box short by
that amount: the Sales screen does not know which way she gave it back.

## Known limits

- **UNVERIFIED:** `expires_after` (we send the remaining minutes of the 15-minute order
  window) is documented, but not confirmed to apply to single-payment requests. A late
  payment is still accepted (it is real money).
- **UNVERIFIED:** HitPay's webhook body has no event id; we use the payment id inside it.
- **UNVERIFIED:** HitPay's retry policy for failed webhook deliveries.
- **UNVERIFIED:** whether the status endpoint needs `X-Requested-With` (we send it, as on
  create) and whether it has a rate limit (we call it at most once per 15 s and 20 times
  per order).
- The return link to HitPay carries only the order's return reference (security review
  RT-04, resolved): it shows status, order number and total for 24 h, never the name or
  items.
