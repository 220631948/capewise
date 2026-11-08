/**
 * FILE: scripts/qa/lighthouse-audit-route.mjs
 * PURPOSE: Lighthouse audit for a specific route URL on the dev server.
 */
import * as chromeLauncher from "chrome-launcher";
import lighthouse from "lighthouse";
import * as fs from "fs";
import * as path from "path";

const ROUTE = process.env.QA_ROUTE || "/";
const TARGET_PORT = Number(process.env.QA_PORT || 3005);
const TARGET_URL = `http://localhost:${TARGET_PORT}${ROUTE}`;
const FORM_FACTOR = process.env.QA_FORM_FACTOR || "desktop";
const REPORT_DIR = path.resolve("docs/testing");
const SAFE_NAME = ROUTE.replace(/[^a-z0-9]/gi, "_").replace(/^_/, "") || "root";

async function runAudit() {
  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH || "/opt/google/chrome/chrome",
    chromeFlags: [
      "--headless", "--no-sandbox", "--disable-setuid-sandbox",
      "--disable-dev-shm-usage", "--disable-gpu", "--enable-automation",
    ],
  });
  try {
    const runnerResult = await lighthouse(TARGET_URL, {
      port: chrome.port, output: "json", logLevel: "error",
      onlyCategories: ["performance", "accessibility", "best-practices", "seo"],
      formFactor: FORM_FACTOR === "mobile" ? "mobile" : "desktop",
      throttlingMethod: "devtools",
      throttling: { rttMs: 40, throughputKbps: 10240, cpuSlowdownMultiplier: 1 },
      screenEmulation: FORM_FACTOR === "mobile"
        ? { mobile: true, width: 390, height: 844, deviceScaleFactor: 2.625, disabled: false }
        : { mobile: false, width: 1350, height: 940, deviceScaleFactor: 1, disabled: false },
    });
    const lhr = runnerResult.lhr;
    const scores = {
      route: ROUTE, formFactor: FORM_FACTOR,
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
    console.log(JSON.stringify(scores));
    fs.writeFileSync(
      path.join(REPORT_DIR, `lighthouse-${SAFE_NAME}-${FORM_FACTOR}.json`),
      JSON.stringify(scores, null, 2)
    );
    fs.writeFileSync(
      path.join(REPORT_DIR, `lighthouse-${SAFE_NAME}-${FORM_FACTOR}-full.json`),
      runnerResult.report
    );
  } finally {
    await chrome.kill();
  }
}
runAudit().catch((err) => { console.error("Lighthouse failed:", err.message); process.exit(1); });
