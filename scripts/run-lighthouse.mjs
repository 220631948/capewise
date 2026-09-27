/**
 * ============================================================
 * FILE: scripts/run-lighthouse.mjs
 * PURPOSE:
 *   Runs an authenticated Lighthouse audit on http://127.0.0.1:3000/app/map
 *   using system Chrome on a remote debugging port and preserves session state.
 *
 * RESPONSIBILITIES:
 *   - Launch Chrome with remote debugging on port 9222
 *   - Log in as SuperAdmin and wait for /app/map to be interactive
 *   - Run Lighthouse CLI with --disable-storage-reset and --port=9222
 *   - Parse scores and failed audits for Performance, A11y, Best Practices, SEO
 *
 * ARCHITECTURE ROLE:
 *   Testing/verification harness for Lighthouse remediation.
 *
 * KEY ELEMENTS:
 *   - spawn chrome process with port 9222
 *   - Playwright CDP connection for authentication
 *   - execSync npx lighthouse
 *
 * DEPENDENCIES:
 *   - child_process (spawn, execSync), @playwright/test, node:fs
 *   - env LIGHTHOUSE_SUPER_ADMIN_PASSWORD (only when the manual-fill
 *     fallback branch runs; no default)
 *
 * DATA FLOW:
 *   Input:
 *     Chrome/Playwright session, sign-in page, env credentials
 *   Output:
 *     /tmp/lighthouse-report.json, /tmp/lighthouse-summary.json, console scores
 *
 * CHANGE NOTES:
 *   - SuperAdmin button path stays credential-free; the manual-fill fallback
 *     reads LIGHTHOUSE_SUPER_ADMIN_PASSWORD lazily and throws naming the
 *     variable instead of using a committed password
 *
 * AI AGENT NOTES:
 *   - Never restore a literal password here: the guardrail credential scan now
 *     covers src/, server.ts, and scripts/, so a regression in scripts/ fails the
 *     build. This file is not on the allowlist.
 * ============================================================
 */
import { spawn, execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const BASE_URL = 'http://127.0.0.1:3000';
const USER_DATA_DIR = '/tmp/chrome-lh-profile';

async function main() {
  console.log('[1/4] Starting Chrome with Playwright on port 9222...');
  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    args: [
      '--remote-debugging-port=9222',
      '--remote-debugging-address=127.0.0.1',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });

  // Verify port 9222 is answering
  let ready = false;
  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch('http://127.0.0.1:9222/json/version');
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {}
    await new Promise(r => setTimeout(r, 500));
  }

  if (!ready) {
    await browser.close();
    throw new Error('Chrome failed to start on port 9222');
  }
  console.log('Chrome is ready on port 9222.');

  try {
    console.log('[2/4] Authenticating session in browser...');
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    console.log('Navigating to sign-in page...');
    await page.goto(`${BASE_URL}/sign-in`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);

    const superAdminBtn = await page.$('button:has-text("SuperAdmin")');
    if (superAdminBtn) {
      console.log('Clicking SuperAdmin button...');
      await superAdminBtn.click();
    } else {
      console.log('Filling sign-in form manually...');
      const manualPassword = process.env.LIGHTHOUSE_SUPER_ADMIN_PASSWORD;
      if (!manualPassword) {
        throw new Error(
          'Missing required environment variable LIGHTHOUSE_SUPER_ADMIN_PASSWORD. Export it before running this audit; no default credential is provided.'
        );
      }
      await page.fill('input[type="email"]', 'fdavids0214@gmail.com');
      await page.fill('input[type="password"]', manualPassword);
      await page.click('button[type="submit"]');
    }
    await page.waitForTimeout(4000);

    if (!page.url().includes('/app/map')) {
      console.log('Navigating explicitly to /app/map...');
      await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    }

    console.log('Waiting for /app/map to stabilize...');
    await page.waitForTimeout(5000);
    console.log('Current page URL:', page.url());

    console.log('[3/4] Running Lighthouse CLI...');
    const outputPath = '/tmp/lighthouse-report.json';
    const cmd = [
      'npx lighthouse',
      `"${BASE_URL}/app/map"`,
      '--port=9222',
      '--disable-storage-reset',
      '--only-categories=performance,accessibility,best-practices,seo',
      '--output=json',
      `--output-path=${outputPath}`,
      '--chrome-flags="--no-sandbox"',
      '--throttling-method=provided',
      '--form-factor=desktop',
      '--screenEmulation.disabled',
      '--quiet',
    ].join(' ');

    console.log(`Executing: ${cmd}`);
    execSync(cmd, { stdio: 'inherit' });

    console.log('[4/4] Parsing Lighthouse Results...');
    const raw = readFileSync(outputPath, 'utf8');
    const report = JSON.parse(raw);

    const scores = {
      performance: Math.round((report.categories.performance?.score || 0) * 100),
      accessibility: Math.round((report.categories.accessibility?.score || 0) * 100),
      bestPractices: Math.round((report.categories['best-practices']?.score || 0) * 100),
      seo: Math.round((report.categories.seo?.score || 0) * 100),
    };

    console.log('\n========================================');
    console.log('LIGHTHOUSE AUDIT RESULTS');
    console.log('========================================');
    console.log(`Performance:    ${scores.performance}`);
    console.log(`Accessibility:  ${scores.accessibility}`);
    console.log(`Best Practices: ${scores.bestPractices}`);
    console.log(`SEO:            ${scores.seo}`);
    console.log('========================================\n');

    // Extract failed audits
    const failedAudits = [];
    for (const [key, audit] of Object.entries(report.audits || {})) {
      if (audit.score !== null && audit.score < 1 && audit.scoreDisplayMode !== 'notApplicable' && audit.scoreDisplayMode !== 'informative') {
        failedAudits.push({
          id: key,
          title: audit.title,
          score: audit.score,
          displayValue: audit.displayValue,
          explanation: audit.explanation,
          description: audit.description?.slice(0, 150),
        });
      }
    }

    console.log(`Failed Audits (${failedAudits.length}):`);
    failedAudits.forEach((a, i) => {
      console.log(`[${i+1}] ${a.id}: ${a.title} (Score: ${a.score}) ${a.displayValue || ''}`);
    });

    writeFileSync('/tmp/lighthouse-summary.json', JSON.stringify({ scores, failedAudits }, null, 2));

  } finally {
    console.log('Cleaning up Chrome browser...');
    await browser.close().catch(() => {});
  }
}

main().catch(err => {
  console.error('Lighthouse runner failed:', err);
  process.exit(1);
});

