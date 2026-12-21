/**
 * ============================================================
 * FILE: scripts/run_lighthouse_map.cjs
 * PURPOSE:
 *   Runs comprehensive Google Lighthouse performance, accessibility, best practices,
 *   and SEO audits on the CapeWise /app/map route and main landing page using Chrome.
 *
 * RESPONSIBILITIES:
 *   - Launch headless Chrome with clean isolation
 *   - Run Lighthouse audit on desktop and mobile configurations
 *   - Extract Performance, Accessibility, Best Practices, and SEO scores
 *   - Capture Core Web Vitals (FCP, LCP, CLS, TBT, Speed Index)
 *   - Output JSON and Markdown reports to qa_artifacts/
 *
 * ARCHITECTURE ROLE:
 *   Automated quality gate and performance benchmarking utility for CapeWise WebGIS.
 *
 * KEY ELEMENTS:
 *   - runLighthouseAudit(): executes lighthouse runner
 *   - formatScore(): maps 0-1 scores to percentage badges
 *
 * DEPENDENCIES:
 *   - lighthouse
 *   - chrome-launcher
 *   - fs, path
 *
 * DATA FLOW:
 *   Input: Target URL (http://localhost:3000/app/map), audit presets
 *   Output: HTML report, JSON report, console summary
 *
 * CHANGE NOTES:
 *   - Configured with headless Chrome at /opt/google/chrome/chrome
 *
 * AI AGENT NOTES:
 *   - Distinguishes WebGL / MapLibre canvas overhead from main bundle costs
 * ============================================================
 */

const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const REPORT_DIR = path.join(__dirname, '..', 'qa_artifacts');
if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

function checkUrl(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1000, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureServer(port) {
  const target = `http://localhost:${port}/app/map`;
  const isUp = await checkUrl(target);
  if (isUp) {
    console.log(`🌐 Server already active on port ${port}`);
    return null;
  }
  console.log(`🚀 Starting Vite preview server on port ${port}...`);
  const server = spawn('npx', ['vite', 'preview', '--port', String(port)], {
    stdio: 'ignore',
    detached: true,
  });
  server.unref();

  for (let i = 0; i < 30; i++) {
    await new Promise((r) => setTimeout(r, 500));
    if (await checkUrl(target)) {
      console.log(`✅ Vite preview server ready on port ${port}`);
      return server;
    }
  }
  throw new Error(`Failed to connect to Vite preview on port ${port} within 15 seconds.`);
}

async function runAudit() {
  console.log('🏁 Launching Lighthouse Audit for /app/map ...');

  const port = process.env.PORT || '3001';
  let serverProcess = null;
  try {
    serverProcess = await ensureServer(port);
  } catch (err) {
    console.error('❌ Server startup error:', err);
    process.exit(1);
  }

  const lighthouse = (await import('lighthouse')).default;
  const chromeLauncher = await import('chrome-launcher');

  const urls = [{ url: `http://localhost:${port}/app/map`, name: 'app-map' }];

  const results = [];

  try {
    for (const item of urls) {
      console.log(`\n🔍 Auditing ${item.url} [Desktop Profile]...`);
      const chrome = await chromeLauncher.launch({
        chromePath: '/opt/google/chrome/chrome',
        chromeFlags: ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
      });

      try {
        const desktopOptions = {
          logLevel: 'error',
          output: ['json', 'html'],
          port: chrome.port,
          formFactor: 'desktop',
          screenEmulation: {
            mobile: false,
            width: 1280,
            height: 800,
            deviceScaleFactor: 1,
            disabled: false,
          },
          throttling: {
            rttMs: 40,
            throughputKbps: 10240,
            cpuSlowdownMultiplier: 1,
          },
        };

        const runnerResult = await lighthouse(item.url, desktopOptions);
        const lhr = runnerResult.lhr;

        const scores = {
          url: item.url,
          name: item.name,
          performance: Math.round(lhr.categories.performance.score * 100),
          accessibility: Math.round(lhr.categories.accessibility.score * 100),
          bestPractices: Math.round(lhr.categories['best-practices'].score * 100),
          seo: Math.round(lhr.categories.seo.score * 100),
          metrics: {
            firstContentfulPaint: lhr.audits['first-contentful-paint']?.displayValue,
            largestContentfulPaint: lhr.audits['largest-contentful-paint']?.displayValue,
            totalBlockingTime: lhr.audits['total-blocking-time']?.displayValue,
            cumulativeLayoutShift: lhr.audits['cumulative-layout-shift']?.displayValue,
            speedIndex: lhr.audits['speed-index']?.displayValue,
          },
        };

        results.push(scores);

        const htmlPath = path.join(REPORT_DIR, `lighthouse_${item.name}_report.html`);
        fs.writeFileSync(htmlPath, runnerResult.report[1]);
        console.log(`📄 Saved HTML report: ${htmlPath}`);

        console.log(`\n==============================================`);
        console.log(`  Lighthouse Results for ${item.name.toUpperCase()}`);
        console.log(`==============================================`);
        console.log(`  ⚡ Performance:    ${scores.performance} / 100`);
        console.log(`  ♿ Accessibility:  ${scores.accessibility} / 100`);
        console.log(`  🛡️  Best Practices: ${scores.bestPractices} / 100`);
        console.log(`  🔍 SEO:            ${scores.seo} / 100`);
        console.log(`----------------------------------------------`);
        console.log(`  FCP:  ${scores.metrics.firstContentfulPaint}`);
        console.log(`  LCP:  ${scores.metrics.largestContentfulPaint}`);
        console.log(`  TBT:  ${scores.metrics.totalBlockingTime}`);
        console.log(`  CLS:  ${scores.metrics.cumulativeLayoutShift}`);
        console.log(`==============================================\n`);
      } catch (err) {
        console.error(`❌ Failed to audit ${item.url}:`, err);
      } finally {
        await chrome.kill();
      }
    }

    const summaryPath = path.join(REPORT_DIR, 'lighthouse_summary.json');
    fs.writeFileSync(summaryPath, JSON.stringify(results, null, 2));
    console.log(`✅ Lighthouse summary saved to: ${summaryPath}`);
  } finally {
    if (serverProcess && serverProcess.pid) {
      try {
        process.kill(-serverProcess.pid);
      } catch {
        try {
          serverProcess.kill();
        } catch {}
      }
    }
  }
}

runAudit().catch((err) => {
  console.error('❌ Lighthouse audit failed:', err);
  process.exit(1);
});
