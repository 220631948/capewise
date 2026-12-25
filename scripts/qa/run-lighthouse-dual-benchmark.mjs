/**
 * ============================================================
 * FILE: scripts/qa/run-lighthouse-dual-benchmark.mjs
 * PURPOSE:
 *   Executes reproducible dual Lighthouse audit (Desktop + Mobile)
 *   on /app/map with pre-seeded authenticated Chrome profile.
 *   Captures Performance (80+ SLA), Accessibility, Best Practices,
 *   SEO, and Web Vitals (LCP, FCP, TBT, CLS).
 *
 * RESPONSIBILITIES:
 *   - Launch headless Chromium with remote debugging port
 *   - Seed authenticated dev user & onboarding tokens in localStorage
 *   - Run programmatic Lighthouse audit for Desktop & Mobile profiles
 *   - Output structured benchmark JSON artifacts
 * CHANGE NOTES:
 *   - 2026-10-28 (B5): Chrome binary is CHROME_PATH-overridable; the previous
 *     hardcoded /usr/bin/google-chrome made the harness host-specific.
 * ============================================================
 */

import { chromium } from '@playwright/test';
import lighthouse from 'lighthouse';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3008';
const ARTIFACTS_DIR = path.resolve('artifacts/qa');
const CDP_PORT = 9333;

async function auditProfile({ profileName, isMobile }) {
  console.log(`\n========================================`);
  console.log(`Starting Lighthouse Audit: ${profileName.toUpperCase()}`);
  console.log(`Target URL: ${BASE_URL}/app/map`);
  console.log(`========================================`);

  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      `--remote-debugging-port=${CDP_PORT}`,
    ],
  });

  const context = await browser.newContext({
    viewport: isMobile ? { width: 360, height: 800 } : { width: 1440, height: 900 },
  });

  const page = await context.newPage();

  // Seed authentication and bypass onboarding overlays
  await page.addInitScript(() => {
    const uid = 'o2U7PpFq2ofuPvVXNtxF9foxZdw1';
    localStorage.setItem(
      'capewise_dev_user',
      JSON.stringify({
        uid,
        email: 'fdavids0214@gmail.com',
        role: 'super_admin',
        tenantId: null,
        displayName: 'SuperAdmin',
        hasCompletedOnboarding: true,
      })
    );
    localStorage.setItem(`capewise_onboarded_${uid}`, 'true');
    localStorage.setItem('capewise_onboarded', 'true');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_browse_mode', 'general');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
  });

  console.log(`[${profileName}] Loading /app/map once to persist the auth seed...`);
  await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 35000 });
  await page.waitForTimeout(3000);

  // That seed load warms the HTTP cache, which would let the audited navigation skip
  // downloading the ~2.6MB of vendor JS and inflate the score. Clear it so the audit
  // measures a cold load; disableStorageReset below keeps the seeded localStorage.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.clearBrowserCache');
  console.log(`[${profileName}] Browser cache cleared — auditing a cold load`);

  console.log(`[${profileName}] Invoking Lighthouse runner...`);
  const lhFlags = {
    port: CDP_PORT,
    output: 'json',
    logLevel: 'info',
    onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
    formFactor: isMobile ? 'mobile' : 'desktop',
    // 'provided' with no throttling object makes the performance category return null,
    // which the old `|| 0` then wrote as a score of 0. Use Lighthouse's own presets so the
    // numbers are reproducible and comparable across machines.
    throttlingMethod: 'simulate',
    // /app/map keeps an open Firestore realtime Listen channel, so the page never reaches
    // network quiescence and Lighthouse aborts the gather, leaving a null performance score.
    // Cap the wait so the audit completes against the loaded page instead of failing on a
    // socket that is meant to stay open. This is a measurement concession, not an app change.
    maxWaitForLoad: 25000,
    throttling: isMobile
      ? {
          rttMs: 150,
          throughputKbps: 1600,
          cpuSlowdownMultiplier: 4,
          requestLatencyMs: 0,
          downloadThroughputKbps: 0,
          uploadThroughputKbps: 0,
        }
      : {
          rttMs: 40,
          throughputKbps: 10240,
          cpuSlowdownMultiplier: 1,
          requestLatencyMs: 0,
          downloadThroughputKbps: 0,
          uploadThroughputKbps: 0,
        },
    screenEmulation: isMobile
      ? { mobile: true, width: 360, height: 800, deviceScaleFactor: 2, disabled: false }
      : { mobile: false, width: 1440, height: 900, deviceScaleFactor: 1, disabled: false },
    disableStorageReset: true,
  };

  const result = await lighthouse(`${BASE_URL}/app/map`, lhFlags);

  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const rawPath = path.join(ARTIFACTS_DIR, `lighthouse-${profileName}.json`);
  writeFileSync(rawPath, JSON.stringify(result.lhr, null, 2));

  // A null category score means Lighthouse never measured it (failed navigation, blocked
  // request, errored run). The previous `|| 0` coercion wrote "performance: 0" to the summary
  // as if it were a measured result, which is how an unreachable port was reported as a score.
  const pct = (cat) => {
    const s = result.lhr.categories[cat]?.score;
    return s === null || s === undefined ? null : Math.round(s * 100);
  };

  const scores = {
    performance: pct('performance'),
    accessibility: pct('accessibility'),
    bestPractices: pct('best-practices'),
    seo: pct('seo'),
  };

  if (scores.performance === null) {
    throw new Error(
      `[${profileName}] Lighthouse produced no performance score. ` +
        `runtimeError=${JSON.stringify(result.lhr.runtimeError ?? 'none')}. ` +
        `Refusing to record 0 as a measurement — check the target is serving and CORS-sanctioned.`
    );
  }

  const metrics = {
    fcp: result.lhr.audits['first-contentful-paint']?.displayValue,
    lcp: result.lhr.audits['largest-contentful-paint']?.displayValue,
    tbt: result.lhr.audits['total-blocking-time']?.displayValue,
    cls: result.lhr.audits['cumulative-layout-shift']?.displayValue,
    speedIndex: result.lhr.audits['speed-index']?.displayValue,
  };

  console.log(
    `\n[${profileName}] Scores: Performance=${scores.performance}, A11y=${scores.accessibility}, BP=${scores.bestPractices}, SEO=${scores.seo}`
  );
  console.log(
    `[${profileName}] Web Vitals: FCP=${metrics.fcp}, LCP=${metrics.lcp}, TBT=${metrics.tbt}, CLS=${metrics.cls}, SpeedIndex=${metrics.speedIndex}`
  );

  try {
    await new Promise((r) => setTimeout(r, 1500));
    await browser.close();
  } catch (_) {
    // Ignore browser teardown errors after audit completion.
  }
  return { profile: profileName, scores, metrics, rawPath };
}

async function main() {
  console.log(`Starting Dual Lighthouse Benchmark Suite (Production Mode: ${BASE_URL})`);

  // 1. Desktop Profile (Canonical SLA: 80+)
  const desktop = await auditProfile({ profileName: 'desktop', isMobile: false });

  // 2. Mobile Profile (Reference Profile)
  const mobile = await auditProfile({ profileName: 'mobile', isMobile: true });

  const summary = {
    timestamp: new Date().toISOString(),
    mode: 'production',
    targetUrl: `${BASE_URL}/app/map`,
    desktop,
    mobile,
  };

  const summaryPath = path.join(ARTIFACTS_DIR, 'lighthouse-dual-summary.json');
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
  console.log(`\n🎉 Dual Benchmark Complete! Saved summary to ${summaryPath}`);
}

main().catch((err) => {
  console.error('[Benchmark Error]', err);
  process.exit(1);
});
