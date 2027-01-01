-- DuitNow QR replaces FPX online: HitPay takes RM 2.50 per FPX payment (half of a RM 5
-- drink) and 1.2 % for DuitNow. 'fpx' stays in the type (an enum value cannot be removed);
-- the app no longer offers it. On its own: a new enum value cannot be used in the
-- transaction that adds it.
alter type public.payment_method add value if not exists 'duitnow';
