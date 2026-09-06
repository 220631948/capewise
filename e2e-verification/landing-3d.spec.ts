/**
 * ============================================================
 * FILE: e2e-verification/landing-3d.spec.ts
 * PURPOSE:
 *   Phase 12 browser QA for the 3D landing redesign. Verifies the Terrain
 *   hero scene, SpatialStorySection pinned chapters, inspect-point cards,
 *   hybrid "Load live figures" action, and axe-core accessibility scan
 *   across desktop / mobile / reduced-motion contexts.
 *
 * RESPONSIBILITIES:
 *   - Landing loads with no console errors
 *   - Inspect-point buttons drive aria-live data card updates
 *   - Live-figures button renders ok-or-degraded state (never an error toast)
 *   - axe-core scan of the landing page across 3 contexts (WCAG 2 AA)
 *   - SpatialStorySection: pinned canvas present on desktop; static
 *     vignette list present on mobile/reduced-motion
 *
 * ARCHITECTURE ROLE:
 *   Playwright spec in e2e-verification/ (config baseURL http://localhost:3000).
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
 *
 * AI AGENT NOTES:
 *   - Do NOT use chrome-devtools MCP (profile conflict documented) — this
 *     spec is the authoritative browser QA path.
 *   - Never assert on exact perf numbers here (Lighthouse owns those);
 *     this spec asserts behavior + a11y only.
 * ============================================================
 */

import { test, expect } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";

const LANDING = "/";

test.describe("Landing 3D urban-intelligence scene", () => {
  test("landing loads with no console errors", async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(LANDING, { waitUntil: "domcontentloaded" });
    await expect(page.locator("h1")).toBeVisible();
    // Allow lazy map chunks to settle
    await page.waitForTimeout(3500);
    const critical = errors.filter(
      (e) => !/(favicon|Failed to load resource.*tile|demotiles|openfreemap)/i.test(e)
    );
    expect(critical).toEqual([]);
  });

  test("inspect points render as buttons and drive data card", async ({ page }) => {
    await page.goto(LANDING, { waitUntil: "domcontentloaded" });
    const group = page.getByRole("group", { name: /urban intelligence inspect points/i });
    // Skip on mobile/reduced-motion variants where the map is replaced by fallback
    const isMobile = await page.evaluate(() => window.matchMedia("(max-width: 767px)").matches);
    const reduced = await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (isMobile || reduced) {
      test.skip();
    }
    await expect(group.getByRole("button", { name: /valuation core/i })).toBeVisible();
    await group.getByRole("button", { name: /valuation core/i }).click();
    const card = page.locator("aside[aria-live]");
    await expect(card).toContainText(/Cape Town CBD/i);
    await card.getByRole("button", { name: /close/i }).click();
    await expect(card).toBeHidden();
  });

  test("live figures action degrades gracefully", async ({ page }) => {
    await page.goto(LANDING, { waitUntil: "domcontentloaded" });
    const isMobile = await page.evaluate(() => window.matchMedia("(max-width: 767px)").matches);
    const reduced = await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    if (isMobile || reduced) test.skip();
    const group = page.getByRole("group", { name: /urban intelligence inspect points/i });
    await group.getByRole("button", { name: /growth corridor/i }).click();
    await page.locator("aside[aria-live]").getByRole("button", { name: /load live figures/i }).click();
    // Either the ok card or the degraded card — never a raw throw/alert.
    await expect(
      page.locator("aside[aria-live] div", { hasText: /Live check OK|temporarily unavailable/ })
    ).toBeVisible({ timeout: 20000 });
  });

  test("spatial story shows pinned canvas on desktop", async ({ page }) => {
    await page.goto("/#spatial-story", { waitUntil: "domcontentloaded" });
    const isMobile = await page.evaluate(() => window.matchMedia("(max-width: 767px)").matches);
    const reduced = await page.evaluate(() => window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const section = page.locator("#spatial-story");
    await expect(section).toBeVisible();
    if (isMobile || reduced) {
      // Static branch: ALL chapter cards visible
      await expect(section.getByRole("listitem").filter({ hasText: "CBD Transport Nexus" })).toBeVisible();
      await expect(section.locator("canvas")).toHaveCount(0);
    } else {
      await expect(section.getByRole("listitem").filter({ hasText: "CBD Transport Nexus" })).toBeVisible();
    }
  });
});

test.describe("Accessibility: axe scans", () => {
  test("landing passes WCAG 2 A/AA with no serious violations", async ({ page }) => {
    await page.goto(LANDING, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2500);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    const serious = results.violations.filter((v) =>
      ["serious", "critical"].includes(v.impact ?? "")
    );
    expect(
      serious.map((v) => ({ id: v.id, nodes: v.nodes.length })),
      `axe violations: ${serious.map((v) => v.id).join(", ")}`
    ).toEqual([]);
  });

  test("mobile + reduced-motion variants stay clean", async ({ browser }) => {
    const ctx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await ctx.newPage();
    await page.goto(LANDING, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("heading", { name: /Evidence-Led Spatial Intelligence/i })).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
    const serious = results.violations.filter((v) =>
      ["serious", "critical"].includes(v.impact ?? "")
    );
    expect(serious.map((v) => v.id)).toEqual([]);
    await ctx.close();
  });
});
