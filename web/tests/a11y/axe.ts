/**
 * axe-core helper: scans the page against WCAG 2.0/2.1/2.2 A + AA rules, attaches the full
 * result to the test, and fails on any SERIOUS or CRITICAL violation (the plan's bar).
 * Moderate/minor findings are attached for review but do not fail the test.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from '../owner/helpers.ts';

export const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export async function scan(page: Page, screen: string, include?: string): Promise<void> {
  // Let entrance animations finish so colours are final (infinite ones never do).
  await page.waitForFunction(
    () =>
      document
        .getAnimations()
        .every(
          (a) => a.playState !== 'running' || a.effect?.getComputedTiming().iterations === Infinity
        ),
    undefined,
    { timeout: 10_000 }
  );
  // preload: false — axe would otherwise fetch() cross-origin stylesheets (Google Fonts)
  // itself, which our CSP's connect-src rightly blocks; the app never fetches them.
  let b = new AxeBuilder({ page }).withTags(WCAG).options({ preload: false });
  if (include) b = b.include(include);
  const r = await b.analyze();
  const summary = r.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    nodes: v.nodes.map((n) => n.target.join(' ')).slice(0, 5)
  }));
  await test.info().attach(`axe ${screen}`, {
    body: JSON.stringify(summary, null, 2),
    contentType: 'application/json'
  });
  if (process.env.A11Y_REPORT) console.log(`AXE ${screen}: ${JSON.stringify(summary)}`);
  const blocking = summary.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(blocking, `${screen}: serious/critical axe violations`).toEqual([]);
}
