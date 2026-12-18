// globalTeardown of the UX study: journeys/*.json → study.json + study.md
// (with a before/after table when STUDY_BASELINE points at an earlier study.json).
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OUT, type JourneyResult } from './study.ts';

const PERSONA_ORDER = ['first-timer', 'hurry', 'group', 'mistake', 'returning', 'regular'];
const SCREENS = ['menu', 'menu+sheet', 'cart', 'cart+sheet', 'gateway', 'status'];

interface Summary {
  persona: string;
  journeys: number;
  failed: number;
  taps: number;
  time_s: number;
  scroll_px: number;
  dead_taps: number;
  back_navs: number;
  first_tap_s: Record<string, number>;
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const r1 = (x: number) => Math.round(x * 10) / 10;

export function summarise(rows: JourneyResult[]): Summary[] {
  return PERSONA_ORDER.filter((p) => rows.some((r) => r.persona === p)).map((persona) => {
    const all = rows.filter((r) => r.persona === persona);
    const ok = all.filter((r) => r.ok);
    const first: Record<string, number> = {};
    for (const sc of SCREENS) {
      const xs = ok.map((r) => r.first_tap_ms[sc]).filter((x): x is number => x !== undefined);
      if (xs.length) first[sc] = r1(mean(xs) * 0.001);
    }
    return {
      persona,
      journeys: all.length,
      failed: all.length - ok.length,
      taps: r1(mean(ok.map((r) => r.taps))),
      time_s: r1(mean(ok.map((r) => r.time_ms)) * 0.001),
      scroll_px: Math.round(mean(ok.map((r) => r.scroll_px))),
      dead_taps: r1(mean(ok.map((r) => r.dead_taps))),
      back_navs: r1(mean(ok.map((r) => r.back_navs))),
      first_tap_s: first
    };
  });
}

function table(head: string[], rows: (string | number)[][]): string {
  return [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...rows.map((r) => `| ${r.join(' | ')} |`)
  ].join('\n');
}

function delta(a: number, b: number): string {
  const d = r1(b - a);
  return d === 0 ? '±0' : d > 0 ? `+${d}` : `${d}`;
}

export default function report(): void {
  const dir = join(OUT, 'journeys');
  if (!existsSync(dir)) return;
  const rows = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as JourneyResult);
  const summary = summarise(rows);
  const generatedAt = new Date().toISOString();
  writeFileSync(
    join(OUT, 'study.json'),
    JSON.stringify(
      {
        generatedAt,
        conditions:
          'demo build; Chromium device emulation; slow 4G (562.5 ms RTT, 1.44 Mbit/s down) + 4× CPU; ' +
          'iPhone SE 375×667, iPhone 13 390×844, Android 360×800; text 100 % and 200 % (page zoom)',
        model: 'reaction 350 ms before each tap; thumb scroll 220 px / 90 ms; typing 5 chars/s',
        summary,
        journeys: rows
      },
      null,
      2
    )
  );

  const md: string[] = [
    '# UX study',
    '',
    `Generated ${generatedAt}. Demo build, slow 4G + 4× CPU, 3 phones × text 100 %/200 %.`,
    'Means over the 6 device/text combinations of each persona (successful journeys).',
    '',
    '## Per persona',
    '',
    table(
      ['persona', 'ok', 'taps', 'time (s)', 'scrolled (px)', 'dead taps', 'back navs'],
      summary.map((s) => [
        s.persona,
        `${s.journeys - s.failed}/${s.journeys}`,
        s.taps,
        s.time_s,
        s.scroll_px,
        s.dead_taps,
        s.back_navs
      ])
    ),
    '',
    '## Time to first meaningful tap per screen (s)',
    '',
    table(
      ['persona', ...SCREENS],
      summary.map((s) => [s.persona, ...SCREENS.map((sc) => s.first_tap_s[sc] ?? '–')])
    ),
    '',
    '## Every journey',
    '',
    table(
      ['journey', 'ok', 'taps', 'time (s)', 'scrolled (px)', 'dead', 'back'],
      rows.map((r) => [
        r.id,
        r.ok ? 'ok' : `FAIL: ${r.error}`,
        r.taps,
        r1(r.time_ms * 0.001),
        r.scroll_px,
        r.dead_taps,
        r.back_navs
      ])
    ),
    ''
  ];

  const deadLog = rows.flatMap((r) =>
    r.log.filter((t) => t.dead).map((t) => `- ${r.id}: "${t.label}" on ${t.screen}`)
  );
  md.push('## Dead taps', '', ...(deadLog.length ? deadLog : ['None.']), '');

  const base = process.env.STUDY_BASELINE;
  if (base && existsSync(base)) {
    const before = (JSON.parse(readFileSync(base, 'utf8')) as { summary: Summary[] }).summary;
    md.push(
      '## Before → after',
      '',
      table(
        ['persona', 'taps', 'time (s)', 'scrolled (px)', 'dead taps', 'back navs'],
        summary.map((a) => {
          const b = before.find((x) => x.persona === a.persona);
          if (!b) return [a.persona, a.taps, a.time_s, a.scroll_px, a.dead_taps, a.back_navs];
          const cell = (x: number, y: number) => `${x} → ${y} (${delta(x, y)})`;
          return [
            a.persona,
            cell(b.taps, a.taps),
            cell(b.time_s, a.time_s),
            cell(b.scroll_px, a.scroll_px),
            cell(b.dead_taps, a.dead_taps),
            cell(b.back_navs, a.back_navs)
          ];
        })
      ),
      '',
      '### Time to first meaningful tap, before → after (s)',
      '',
      table(
        ['persona', ...SCREENS],
        summary.map((a) => {
          const b = before.find((x) => x.persona === a.persona);
          return [
            a.persona,
            ...SCREENS.map((sc) => {
              const x = b?.first_tap_s[sc];
              const y = a.first_tap_s[sc];
              return x === undefined && y === undefined ? '–' : `${x ?? '–'} → ${y ?? '–'}`;
            })
          ];
        })
      ),
      ''
    );
  }
  writeFileSync(join(OUT, 'study.md'), md.join('\n'));
}
