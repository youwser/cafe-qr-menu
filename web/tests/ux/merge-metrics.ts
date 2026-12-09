// globalTeardown: merge per-test metric files into <evidence>/metrics.json.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EVIDENCE_DIR } from './helpers.ts';

export default function mergeMetrics(): void {
  const dir = join(EVIDENCE_DIR, 'metrics');
  if (!existsSync(dir)) return;
  const rows = readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Record<string, unknown>);
  writeFileSync(
    join(EVIDENCE_DIR, 'metrics.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        browser: 'chromium (device emulation; CDP network+CPU throttling)',
        metrics: rows
      },
      null,
      2
    )
  );
}
