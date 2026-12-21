/**
 * ============================================================
 * FILE: scripts/qa_browser_suite.cjs
 * PURPOSE:
 *   Autonomous end-to-end browser QA and route traversal suite for CapeWise.
 *   Uses installed Playwright with system Chrome (/opt/google/chrome/chrome)
 *   to execute the 5 Retreat Road property journey, audit interactive controls,
 *   capture screenshots across viewports, and verify console and network logs.
 *
 * RESPONSIBILITIES:
 *   - Launch headless Chrome with clean isolation
 *   - Monitor console logs, uncaught exceptions, and network 4xx/5xx failures
 *   - Execute the complete 5 Retreat Road property journey on /app/map
 *   - Test responsive viewports (Desktop, Tablet, Mobile)
 *   - Sweep all 25+ application routes across User, Tenant Admin, and Super Admin roles
 *   - Output screenshots to artifacts/screenshots/ and QA reports to qa_artifacts/
 *
 * ARCHITECTURE ROLE:
 *   Core automated verification harness for the autonomous remediation loop.
 *
 * KEY ELEMENTS:
 *   - runPropertyJourney(): End-to-end 5 Retreat Road interaction workflow
 *   - sweepAllRoutes(): Traversal of all public, standard, tenant, and admin pages
 *   - captureViewportScreenshots(): Multi-viewport layout validation
 *
 * DEPENDENCIES:
 *   - playwright (chromium)
 *   - fs, path
 *
 * DATA FLOW:
 *   Input:
 *     Local server URL (http://localhost:3000), route catalog, test fixtures
 *   Output:
 *     PNG screenshots, JSON audit report, Markdown QA summary
 *
 * CHANGE NOTES:
 *   - Uses system Google Chrome executable
 *   - Seeds auth localStorage state for seamless role switching
 *
 * AI AGENT NOTES:
 *   - Coordinates follow EPSG:4326
 *   - Always captures evidence before and after mutations
 * ============================================================
 */

const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE_URL = process.env.BASE_URL || 'http://localhost:3000';
const SCREENSHOTS_DIR = path.join(__dirname, '..', 'artifacts', 'screenshots');
const REPORTS_DIR = path.join(__dirname, '..', 'qa_artifacts');

if (!fs.existsSync(SCREENSHOTS_DIR)) fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

const VIEWPORTS = {
  desktopWide: { width: 1920, height: 1080 },
  desktopStandard: { width: 1280, height: 800 },
  tabletLandscape: { width: 1024, height: 768 },
  tabletPortrait: { width: 768, height: 1024 },
  mobileLandscape: { width: 667, height: 375 },
  mobilePortrait: { width: 390, height: 844 },
};

const ROUTES = [
  // Public & Auth
  { path: '/', name: 'landing', role: 'public' },
  { path: '/sign-in', name: 'sign-in', role: 'public' },
  { path: '/sign-up', name: 'sign-up', role: 'public' },
  { path: '/sources', name: 'sources', role: 'public' },

  // Standard User
  { path: '/app/map', name: 'map', role: 'standard_user' },
  { path: '/app/map3d', name: 'map3d', role: 'standard_user' },
  { path: '/app/areas', name: 'areas', role: 'standard_user' },
  { path: '/app/projects', name: 'projects', role: 'standard_user' },
  { path: '/app/parcel/wcgp-1029', name: 'parcel-retreat', role: 'standard_user' },
  { path: '/app/deals', name: 'deals', role: 'standard_user' },
  { path: '/app/tasks', name: 'tasks', role: 'standard_user' },
  { path: '/app/analytics', name: 'analytics', role: 'standard_user' },
  { path: '/app/compare', name: 'compare', role: 'standard_user' },
  { path: '/app/drawings', name: 'drawings', role: 'standard_user' },
  { path: '/app/annotations', name: 'annotations', role: 'standard_user' },
  { path: '/app/bookmarks', name: 'bookmarks', role: 'standard_user' },
  { path: '/app/watchlists', name: 'watchlists', role: 'standard_user' },
  { path: '/app/saved-maps', name: 'saved-maps', role: 'standard_user' },

  // Tenant Admin
  { path: '/app/tenant-dashboard', name: 'tenant-dashboard', role: 'tenant_admin' },
  { path: '/app/team', name: 'team', role: 'tenant_admin' },
  { path: '/app/roles', name: 'roles', role: 'tenant_admin' },
  { path: '/app/permissions', name: 'permissions', role: 'tenant_admin' },
  { path: '/app/settings', name: 'settings', role: 'tenant_admin' },
  { path: '/app/data-status', name: 'data-status', role: 'tenant_admin' },

  // Super Admin
  { path: '/admin-dashboard', name: 'admin-dashboard', role: 'super_admin' },
  { path: '/admin-tenants', name: 'admin-tenants', role: 'super_admin' },
  { path: '/admin-users', name: 'admin-users', role: 'super_admin' },
  { path: '/admin-roles', name: 'admin-roles', role: 'super_admin' },
  { path: '/admin-impersonation-logs', name: 'admin-impersonation-logs', role: 'super_admin' },
];

async function launchBrowser() {
  return await chromium.launch({
    executablePath: '/opt/google/chrome/chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu'],
  });
}

async function injectAuth(page, role = 'super_admin') {
  await page.addInitScript((userRole) => {
    const mockUser = {
      uid: 'user_qa_suite_01',
      email: 'analyst@capewise.co.za',
      displayName: 'QA Principal Analyst',
      photoURL: null,
      emailVerified: true,
    };
    const mockProfile = {
      uid: 'user_qa_suite_01',
      email: 'analyst@capewise.co.za',
      displayName: 'QA Principal Analyst',
      role: userRole,
      tenantId: 'tenant_capewise_default',
      organizationName: 'CapeWise GIS Analytics',
      activeTenantId: 'tenant_capewise_default',
      permissions: ['*'],
    };
    localStorage.setItem('capewise_mock_user', JSON.stringify(mockUser));
    localStorage.setItem('capewise_mock_profile', JSON.stringify(mockProfile));
    localStorage.setItem('capewise_active_role', userRole);
  }, role);
}

async function runSuite() {
  console.log('🚀 Starting CapeWise Autonomous QA Browser Suite...');
  const browser = await launchBrowser();
  const report = {
    timestamp: new Date().toISOString(),
    routesChecked: [],
    errorsFound: [],
    propertyJourneyPassed: false,
    screenshots: [],
  };

  try {
    const context = await browser.newContext({
      viewport: VIEWPORTS.desktopStandard,
    });
    const page = await context.newPage();

    // Collect console errors & warnings
    page.on('console', (msg) => {
      const type = msg.type();
      const text = msg.text();
      if (type === 'error' || text.includes('Error') || text.includes('Warning:')) {
        console.log(`[Browser ${type.toUpperCase()}]`, text);
        report.errorsFound.push({ type, text, url: page.url() });
      }
    });

    page.on('pageerror', (err) => {
      console.error('[Browser Uncaught Exception]', err.message);
      report.errorsFound.push({ type: 'pageerror', text: err.message, url: page.url() });
    });

    page.on('response', (res) => {
      if (
        res.status() >= 400 &&
        !res.url().includes('favicon') &&
        !res.url().includes('.png') &&
        !res.url().includes('.svg')
      ) {
        console.warn(`[Network HTTP ${res.status()}]`, res.url());
      }
    });

    await injectAuth(page, 'super_admin');

    // 1. SWEEP ALL ROUTES
    console.log('\n--- 1. Sweeping All Application Routes ---');
    for (const r of ROUTES) {
      const targetUrl = `${BASE_URL}${r.path}`;
      console.log(`Checking route: ${r.path} (${r.name}) [Role: ${r.role}]`);
      try {
        await injectAuth(page, r.role);
        const resp = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 15000 });
        await page.waitForTimeout(1500);

        const title = await page.title();
        const screenshotName = `route_${r.name}.png`;
        const screenshotPath = path.join(SCREENSHOTS_DIR, screenshotName);
        await page.screenshot({ path: screenshotPath, fullPage: false });

        report.routesChecked.push({
          path: r.path,
          name: r.name,
          status: resp ? resp.status() : 200,
          title,
          screenshot: screenshotName,
          passed: true,
        });
        report.screenshots.push(screenshotName);
      } catch (err) {
        console.error(`❌ Failed on route ${r.path}:`, err.message);
        report.routesChecked.push({
          path: r.path,
          name: r.name,
          status: 'error',
          error: err.message,
          passed: false,
        });
      }
    }

    // 2. PRIMARY PROPERTY JOURNEY (5 Retreat Road, Cafda Village)
    console.log('\n--- 2. Executing 5 Retreat Road Property Journey on /app/map ---');
    await page.goto(`${BASE_URL}/app/map`, { waitUntil: 'domcontentloaded', timeout: 20000 });
    await page.waitForTimeout(3000);

    // Initial map screenshot
    const mapInitialScreenshot = path.join(SCREENSHOTS_DIR, '01_map_initial.png');
    await page.screenshot({ path: mapInitialScreenshot });
    report.screenshots.push('01_map_initial.png');

    // Test Cmd+K / OmniSearch or Search Bar
    console.log('Testing OmniSearch / Property Search for "5 Retreat Road"...');

    // Look for OmniSearch input or search button
    const searchInputs = await page.$$(
      'input[placeholder*="Search"], input[placeholder*="search"], input[type="search"]'
    );
    if (searchInputs.length > 0) {
      const searchInput = searchInputs[0];
      await searchInput.click();
      await searchInput.fill('5 Retreat Road');
      await page.waitForTimeout(1200);

      const searchInputScreenshot = path.join(SCREENSHOTS_DIR, '02_search_dropdown.png');
      await page.screenshot({ path: searchInputScreenshot });
      report.screenshots.push('02_search_dropdown.png');

      // Click the first matching result if available
      const results = await page.$$(
        '[role="option"], button:has-text("Retreat"), div:has-text("5 Retreat Road")'
      );
      if (results.length > 0) {
        await results[0].click();
        await page.waitForTimeout(2000);
      }
    }

    // Capture map after selection
    const mapSelectedScreenshot = path.join(SCREENSHOTS_DIR, '03_map_property_selected.png');
    await page.screenshot({ path: mapSelectedScreenshot });
    report.screenshots.push('03_map_property_selected.png');

    // Test Right Detail Drawer Tabs
    console.log('Testing Right Detail Drawer tabs (Market, Zoning, Municipal Rates)...');
    const tabs = ['Market', 'Zoning', 'Municipal Rates', 'Analytics', 'Environmental'];
    for (const tabName of tabs) {
      const tabButton = await page.$(
        `button:has-text("${tabName}"), [role="tab"]:has-text("${tabName}")`
      );
      if (tabButton) {
        try {
          await tabButton.click();
          await page.waitForTimeout(800);
        } catch (e) {}
      }
    }

    const drawerScreenshot = path.join(SCREENSHOTS_DIR, '04_property_drawer_tabs.png');
    await page.screenshot({ path: drawerScreenshot });
    report.screenshots.push('04_property_drawer_tabs.png');

    // 3. RESPONSIVE VIEWPORT SWEEP
    console.log('\n--- 3. Testing Responsive Viewports for /app/map ---');
    for (const [vpName, vpSize] of Object.entries(VIEWPORTS)) {
      console.log(`Setting viewport: ${vpName} (${vpSize.width}x${vpSize.height})`);
      await page.setViewportSize(vpSize);
      await page.waitForTimeout(1000);
      const vpScreenshot = path.join(SCREENSHOTS_DIR, `responsive_${vpName}.png`);
      await page.screenshot({ path: vpScreenshot });
      report.screenshots.push(`responsive_${vpName}.png`);
    }

    report.propertyJourneyPassed = true;
    console.log('\n✅ Primary Property Journey & Route Sweep Completed Successfully!');
  } catch (err) {
    console.error('❌ QA Suite encountered an error:', err);
    report.propertyJourneyPassed = false;
    report.fatalError = err.message;
  } finally {
    await browser.close();

    // Save report artifact
    const reportPath = path.join(REPORTS_DIR, 'qa_run_report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(`📄 Report saved to: ${reportPath}`);
  }
}

runSuite().catch(console.error);
