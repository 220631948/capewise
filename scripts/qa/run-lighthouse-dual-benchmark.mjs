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
    executablePath: '/usr/bin/google-chrome',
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
    localStorage.setItem('capewise_dev_user', JSON.stringify({
      uid,
      email: 'fdavids0214@gmail.com',
      role: 'super_admin',
      tenantId: null,
      displayName: 'SuperAdmin',
      hasCompletedOnboarding: true,
    }));
    localStorage.setItem(`capewise_onboarded_${uid}`, 'true');
    localStorage.setItem('capewise_onboarded', 'true');
    localStorage.setItem('capewise_onboarding_completed', 'true');
    localStorage.setItem('capewise_browse_mode', 'general');
    localStorage.setItem('capewise_tour_completed', 'true');
    localStorage.setItem('vite-ui-theme', 'light');
  });

  console.log(`[${profileName}] Loading /app/map to warm caches...`);
  await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 35000 });
  await page.waitForTimeout(3000);

  console.log(`[${profileName}] Invoking Lighthouse runner...`);
  const lhFlags = {
    port: CDP_PORT,
    output: 'json',
    logLevel: 'info',
    onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
    formFactor: isMobile ? 'mobile' : 'desktop',
    screenEmulation: isMobile ? undefined : { disabled: true },
    throttlingMethod: isMobile ? 'simulate' : 'provided',
    disableStorageReset: true,
  };

  const result = await lighthouse(`${BASE_URL}/app/map`, lhFlags);

  mkdirSync(ARTIFACTS_DIR, { recursive: true });
  const rawPath = path.join(ARTIFACTS_DIR, `lighthouse-${profileName}.json`);
  writeFileSync(rawPath, JSON.stringify(result.lhr, null, 2));

  const scores = {
    performance: Math.round((result.lhr.categories.performance?.score || 0) * 100),
    accessibility: Math.round((result.lhr.categories.accessibility?.score || 0) * 100),
    bestPractices: Math.round((result.lhr.categories['best-practices']?.score || 0) * 100),
    seo: Math.round((result.lhr.categories.seo?.score || 0) * 100),
  };

  const metrics = {
    fcp: result.lhr.audits['first-contentful-paint']?.displayValue,
    lcp: result.lhr.audits['largest-contentful-paint']?.displayValue,
    tbt: result.lhr.audits['total-blocking-time']?.displayValue,
    cls: result.lhr.audits['cumulative-layout-shift']?.displayValue,
    speedIndex: result.lhr.audits['speed-index']?.displayValue,
  };

  console.log(`\n[${profileName}] Scores: Performance=${scores.performance}, A11y=${scores.accessibility}, BP=${scores.bestPractices}, SEO=${scores.seo}`);
  console.log(`[${profileName}] Web Vitals: FCP=${metrics.fcp}, LCP=${metrics.lcp}, TBT=${metrics.tbt}, CLS=${metrics.cls}, SpeedIndex=${metrics.speedIndex}`);

  try {
    await new Promise(r => setTimeout(r, 1500));
    await browser.close();
  } catch (_) {}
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

main().catch(err => {
  console.error('[Benchmark Error]', err);
  process.exit(1);
});
