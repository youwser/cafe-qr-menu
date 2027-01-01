# Accounts and handover

The **shop owner** should own every account, with her own email and two-step sign-in.
The developer is invited as a helper. Keep passwords in a password manager, never in
this repository or in chat.

## Accounts

| Account | Holds | Lose it and | Status |
| --- | --- | --- | --- |
| Email used to sign up | password resets for all the rest | you lose the others | ☐ |
| Supabase (free) | database, functions, secrets, owner sign-in | no shop, no data | ☐ |
| Cloudflare (free) | website and robot check (Turnstile) | no website | ☐ |
| HitPay | online money, refunds, payouts, bank details | no online payment | ☐ |
| GitHub | the code, uptime check, backups, keep-alive | no updates or alerts | ☐ |
| Domain (only if bought) | the web address in the printed QR | QR codes stop working | ☐ |

Also keep, outside GitHub: the **backup passphrase** (without it backups cannot be
opened) and the Supabase database password.

Not set up in these accounts yet: fill in the last column when done. Invite the developer
as a member/collaborator where the free plan allows it, rather than sharing a password.

## For the next developer

1. Get access to the four services above.
2. Read `CLAUDE.md` (rules that must not be broken), then `README.md`.
3. `npm install`, start a local PostgreSQL, `npm test`. No Supabase account needed.
   `npm run dev:demo` shows the whole app with made-up data.
4. Production settings live in: Supabase secrets (functions), Cloudflare Pages variables
   (web), GitHub Actions secrets and variables (monitoring and backup).
5. Before changing anything live, read "Updates after launch" in `README.md`.
6. Move failure emails to yourself: edit a `cron` line in each scheduled workflow, or
   disable and re-enable the workflow.

## Routine

| How often | Do |
| --- | --- |
| Daily (owner) | Open **Payments**; clear anything listed. Compare HitPay's total with **Sales**. |
| Monthly | Actions tab: keep-alive, uptime and backup all ran recently. |
| Every 3 months | Trial restore of a backup into a spare project. |
| After staff or developer leaves | Change the owner password; remove their access; rotate the HitPay key and webhook salt. |

## Reset the owner's password

Normally: **Forgot password?** on the sign-in screen. The built-in Supabase mail sender
only delivers to members of the Supabase organisation, so the owner's sign-in email must
be the email of her Supabase account (or set up custom SMTP).

If no email comes: Supabase > Authentication > Users: delete the owner user, add it again
with a new password, then run the SQL in `README.md` ("Create the owner account"). Orders and menu
are not affected. Sign in again on the iPad.
