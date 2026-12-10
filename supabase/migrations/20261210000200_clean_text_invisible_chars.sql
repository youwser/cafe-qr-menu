-- =============================================================================
-- Security review SEC-04 (docs/security-review.md): customer text (pickup name, order
-- note, line notes) could carry invisible / direction-override characters. On the owner
-- board a RIGHT-TO-LEFT OVERRIDE reverses the rest of the line, and a name made only of
-- zero-width characters shows as blank.
--
-- private.clean_text now also:
--   * removes U+200B (zero-width space), U+200E/U+200F (LRM/RLM),
--     U+202A-U+202E (bidi embeddings/overrides), U+2060-U+2064 (word joiner, invisible
--     operators), U+2066-U+2069 (bidi isolates) and U+FEFF (BOM);
--   * turns U+2028/U+2029 (line/paragraph separators) into a space.
-- ZWJ/ZWNJ (U+200C/U+200D) are kept: emoji sequences and Indic scripts (Tamil) need them.
-- Mirror: cleanText() in supabase/functions/_shared/validation.ts (parity-tested in
-- supabase/tests/security.test.ts). Same signature, so callers and grants are unchanged.
-- Existing rows are not rewritten.
-- =============================================================================

create or replace function private.clean_text(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(
    btrim(
      regexp_replace(
        regexp_replace(
          regexp_replace(p_text, '[\u0001-\u001f\u007f-\u009f\u2028\u2029]', ' ', 'g'),
          '[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]', '', 'g'
        ),
        ' {2,}', ' ', 'g'
      ),
      ' '
    ),
    ''
  );
$$;
