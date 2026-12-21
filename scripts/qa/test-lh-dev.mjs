/**
 * ============================================================
 * FILE: scripts/qa/test-lh-dev.mjs
 * PURPOSE:   Local Lighthouse audit harness for CapeWise /app/map on dev server (port 3000).
 * RESPONSIBILITIES:   - Runs Lighthouse against http://localhost:3000/app/map with SwiftShader software GL.
 * ARCHITECTURE ROLE:  QA verification tool.
 * KEY ELEMENTS:       - runAudit()
 * DEPENDENCIES:       - chrome-launcher, puppeteer-core, lighthouse
 * CHANGE NOTES:       - 2026-10-28 (B5): port + Chrome binary are env-overridable (QA_PORT / CHROME_PATH).
 * ============================================================
 */

import * as chromeLauncher from 'chrome-launcher';
import puppeteer from 'puppeteer-core';
import lighthouse from 'lighthouse';
import * as fs from 'fs';
import * as path from 'path';

const TARGET_PORT = Number(process.env.QA_PORT || 3000);
const TARGET_URL = `http://localhost:${TARGET_PORT}/app/map`;

async function runAudit() {
  console.log('1. Launching Chrome with software GL (SwiftShader)...');
  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH || '/opt/google/chrome/chrome',
    chromeFlags: [
      '--headless',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--use-gl=swiftshader',
      '--enable-automation',
      '--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36 Chrome-Lighthouse',
    ],
  });

  try {
    console.log('2. Connecting Puppeteer to Chrome on port', chrome.port);
    const browser = await puppeteer.connect({
      browserURL: `http://127.0.0.1:${chrome.port}`,
    });

    const page = await browser.newPage();
    console.log('3. Seeding localStorage with authenticated user...');
    await page.goto(`http://localhost:${TARGET_PORT}/`, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => {
      const devUser = {
        uid: 'dev-qa-tester-uid',
        email: 'qa@capewise.co.za',
        displayName: 'QA Test Engineer',
        role: 'super_admin',
        tenantId: 'tenant_default',
      };
      localStorage.setItem('capewise_dev_user', JSON.stringify(devUser));
      localStorage.setItem('capewise_onboarding_completed', 'true');
      localStorage.setItem('capewise_tour_completed', 'true');
      localStorage.setItem(`capewise_onboarded_${devUser.uid}`, 'true');
      localStorage.setItem('capewise_onboarded_default', 'true');
    });
    await page.close();

    console.log('4. Running Lighthouse audit on', TARGET_URL);
    const runnerResult = await lighthouse(TARGET_URL, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
      blockedUrlPatterns: ['*firestore.googleapis.com*'],
      formFactor: 'desktop',
      throttlingMethod: 'devtools',
      throttling: {
        rttMs: 40,
        throughputKbps: 10240,
        cpuSlowdownMultiplier: 1,
        requestLatencyMs: 0,
        downloadThroughputKbps: 0,
        uploadThroughputKbps: 0,
      },
      screenEmulation: {
        mobile: false,
        width: 1350,
        height: 940,
        deviceScaleFactor: 1,
        disabled: false,
      },
    });

    const lhr = runnerResult.lhr;
    const scores = {
      performance: Math.round((lhr.categories.performance?.score || 0) * 100),
      accessibility: Math.round((lhr.categories.accessibility?.score || 0) * 100),
      bestPractices: Math.round((lhr.categories['best-practices']?.score || 0) * 100),
      seo: Math.round((lhr.categories.seo?.score || 0) * 100),
      fcp: lhr.audits['first-contentful-paint']?.displayValue,
      lcp: lhr.audits['largest-contentful-paint']?.displayValue,
      tbt: lhr.audits['total-blocking-time']?.displayValue,
      cls: lhr.audits['cumulative-layout-shift']?.displayValue,
      speedIndex: lhr.audits['speed-index']?.displayValue,
    };

    console.log('=== LIGHTHOUSE SCORES & METRICS ===');
    console.log(JSON.stringify(scores, null, 2));

    const failedAudits = Object.values(lhr.audits)
      .filter(
        (a) =>
          a.score !== null &&
          a.score < 1 &&
          a.scoreDisplayMode !== 'notApplicable' &&
          a.scoreDisplayMode !== 'informative'
      )
      .map((a) => ({
        id: a.id,
        title: a.title,
        score: a.score,
        displayValue: a.displayValue,
        description: a.description?.slice(0, 120),
        items: a.details?.items?.slice(0, 5) || [],
      }));

    console.log('=== FAILED / OPPORTUNITY AUDITS (Sample) ===');
    console.log(JSON.stringify(failedAudits.slice(0, 10), null, 2));

    fs.writeFileSync(
      path.resolve('docs/testing/lighthouse-dev-summary.json'),
      JSON.stringify({ scores, failedAudits }, null, 2)
    );
    console.log('Report saved to docs/testing/lighthouse-dev-summary.json');
  } finally {
    console.log('Cleaning up Chrome launcher...');
    await chrome.kill();
  }
}

runAudit().catch((err) => {
  console.error('Lighthouse Audit Error:', err);
  process.exit(1);
});
