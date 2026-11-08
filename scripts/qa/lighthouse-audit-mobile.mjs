/**
 * FILE: scripts/qa/lighthouse-audit-mobile.mjs
 * PURPOSE: Mobile Lighthouse audit of /app/map on the dev server (port 3005).
 *          Mirrors scripts/qa/lighthouse-audit.mjs with mobile screen emulation.
 */
import * as chromeLauncher from "chrome-launcher";
import puppeteer from "puppeteer-core";
import lighthouse from "lighthouse";
import * as fs from "fs";
import * as path from "path";

const TARGET_PORT = Number(process.env.QA_PORT || 3005);
const TARGET_URL = `http://localhost:${TARGET_PORT}/app/map`;
const REPORT_DIR = path.resolve("docs/testing");

async function runAudit() {
  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH || "/opt/google/chrome/chrome",
    chromeFlags: [
      "--headless", "--no-sandbox", "--disable-setuid-sandbox",
      "--disable-dev-shm-usage", "--disable-gpu", "--enable-automation",
      "--user-agent=Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/135.0.0.0 Mobile Safari/537.36",
    ],
  });
  try {
    const browser = await puppeteer.connect({ browserURL: `http://127.0.0.1:${chrome.port}` });
    const page = await browser.newPage();
    await page.goto(`http://localhost:${TARGET_PORT}/`, { waitUntil: "domcontentloaded" });
    await page.evaluate(() => {
      localStorage.setItem("capewise_onboarding_completed", "true");
      localStorage.setItem("capewise_tour_completed", "true");
      localStorage.setItem("vite-ui-theme", "light");
    });
    await page.close();
    const runnerResult = await lighthouse(TARGET_URL, {
      port: chrome.port, output: "json", logLevel: "error",
      onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
      blockedUrlPatterns: ["*firestore.googleapis.com*"],
      formFactor: "mobile",
      throttlingMethod: "devtools",
      throttling: { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1, requestLatencyMs: 0 },
      screenEmulation: { mobile: true, width: 390, height: 844, deviceScaleFactor: 2.625, disabled: false },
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
    console.log("\n================ CAPEWISE /app/map MOBILE LIGHTHOUSE ================");
    console.log(`Performance:    ${scores.performance}/100`);
    console.log(`Accessibility:  ${scores.accessibility}/100`);
    console.log(`Best Practices: ${scores.bestPractices}/100`);
    console.log(`SEO:            ${scores.seo}/100`);
    console.log("FCP:", scores.fcp, "LCP:", scores.lcp, "TBT:", scores.tbt, "CLS:", scores.cls, "SI:", scores.speedIndex);
    console.log("==================================================================\n");
    fs.writeFileSync(path.join(REPORT_DIR, "lighthouse-mobile-summary.json"), JSON.stringify(scores, null, 2));
    fs.writeFileSync(path.join(REPORT_DIR, "lighthouse-mobile-full.json"), runnerResult.report);
  } finally {
    await chrome.kill();
  }
}
runAudit().catch((err) => { console.error("Mobile Lighthouse failed:", err); process.exit(1); });
