-- =============================================================================
-- Outside review, security L1: a pickup name could consist only of characters that look
-- blank (Hangul fillers, blank braille, soft hyphen, no-break spaces, joiners, tags), so
-- the owner had no name to call.
--
-- private.clean_text now also removes U+00AD, U+115F, U+1160, U+2800, U+3164 and U+FFA0,
-- and returns NULL when nothing visible is left. No-break spaces and joiners INSIDE a text
-- are kept, as before. Mirror: cleanText() in supabase/functions/_shared/validation.ts.
-- NOT applied to the live project by this branch.
-- =============================================================================
create or replace function private.clean_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when t.v ~ '^[\u0020\u00a0\u1680\u2000-\u200a\u200c\u200d\u202f\u205f\u3000\ufe00-\ufe0f\U000e0000-\U000e01ef]*$'
      then null
    else t.v
  end
  from (
    select btrim(
      regexp_replace(
        regexp_replace(
          regexp_replace(p_text, '[\u0001-\u001f\u007f-\u009f\u2028\u2029]', ' ', 'g'),
          '[\u00ad\u115f\u1160\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\u2800\u3164\ufeff\uffa0]', '', 'g'
        ),
        ' {2,}', ' ', 'g'
      ),
      ' '
    ) as v
  ) t;
$$;
