/**
 * The policy pages' markdown (src/lib/legal/content) turned into plain data, which
 * LegalPage.svelte renders as text nodes: no HTML is ever built from a string. Only the
 * markdown those files use is understood: # / ## headings, "- " and "1. " lists,
 * **bold**, paragraphs and HTML comments (dropped). {{NAMES}} are filled from `values`.
 * {{#NAME}}…{{/NAME}} stays only when NAME is set, {{^NAME}}…{{/NAME}} only when it is
 * empty (on one line), so a missing detail never leaves a broken sentence behind.
 */
export interface Seg {
  text: string;
  bold?: boolean;
}

interface Heading {
  type: 'h1' | 'h2';
  segs: Seg[];
}
interface Para {
  type: 'p';
  /** one Seg[] per source line */
  lines: Seg[][];
}
interface List {
  type: 'ul' | 'ol';
  items: Seg[][];
}
export type Block = Heading | Para | List;

export const PLACEHOLDERS = [
  'BUSINESS_NAME',
  'SSM_NO',
  'ADDRESS',
  'CONTACT_PHONE',
  'CONTACT_EMAIL',
  'PRIVACY_CONTACT',
  'GATEWAY_NAME',
  'EFFECTIVE_DATE',
  'REFUND_RULES'
] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

export type Values = Partial<Record<Placeholder, string | null>>;

export interface Options {
  values: Values;
  /** Shown for an empty placeholder. */
  missing: string;
  /** false: the [OWNER TO CONFIRM] marks are removed. */
  draft: boolean;
}

export function parsePolicy(md: string, { values, missing, draft }: Options): Block[] {
  let src = md.replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n/g, '\n');
  // no effective date set: the line is left out altogether
  if (!values.EFFECTIVE_DATE?.trim()) src = src.replace(/^.*\{\{EFFECTIVE_DATE\}\}.*\n?/gm, '');
  if (!draft) src = src.replace(/ *\[OWNER TO CONFIRM\]/g, '');

  src = src
    .split('\n')
    .flatMap((line) => {
      const out = line.replace(
        /\{\{([#^])([A-Z_]+)\}\}(.*?)\{\{\/\2\}\}/g,
        (_, mode: string, name: string, part: string) =>
          !!values[name as Placeholder]?.trim() === (mode === '#') ? part : ''
      );
      // a line that held only a dropped part goes too (it would split the paragraph)
      return out !== line && !out.trim() ? [] : [out];
    })
    .join('\n');

  const fill = (s: string) =>
    s.replace(
      /\{\{([A-Z_]+)\}\}/g,
      (_, name: string) => values[name as Placeholder]?.trim() || missing
    );
  // bold is split BEFORE filling, so a filled value can never change the formatting
  const segs = (line: string): Seg[] =>
    line
      .split('**')
      .map((part, i) => ({ text: fill(part), ...(i % 2 ? { bold: true } : {}) }))
      .filter((s) => s.text);

  const blocks: Block[] = [];
  let para: Para | null = null;
  let list: List | null = null;
  for (const raw of src.split('\n')) {
    const line = raw.trim();
    const head = /^(##?) (.*)$/.exec(line);
    const item = /^(-|\d+\.) (.*)$/.exec(line);
    if (!line || head || item) para = null;
    if (!line || head || !item) list = null;
    if (head) {
      blocks.push({ type: head[1] === '#' ? 'h1' : 'h2', segs: segs(head[2]!) });
    } else if (item) {
      const type = item[1] === '-' ? 'ul' : 'ol';
      if (list === null || list.type !== type) {
        list = { type, items: [] };
        blocks.push(list);
      }
      list.items.push(segs(item[2]!));
    } else if (line) {
      if (para === null) {
        para = { type: 'p', lines: [] };
        blocks.push(para);
      }
      para.lines.push(segs(line));
    }
  }
  return blocks;
}
