/**
 * ============================================================
 * FILE: scripts/test-lh-profile.mjs
 * PURPOSE:
 *   Seeds localStorage authentication in a Chrome user data directory,
 *   then runs Lighthouse CLI using that user-data-dir with --disable-storage-reset.
 *
 * RESPONSIBILITIES:
 *   - Create persistent Chrome profile at /tmp/chrome-lh-user-data
 *   - Launch Playwright with that profile, navigate to /app/map, verify authenticated
 *   - Close Playwright context (persisting storage state to disk)
 *   - Run Lighthouse CLI with --user-data-dir and --disable-storage-reset
 *
 * ARCHITECTURE ROLE:
 *   Authenticated Lighthouse runner harness.
 * ============================================================
 */
import { chromium } from '@playwright/test';
import { execSync } from 'node:child_process';
import { readFileSync, rmSync, existsSync } from 'node:fs';

const PROFILE_DIR = '/tmp/chrome-lh-user-data';
const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';

async function run() {
  console.log('[1/3] Preparing persistent authenticated Chrome profile...');
  if (existsSync(PROFILE_DIR)) {
    rmSync(PROFILE_DIR, { recursive: true, force: true });
  }

  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    viewport: { width: 1440, height: 900 },
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const page = context.pages()[0] || (await context.newPage());

  page.on('console', (msg) => {
    if (
      msg.type() === 'error' ||
      msg.text().includes('Maximum update depth') ||
      msg.text().includes('Warning:')
    ) {
      console.log(`[BROWSER ${msg.type().toUpperCase()}]`, msg.text());
    }
  });

  // Set the dev user in localStorage before scripts load
  await page.addInitScript(() => {
    localStorage.setItem(
      'capewise_dev_user',
      JSON.stringify({
        uid: 'o2U7PpFq2ofuPvVXNtxF9foxZdw1',
        email: 'fdavids0214@gmail.com',
        role: 'super_admin',
        tenantId: null,
        displayName: 'SuperAdmin',
      })
    );
    localStorage.setItem('capewise_browse_mode', 'general');
    localStorage.setItem('capewise_tour_completed', 'true');
  });

  console.log('Opening /app/map to ensure auth and caches are written...');
  await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(5000);

  const title = await page.title();
  const url = page.url();
  console.log(`Page settled at: ${url} (Title: ${title})`);

  // Close context to flush storage to disk
  await context.close();
  console.log('[2/3] Profile saved to disk. Running Lighthouse CLI...');

  const outputPath = '/tmp/lighthouse-report.json';
  const cmd = [
    'npx lighthouse',
    `"${BASE_URL}/app/map"`,
    '--disable-storage-reset',
    '--only-categories=accessibility,best-practices,seo,performance',
    '--output=json',
    `--output-path=${outputPath}`,
    `--chrome-flags="--headless --no-sandbox --disable-gpu --user-data-dir=${PROFILE_DIR}"`,
    '--throttling-method=provided',
    '--form-factor=desktop',
    '--screenEmulation.disabled',
    '--quiet',
  ].join(' ');

  console.log(`Executing Lighthouse...`);
  try {
    execSync(cmd, { stdio: 'inherit' });
  } catch (err) {
    console.warn('Lighthouse CLI exit code/warning:', err.status);
  }

  if (existsSync(outputPath)) {
    console.log('[3/3] Parsing Lighthouse Results...');
    const report = JSON.parse(readFileSync(outputPath, 'utf8'));
    const scores = {
      performance: Math.round((report.categories.performance?.score || 0) * 100),
      accessibility: Math.round((report.categories.accessibility?.score || 0) * 100),
      bestPractices: Math.round((report.categories['best-practices']?.score || 0) * 100),
      seo: Math.round((report.categories.seo?.score || 0) * 100),
    };

    console.log('\n========================================');
    console.log('LIGHTHOUSE AUDIT SCORES');
    console.log('========================================');
    console.log(`Performance:    ${scores.performance}`);
    console.log(`Accessibility:  ${scores.accessibility}`);
    console.log(`Best Practices: ${scores.bestPractices}`);
    console.log(`SEO:            ${scores.seo}`);
    console.log('========================================\n');

    const failedAudits = [];
    for (const [key, audit] of Object.entries(report.audits || {})) {
      if (
        audit.score !== null &&
        audit.score < 1 &&
        audit.scoreDisplayMode !== 'notApplicable' &&
        audit.scoreDisplayMode !== 'informative'
      ) {
        failedAudits.push({
          id: key,
          title: audit.title,
          score: audit.score,
          displayValue: audit.displayValue,
          explanation: audit.explanation,
        });
      }
    }

    console.log(`Failed Audits (${failedAudits.length}):`);
    failedAudits.forEach((a, i) => {
      console.log(`[${i + 1}] ${a.id}: ${a.title} (Score: ${a.score}) ${a.displayValue || ''}`);
    });
  } else {
    console.error('Lighthouse output file not generated.');
  }
}

run().catch(console.error);
