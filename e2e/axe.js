// Shared by the browser tests: an axe-core scan that fails with a short list of what is wrong and where.
import { expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// WCAG 2.0 to 2.2 A and AA, and axe's best practices (such as heading order and named dialogs).
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/** Scans the page (or a part of it) and fails with a short list of what is wrong and where. */
export async function check(page, { include, skip = [] } = {}) {
  let axe = new AxeBuilder({ page }).withTags(TAGS);
  if (include) axe = axe.include(include);
  if (skip.length) axe = axe.disableRules(skip);
  const { violations } = await axe.analyze();
  const summary = violations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    help: v.help,
    count: v.nodes.length,
    where: v.nodes.slice(0, 4).map((n) => n.target.join(' >> ')),
    why: v.nodes[0]?.failureSummary,
  }));
  expect(summary, JSON.stringify(summary, null, 2)).toEqual([]);
}
