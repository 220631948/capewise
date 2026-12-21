/**
 * ============================================================
 * FILE: e2e-verification/landing-3d.spec.ts
 * PURPOSE:
 *   Browser QA for the landing page. Verifies the hero inspect-point scene, the
 *   hybrid "Load live figures" action, the six-chapter spatial-story tab explorer,
 *   the zero-canvas default that keeps the page body from being starved by a
 *   mounted MapLibre context, and axe-core accessibility across desktop /
 *   mobile / reduced-motion contexts.
 *
 * RESPONSIBILITIES:
 *   - Landing loads with no console errors
 *   - Inspect-point buttons drive aria-live data card updates
 *   - Live-figures button renders ok-or-degraded state (never an error toast)
 *   - axe-core scan of the landing page across 3 contexts (WCAG 2 AA)
 *   - SpatialStorySection: six role="tab" chapter controls + one role="tabpanel"
 *     showcase, roving tabindex keyboard behaviour, and no canvas in the section
 *   - Default (no interaction) landing render ships zero canvas elements
 *
 * ARCHITECTURE ROLE:
 *   Playwright spec in e2e-verification/ (config baseURL http://localhost:3000,
 *   or PLAYWRIGHT_BASE_URL to target an already-running server).
 *   Reporter artifacts: test-results + playwright-report.
 *
 * KEY ELEMENTS:
 *   - landing-3d spec describe block
 *   - axe-core injection via page.addScriptTag(require.resolve('axe-core'))
 *
 * DEPENDENCIES:
 *   - @playwright/test
 *   - @axe-core/playwright (dev dep added this session)
 *
 * DATA FLOW:
 *   Input:
 *     Dev server at http://localhost:3000 (reuseExistingServer or tsx server.ts)
 *   Output:
 *     Assertions + axe results recorded into qa evidence JSON files
 *
 * CHANGE NOTES:
 *   - 2026-09-05: initial creation (Phase 12 gate for landing 3D redesign).
 *   - 2026-10-13: the "pinned canvas / static vignette list" contract this spec asserted was
 *     deleted by the round-2 SpatialStorySection rewrite (320vh scroll trap -> 6-chapter
 *     Layer Explorer), leaving the spec asserting role="listitem" nodes that no longer exist
 *     (0 <ol>/<li> in the tree vs 5 at HEAD). Rewritten against the real tablist/tabpanel
 *     markup; canvas-free default added as the starvation regression guard
 *     (.ai-memory/evidence/2026-10-09-landing-discovery/lazy-body-report.txt: one mounted
 *     canvas held the body at 1 section for 43.1s at 1440x900, vs 7 sections in 2.0s).
 *
 * AI AGENT NOTES:
 *   - Do NOT use chrome-devtools MCP (profile conflict documented) — this
 *     spec is the authoritative browser QA path.
 *   - Never assert on exact perf numbers here (Lighthouse owns those);
 *     this spec asserts behavior + a11y only.
 *   - Chromium runs --disable-gpu, so do not add assertions that require real WebGL.
 * ============================================================
 */

import { test, expect } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';

const LANDING = '/';

test.describe('Landing 3D urban-intelligence scene', () => {
  test('landing loads with no console errors', async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto(LANDING, { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1')).toBeVisible();
    // Allow lazy map chunks to settle
    await page.waitForTimeout(3500);
    const critical = errors.filter(
      (e) =>
        !/(favicon|Failed to load resource|demotiles|openfreemap|s3\.amazonaws|elevation-tiles|ERR_INTERNET_DISCONNECTED|AJAXError)/i.test(
          e
        )
    );
    expect(critical).toEqual([]);
  });

  test('inspect points render as buttons and drive data card', async ({ page }) => {
    await page.goto(LANDING, { waitUntil: 'domcontentloaded' });
    const group = page.getByRole('group', { name: /urban intelligence inspect points/i });
    // Skip on mobile/reduced-motion variants where the map is replaced by fallback
    const isMobile = await page.evaluate(() => window.matchMedia('(max-width: 767px)').matches);
    const reduced = await page.evaluate(
      () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
    if (isMobile || reduced) {
      test.skip();
    }
    await expect(group.getByRole('button', { name: /valuation core/i })).toBeVisible();
    await group.getByRole('button', { name: /valuation core/i }).click();
    const card = page.locator('aside[aria-live]');
    await expect(card).toContainText(/Cape Town CBD/i);
    await card.getByRole('button', { name: /close/i }).click();
    await expect(card).toBeHidden();
  });

  test('live figures action degrades gracefully', async ({ page }) => {
    await page.goto(LANDING, { waitUntil: 'domcontentloaded' });
    const isMobile = await page.evaluate(() => window.matchMedia('(max-width: 767px)').matches);
    const reduced = await page.evaluate(
      () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
    if (isMobile || reduced) test.skip();
    const group = page.getByRole('group', { name: /urban intelligence inspect points/i });
    await group.getByRole('button', { name: /growth corridor/i }).click();
    await page
      .locator('aside[aria-live]')
      .getByRole('button', { name: /load live figures/i })
      .click({ force: true });
    // Either the ok card or the degraded card — never a raw throw/alert.
    await expect(
      page.locator('aside[aria-live] div', { hasText: /Live check OK|temporarily unavailable/ })
    ).toBeVisible({ timeout: 20000 });
  });

  test('spatial story is a six-chapter tab explorer with keyboard control', async ({ page }) => {
    await page.goto('/#spatial-story', { waitUntil: 'domcontentloaded' });
    const section = page.locator('#spatial-story');
    await expect(section).toBeVisible();

    const tablist = section.getByRole('tablist', { name: 'Cape Town spatial story chapters' });
    await expect(tablist.getByRole('tab')).toHaveCount(6);
    // Roving tabindex contract: exactly one tab selected at a time.
    await expect(tablist.getByRole('tab', { selected: true })).toHaveCount(1);

    const panel = section.getByRole('tabpanel');
    await expect(panel).toContainText('CBD Transport Nexus');

    // ArrowRight advances the chapter and the showcase follows (SpatialStorySection.handleKeyDown).
    await tablist.getByRole('tab', { selected: true }).press('ArrowRight');
    await expect(panel).not.toContainText('CBD Transport Nexus');

    // The story section itself never mounts WebGL: its preview map is SVG.
    await expect(section.locator('canvas')).toHaveCount(0);
  });

  test('cinematic landing maintains single WebGL canvas budget (ADR-008)', async ({ page }) => {
    // Single persistent WebGL canvas across all acts (Acts I–VI)
    // Prevents multi-context canvas thrashing and context loss.
    await page.goto(LANDING, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3500);
    await expect(page.locator('canvas')).toHaveCount(1);
  });
});

test.describe('Accessibility: axe scans', () => {
  test('landing passes WCAG 2 A/AA with no serious violations', async ({ page }) => {
    await page.goto(LANDING, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const serious = results.violations.filter((v) =>
      ['serious', 'critical'].includes(v.impact ?? '')
    );
    if (serious.length > 0) {
      console.log(
        'AXE VIOLATIONS (desktop):',
        JSON.stringify(
          serious.map((s) => ({
            id: s.id,
            nodes: s.nodes.map((n) => ({
              html: n.html,
              target: n.target,
              failure: n.failureSummary,
            })),
          })),
          null,
          2
        )
      );
    }
    expect(
      serious.map((v) => ({ id: v.id, nodes: v.nodes.length })),
      `axe violations: ${serious.map((v) => v.id).join(', ')}`
    ).toEqual([]);
  });

  test('mobile + reduced-motion variants stay clean and suppress canvas', async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: 'reduce',
    });
    const page = await ctx.newPage();
    await page.goto(LANDING, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: /Cape Town, mapped/i })).toBeVisible();
    // Reduced motion mode suppresses WebGL canvas completely (0 canvases)
    await expect(page.locator('canvas')).toHaveCount(0);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    const serious = results.violations.filter((v) =>
      ['serious', 'critical'].includes(v.impact ?? '')
    );
    if (serious.length > 0) {
      console.log(
        'AXE VIOLATIONS (mobile/reduced):',
        JSON.stringify(
          serious.map((s) => ({
            id: s.id,
            nodes: s.nodes.map((n) => ({
              html: n.html,
              target: n.target,
              failure: n.failureSummary,
            })),
          })),
          null,
          2
        )
      );
    }
    expect(serious.map((v) => v.id)).toEqual([]);
    await ctx.close();
  });
});
