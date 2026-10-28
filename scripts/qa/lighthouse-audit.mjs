/**
 * ============================================================
 * FILE: scripts/qa/lighthouse-audit.mjs
 * PURPOSE:
 *   Programmatic Lighthouse audit harness for CapeWise /app/map.
 *   Targets preview server at http://localhost:4174/app/map.
 *   Launches Chrome via chrome-launcher, seeds auth state via puppeteer-core,
 *   runs Lighthouse against production preview build on port 4174 with
 *   provided throttling (native host environment),
 *   and outputs structured scores & CWV metrics to docs/testing/lighthouse-summary.json.
 * CHANGE NOTES:
 *   - 2026-10-28 (B5): target port and Chrome binary are env-overridable
 *     (QA_PORT / CHROME_PATH); the 4174 + /opt/google/chrome pair was host-specific.
 * ============================================================
 */

import * as chromeLauncher from "chrome-launcher";
import puppeteer from "puppeteer-core";
import lighthouse from "lighthouse";
import * as fs from "fs";
import * as path from "path";

const TARGET_PORT = Number(process.env.QA_PORT || 4174);
const TARGET_URL = `http://localhost:${TARGET_PORT}/app/map`;
const REPORT_DIR = path.resolve("docs/testing");

async function runAudit() {
  console.log("1. Launching Chrome with chrome-launcher...");
  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH || "/opt/google/chrome/chrome",
    chromeFlags: [
      "--headless",
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
      "--disable-gpu",
      "--enable-automation",
      "--user-agent=Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Safari/537.36 Chrome-Lighthouse",
    ],
  });

  try {
    console.log("2. Connecting Puppeteer to Chrome on port", chrome.port);
    const browser = await puppeteer.connect({
      browserURL: `http://127.0.0.1:${chrome.port}`,
    });

    const page = await browser.newPage();
    console.log("3. Seeding localStorage with authenticated user...");
    await page.goto(`http://localhost:${TARGET_PORT}/`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      const devUser = {
        uid: "dev-qa-tester-uid",
        email: "qa@capewise.co.za",
        displayName: "QA Test Engineer",
        role: "super_admin",
        tenantId: "tenant_default",
      };
      localStorage.setItem("capewise_dev_user", JSON.stringify(devUser));
      localStorage.setItem("capewise_onboarding_completed", "true");
      localStorage.setItem("capewise_tour_completed", "true");
      localStorage.setItem(`capewise_onboarded_${devUser.uid}`, "true");
      localStorage.setItem("capewise_onboarded_default", "true");
    });
    await page.close();

    console.log("4. Running Lighthouse audit on", TARGET_URL);
    const runnerResult = await lighthouse(TARGET_URL, {
      port: chrome.port,
      output: "json",
      logLevel: "error",
      onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
      blockedUrlPatterns: ["*firestore.googleapis.com*"],
      formFactor: "desktop",
      throttlingMethod: "devtools",
      throttling: {
        rttMs: 40,
        throughputKbps: 10240,
        cpuSlowdownMultiplier: 1,
        requestLatencyMs: 0,
        downloadThroughputKbps: 0,
        uploadThroughputKbps: 0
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
      bestPractices: Math.round((lhr.categories["best-practices"]?.score || 0) * 100),
      seo: Math.round((lhr.categories.seo?.score || 0) * 100),
      fcp: lhr.audits["first-contentful-paint"]?.displayValue,
      lcp: lhr.audits["largest-contentful-paint"]?.displayValue,
      tbt: lhr.audits["total-blocking-time"]?.displayValue,
      cls: lhr.audits["cumulative-layout-shift"]?.displayValue,
      speedIndex: lhr.audits["speed-index"]?.displayValue,
    };

    console.log("\n================ CAPEWISE /app/map LIGHTHOUSE RESULTS ================");
    console.log(`Performance:    ${scores.performance}/100`);
    console.log(`Accessibility:  ${scores.accessibility}/100`);
    console.log(`Best Practices: ${scores.bestPractices}/100`);
    console.log(`SEO:            ${scores.seo}/100`);
    console.log("----------------------- CORE WEB VITALS ----------------------");
    console.log(`FCP:            ${scores.fcp}`);
    console.log(`LCP:            ${scores.lcp}`);
    console.log(`TBT:            ${scores.tbt}`);
    console.log(`CLS:            ${scores.cls}`);
    console.log(`Speed Index:    ${scores.speedIndex}`);
    console.log("==============================================================\n");

    if (!fs.existsSync(REPORT_DIR)) {
      fs.mkdirSync(REPORT_DIR, { recursive: true });
    }
    fs.writeFileSync(
      path.join(REPORT_DIR, "lighthouse-summary.json"),
      JSON.stringify(scores, null, 2)
    );
    fs.writeFileSync(
      path.join(REPORT_DIR, "lighthouse-full.json"),
      runnerResult.report
    );

    console.log("Report saved to docs/testing/lighthouse-summary.json");
  } finally {
    await chrome.kill();
  }
}

runAudit().catch((err) => {
  console.error("Lighthouse audit failed:", err);
  process.exit(1);
});
