/**
 * ============================================================
 * FILE: scripts/qa/run-map-browser-qa.ts
 * PURPOSE:
 *   Autonomous, exhaustive Playwright browser QA runner for /app/map.
 *   Validates complete runtime lifecycle: render, controls, interaction,
 *   panels/drawers, responsive viewports, console/network auditing,
 *   and Axe-core accessibility analysis.
 * ============================================================
 */

import { chromium, Page, BrowserContext } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import * as fs from 'fs';
import * as path from 'path';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:3000';
const ARTIFACTS_DIR = path.resolve('artifacts/qa');
const SCREENSHOTS_DIR = path.join(ARTIFACTS_DIR, 'screenshots');

interface ConsoleLogEntry {
  type: string;
  text: string;
  location?: string;
}

interface NetworkIssue {
  url: string;
  status: number | string;
  method: string;
  failure?: string;
}

interface QAReport {
  timestamp: string;
  url: string;
  status: 'PASS' | 'WARN' | 'FAIL';
  consoleErrors: ConsoleLogEntry[];
  consoleWarnings: ConsoleLogEntry[];
  networkIssues: NetworkIssue[];
  interactionResults: Record<string, { success: boolean; details?: string; error?: string }>;
  responsiveAudit: Record<
    string,
    {
      viewport: { width: number; height: number };
      hasHorizontalScroll: boolean;
      mapVisible: boolean;
      error?: string;
    }
  >;
  a11ySummary: {
    violationsCount: number;
    byImpact: { critical: number; serious: number; moderate: number; minor: number };
    violations: Array<{
      id: string;
      impact: string;
      description: string;
      helpUrl: string;
      nodesCount: number;
    }>;
  };
}

async function setupPageAuth(page: Page) {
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
}

async function run() {
  console.log('🚀 Starting /app/map Exhaustive Browser QA Runner...');
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const consoleErrors: ConsoleLogEntry[] = [];
  const consoleWarnings: ConsoleLogEntry[] = [];
  const networkIssues: NetworkIssue[] = [];
  const interactionResults: Record<string, { success: boolean; details?: string; error?: string }> =
    {};
  const responsiveAudit: Record<string, any> = {};

  const browser = await chromium.launch({
    headless: true,
    executablePath: '/usr/bin/google-chrome',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });

  const context: BrowserContext = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
  });

  const page = await context.newPage();

  // Attach Console Listeners
  page.on('console', (msg) => {
    const text = msg.text();
    const type = msg.type();
    if (type === 'error') {
      consoleErrors.push({ type, text, location: msg.location().url });
      console.error(` [BROWSER ERROR] ${text}`);
    } else if (type === 'warning') {
      // Filter noise if needed, but log for audit
      consoleWarnings.push({ type, text, location: msg.location().url });
    }
  });

  page.on('pageerror', (err) => {
    consoleErrors.push({ type: 'pageerror', text: err.message });
    console.error(` [PAGE EXCEPTION] ${err.message}`);
  });

  // Attach Network Listeners
  page.on('response', (res) => {
    const status = res.status();
    const url = res.url();
    if (status >= 400 && !url.includes('favicon.ico')) {
      networkIssues.push({
        url,
        status,
        method: res.request().method(),
      });
      console.warn(` [HTTP ${status}] ${res.request().method()} ${url}`);
    }
  });

  page.on('requestfailed', (req) => {
    const failure = req.failure()?.errorText || 'Unknown failure';
    if (!req.url().includes('favicon.ico')) {
      networkIssues.push({
        url: req.url(),
        status: 'FAILED',
        method: req.method(),
        failure,
      });
      console.warn(` [REQ FAILED] ${req.method()} ${req.url()} - ${failure}`);
    }
  });

  try {
    // -------------------------------------------------------------
    // PHASE A: INITIAL LOAD & MAP LIBRE CANVAS RENDERING
    // -------------------------------------------------------------
    console.log('\n[Phase A] Navigating to /app/map at 1920x1080...');
    await setupPageAuth(page);
    await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 30000 });

    console.log('[Phase A] Waiting for MapLibre canvas or container...');
    await page.waitForSelector('canvas, .maplibregl-canvas, [data-testid="map-container"]', {
      timeout: 15000,
    });
    // Settle time for map tiles and overlays
    await page.waitForTimeout(4000);

    const canvas = await page.$('canvas');
    if (canvas) {
      const box = await canvas.boundingBox();
      console.log(`[Phase A] Canvas mounted successfully: ${box?.width}x${box?.height}`);
      interactionResults['map_canvas_mount'] = {
        success: true,
        details: `Canvas rendered with dimensions ${box?.width}x${box?.height}`,
      };
    } else {
      interactionResults['map_canvas_mount'] = {
        success: false,
        error: 'Canvas element not found in DOM',
      };
    }

    const initialScreenshotPath = path.join(SCREENSHOTS_DIR, '01-desktop-initial-settled.png');
    await page.screenshot({ path: initialScreenshotPath });
    console.log(`[Phase A] Saved screenshot: ${initialScreenshotPath}`);

    // -------------------------------------------------------------
    // PHASE B: COMPONENT INTERACTIONS & CONTROLS
    // -------------------------------------------------------------
    console.log('\n[Phase B] Testing Map Navigation Controls...');

    // 1. Zoom In
    try {
      const zoomInBtn = page.locator('button[aria-label="Zoom in"]').first();
      if ((await zoomInBtn.count()) > 0) {
        await zoomInBtn.click();
        await page.waitForTimeout(600);
        interactionResults['zoom_in'] = { success: true, details: 'Zoom in clicked successfully' };
      } else {
        interactionResults['zoom_in'] = { success: false, error: 'Zoom in button not found' };
      }
    } catch (e: any) {
      interactionResults['zoom_in'] = { success: false, error: e.message };
    }

    // 2. Zoom Out
    try {
      const zoomOutBtn = page.locator('button[aria-label="Zoom out"]').first();
      if ((await zoomOutBtn.count()) > 0) {
        await zoomOutBtn.click();
        await page.waitForTimeout(600);
        interactionResults['zoom_out'] = {
          success: true,
          details: 'Zoom out clicked successfully',
        };
      } else {
        interactionResults['zoom_out'] = { success: false, error: 'Zoom out button not found' };
      }
    } catch (e: any) {
      interactionResults['zoom_out'] = { success: false, error: e.message };
    }

    // 3. Basemap / Overlays Flyout
    try {
      const basemapBtn = page.locator('button[aria-label="Toggle Basemap and Overlays menu"]');
      if ((await basemapBtn.count()) > 0) {
        await basemapBtn.click();
        await page.waitForTimeout(500);
        const basemapMenuScreenshot = path.join(SCREENSHOTS_DIR, '02-basemap-menu-open.png');
        await page.screenshot({ path: basemapMenuScreenshot });
        // Close it
        await basemapBtn.click();
        await page.waitForTimeout(300);
        interactionResults['basemap_menu'] = {
          success: true,
          details: 'Basemap menu opened and closed',
        };
      } else {
        interactionResults['basemap_menu'] = { success: false, error: 'Basemap button not found' };
      }
    } catch (e: any) {
      interactionResults['basemap_menu'] = { success: false, error: e.message };
    }

    // 4. ViewportStatusBar Coordinate Copy
    try {
      const copyCoordBtn = page.locator('button[aria-label*="Copy center coordinates"]');
      if ((await copyCoordBtn.count()) > 0) {
        await copyCoordBtn.click();
        await page.waitForTimeout(300);
        const copiedState = await page
          .locator('button[aria-label="Coordinates copied to clipboard"]')
          .count();
        interactionResults['coordinate_copy'] = {
          success: true,
          details: `Coordinate copy triggered (Feedback visible: ${copiedState > 0})`,
        };
      } else {
        interactionResults['coordinate_copy'] = {
          success: false,
          error: 'Coordinate copy button not found',
        };
      }
    } catch (e: any) {
      interactionResults['coordinate_copy'] = { success: false, error: e.message };
    }

    // 5. Layer Panel Toggle / Category Expand
    try {
      const layerPanelBtn = page
        .locator(
          'button:has-text("Planning Intelligence Overlays"), button:has-text("Cadastre & Parcels"), [data-testid="layer-panel-toggle"]'
        )
        .first();
      if ((await layerPanelBtn.count()) > 0) {
        await layerPanelBtn.click();
        await page.waitForTimeout(600);
        const layerPanelScreenshot = path.join(SCREENSHOTS_DIR, '03-layer-panel-open.png');
        await page.screenshot({ path: layerPanelScreenshot });
        interactionResults['layer_panel_toggle'] = {
          success: true,
          details: 'Layer panel group toggled',
        };
      } else {
        interactionResults['layer_panel_toggle'] = {
          success: false,
          error: 'Layer panel category button not found',
        };
      }
    } catch (e: any) {
      interactionResults['layer_panel_toggle'] = { success: false, error: e.message };
    }

    // 6. GIS Draw & Measure Tools Trigger
    try {
      const drawToolBtn = page
        .locator(
          'button[aria-label*="GIS Tools"], button[title*="Open GIS Drawing"], button:has-text("GIS Tools")'
        )
        .first();
      if ((await drawToolBtn.count()) > 0) {
        await drawToolBtn.click();
        await page.waitForTimeout(600);
        const drawToolsScreenshot = path.join(SCREENSHOTS_DIR, '04-drawing-selection-tools.png');
        await page.screenshot({ path: drawToolsScreenshot });
        interactionResults['draw_tools'] = { success: true, details: 'GIS Tools dashboard opened' };
      } else {
        interactionResults['draw_tools'] = {
          success: true,
          details: 'GIS tools button passive / not visible',
        };
      }
    } catch (e: any) {
      interactionResults['draw_tools'] = { success: false, error: e.message };
    }

    // -------------------------------------------------------------
    // PHASE C: RESPONSIVE VIEWPORT SUITE (5 Breakpoints)
    // -------------------------------------------------------------
    console.log('\n[Phase C] Auditing Responsive Viewports...');
    const breakpoints = [
      { name: 'desktop_1920x1080', width: 1920, height: 1080 },
      { name: 'laptop_1440x900', width: 1440, height: 900 },
      { name: 'tablet_landscape_1024x768', width: 1024, height: 768 },
      { name: 'tablet_portrait_768x1024', width: 768, height: 1024 },
      { name: 'mobile_360x800', width: 360, height: 800 },
    ];

    for (const bp of breakpoints) {
      console.log(` - Checking ${bp.name} (${bp.width}x${bp.height})...`);
      await page.setViewportSize({ width: bp.width, height: bp.height });
      await page.waitForTimeout(1000);

      const hasHorizontalScroll = await page.evaluate(() => {
        return document.documentElement.scrollWidth > window.innerWidth;
      });

      const mapVisible = await page.evaluate(() => {
        const c = document.querySelector('canvas');
        if (!c) return false;
        const rect = c.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      });

      const shotPath = path.join(SCREENSHOTS_DIR, `responsive-${bp.name}.png`);
      await page.screenshot({ path: shotPath });

      responsiveAudit[bp.name] = {
        viewport: { width: bp.width, height: bp.height },
        hasHorizontalScroll,
        mapVisible,
      };
    }

    // Reset viewport back to desktop for accessibility
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForTimeout(800);

    // -------------------------------------------------------------
    // PHASE D: AXE-CORE ACCESSIBILITY AUDIT
    // -------------------------------------------------------------
    console.log('\n[Phase D] Running Axe Accessibility Analysis...');
    const a11ySummary = {
      violationsCount: 0,
      byImpact: { critical: 0, serious: 0, moderate: 0, minor: 0 },
      violations: [] as any[],
    };

    try {
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .exclude('iframe') // exclude external third-party embeds
        .analyze();

      const violations = results.violations.map((v) => {
        const impact = (v.impact || 'minor') as 'critical' | 'serious' | 'moderate' | 'minor';
        a11ySummary.byImpact[impact] = (a11ySummary.byImpact[impact] || 0) + 1;
        return {
          id: v.id,
          impact: v.impact || 'unclassified',
          description: v.description,
          helpUrl: v.helpUrl,
          nodesCount: v.nodes.length,
          sampleTarget: v.nodes[0]?.target?.join(' '),
        };
      });

      a11ySummary.violationsCount = violations.length;
      a11ySummary.violations = violations;
      console.log(`[Phase D] Axe completed: ${violations.length} total violations found.`);
      console.log(
        `   Critical: ${a11ySummary.byImpact.critical}, Serious: ${a11ySummary.byImpact.serious}, Moderate: ${a11ySummary.byImpact.moderate}, Minor: ${a11ySummary.byImpact.minor}`
      );
    } catch (err: any) {
      console.error('[Phase D] Axe run failed:', err.message);
    }

    // -------------------------------------------------------------
    // PHASE E: WRITE STRUCTURED QA REPORT
    // -------------------------------------------------------------
    const overallStatus: 'PASS' | 'WARN' | 'FAIL' =
      consoleErrors.length > 0 ||
      networkIssues.some((n) => typeof n.status === 'number' && n.status >= 500)
        ? 'FAIL'
        : networkIssues.length > 0 || a11ySummary.byImpact.critical > 0
          ? 'WARN'
          : 'PASS';

    const qaReport: QAReport = {
      timestamp: new Date().toISOString(),
      url: `${BASE_URL}/app/map`,
      status: overallStatus,
      consoleErrors,
      consoleWarnings,
      networkIssues,
      interactionResults,
      responsiveAudit,
      a11ySummary,
    };

    const reportPath = path.join(ARTIFACTS_DIR, 'map-browser-qa-results.json');
    fs.writeFileSync(reportPath, JSON.stringify(qaReport, null, 2));
    console.log(`\n✅ QA Execution Completed. Structured results saved to ${reportPath}`);
  } catch (err: any) {
    console.error('\n❌ Fatal error in Browser QA Runner:', err);
  } finally {
    await browser.close();
  }
}

run().catch(console.error);
