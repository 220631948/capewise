/**
 * ============================================================
 * FILE: scripts/qa/verify-public-conversion-truth.mjs
 * PURPOSE:
 *   Fail-closed CI guardrail preventing drift across CapeWise's public
 *   billing/checkout availability, municipal FY2026/27 post-SAPOA tariff
 *   claims, `/pricing` route registration, and `public/sitemap.xml`.
 *
 * RESPONSIBILITIES:
 *   - Verify `src/config/publicConversionTruth.ts` tariff constants stay
 *     synchronized with `COCT_POST_SAPOA_2026_27_FACTORS` in
 *     `src/services/municipalRatesService.ts`
 *   - Verify `PricingSection.tsx`, `SupportPage.tsx`, and `PilotInterestPage.tsx`
 *     consume the shared `publicConversionTruth` module
 *   - Verify `/pricing` is mounted in `src/App.tsx` and included alongside
 *     `/rates`, `/verify`, `/pilot`, and `/support` in `public/sitemap.xml`
 *   - Verify superseded FY2025 / `coctFY2025` / `AGENTS.md` references do not
 *     reappear in active landing components, valuation appeals, or `public/*.html`
 *
 * ARCHITECTURE ROLE:
 *   Wired into `package.json` (`qa:conversion-truth` and `gates`),
 *   `.github/workflows/ci.yml` (`jobs.security-compliance`), and `AGENTS.md`.
 *
 * KEY ELEMENTS:
 *   - verifyPublicConversionTruth(repoRoot): pure verifier returning `{ ok, violations }`
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url (built-in Node modules only)
 * ============================================================
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const DEFAULT_REPO_ROOT = resolve(dirname(__filename), '..', '..');

const LANDING_FILES = [
  'src/components/landing/FeatureCards.tsx',
  'src/components/landing/AppScreensExplorer.tsx',
  'src/components/landing/CustomerSolutionsSection.tsx',
  'src/components/landing/LiveMvpGisCard.tsx',
  'src/components/landing/PricingSection.tsx',
  'src/components/landing/SpatialWorkflowStrip.tsx',
  'src/components/landing/cinematic/SceneOverlays.tsx',
  'src/components/landing/heroInspectPoints.ts',
];

const CHECKOUT_TRUTH_CONSUMERS = [
  'src/components/landing/PricingSection.tsx',
  'src/pages/SupportPage.tsx',
  'src/pages/PilotInterestPage.tsx',
];

const SEO_HTML_FILES = [
  'public/municipal-rates-modelling-cape-town.html',
  'public/cadastral-mapping-cape-town.html',
  'public/property-intelligence-cape-town.html',
];

const REQUIRED_SITEMAP_PATHS = [
  '/pricing',
  '/rates',
  '/verify',
  '/pilot',
  '/support',
];

function stripTsComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

function stripHtmlComments(source) {
  return source.replace(/<!--[\s\S]*?-->/g, '');
}

function extractNumericConst(source, key) {
  const re = new RegExp(`\\b${key}\\s*:\\s*([0-9_]+(?:\\.[0-9_]+)?)`);
  const m = re.exec(source);
  if (!m) return null;
  return Number(m[1].replace(/_/g, ''));
}

export function verifyPublicConversionTruth(repoRoot = DEFAULT_REPO_ROOT) {
  const violations = [];

  const readRel = (rel) => {
    const abs = resolve(repoRoot, rel);
    if (!existsSync(abs)) {
      violations.push(`Missing required file: ${rel}`);
      return null;
    }
    return readFileSync(abs, 'utf8');
  };

  // 1. Verify shared truth module tariff constants match municipalRatesService.ts
  const truthSrc = readRel('src/config/publicConversionTruth.ts');
  const ratesSrc = readRel('src/services/municipalRatesService.ts');

  if (truthSrc && ratesSrc) {
    const truthCode = stripTsComments(truthSrc);
    const ratesCode = stripTsComments(ratesSrc);

    const factorsMatch = /COCT_POST_SAPOA_2026_27_FACTORS[\s\S]*?\{([\s\S]*?)\}/m.exec(ratesCode);
    if (!factorsMatch) {
      violations.push('src/services/municipalRatesService.ts: missing COCT_POST_SAPOA_2026_27_FACTORS');
    } else {
      const ratesBlock = factorsMatch[1];
      const pairs = [
        ['residentialRateFactor', 'residential'],
        ['commercialRateFactor', 'commercial'],
        ['residentialExemptionZar', 'residentialExemptionZar'],
        ['residentialExemptionCapZar', 'residentialExemptionCapZar'],
      ];
      for (const [truthKey, ratesKey] of pairs) {
        const truthVal = extractNumericConst(truthCode, truthKey);
        const ratesVal = extractNumericConst(ratesBlock, ratesKey);
        if (truthVal === null || ratesVal === null || truthVal !== ratesVal) {
          violations.push(
            `Tariff constant drift for ${truthKey}: publicConversionTruth.ts=${truthVal} vs municipalRatesService.ts(${ratesKey})=${ratesVal}`
          );
        }
      }
    }

    if (!/\bPUBLIC_CHECKOUT_MODE\b/.test(truthCode) || !/\bONLINE_CHECKOUT_LIVE\b/.test(truthCode)) {
      violations.push('src/config/publicConversionTruth.ts: must export ONLINE_CHECKOUT_LIVE and PUBLIC_CHECKOUT_MODE');
    }
  }

  // 2. Verify checkout-availability surfaces import from publicConversionTruth
  for (const rel of CHECKOUT_TRUTH_CONSUMERS) {
    const src = readRel(rel);
    if (!src) continue;
    const code = stripTsComments(src);
    if (!code.includes('publicConversionTruth')) {
      violations.push(`${rel}: must import checkout/tariff truth from @/config/publicConversionTruth`);
    }
  }

  // 3. Verify /pricing route and canonical metadata
  const appSrc = readRel('src/App.tsx');
  if (appSrc && !/path=["']\/pricing["']/.test(appSrc)) {
    violations.push('src/App.tsx: missing public Route for path="/pricing"');
  }
  const pricingPageSrc = readRel('src/pages/PricingPage.tsx');
  if (pricingPageSrc && !pricingPageSrc.includes('https://capewise.co.za/pricing')) {
    violations.push('src/pages/PricingPage.tsx: missing canonical URL https://capewise.co.za/pricing');
  }

  // 4. Verify public/sitemap.xml lists required public conversion routes
  const sitemapSrc = readRel('public/sitemap.xml');
  if (sitemapSrc) {
    for (const path of REQUIRED_SITEMAP_PATHS) {
      const expectedLoc = `<loc>https://capewise.co.za${path}</loc>`;
      if (!sitemapSrc.includes(expectedLoc)) {
        violations.push(`public/sitemap.xml: missing ${expectedLoc}`);
      }
    }
  }

  // 5. Verify landing components and valuation appeals do not reference superseded FY2025 schedules
  for (const rel of LANDING_FILES) {
    const src = readRel(rel);
    if (!src) continue;
    const code = stripTsComments(src);
    if (/\bFY2025\b|coctFY2025|COCT_FY2025/.test(code)) {
      violations.push(`${rel}: superseded FY2025 tariff reference found in active landing code`);
    }
  }

  for (const rel of ['src/services/valuationAppealService.ts', 'src/pages/app/ValuationAppealsPage.tsx']) {
    const src = readRel(rel);
    if (!src) continue;
    const code = stripTsComments(src);
    if (/\bFY2025\b|coctFY2025|COCT_FY2025/.test(code)) {
      violations.push(`${rel}: superseded FY2025 tariff reference found in valuation appeals module`);
    }
  }

  // 6. Verify static HTML files under public/ have no FY2025, coctFY2025, or AGENTS.md leaks
  const publicDir = resolve(repoRoot, 'public');
  if (existsSync(publicDir)) {
    const htmlFiles = readdirSync(publicDir)
      .filter((name) => name.endsWith('.html'))
      .map((name) => `public/${name}`);

    for (const rel of htmlFiles) {
      const content = readFileSync(join(repoRoot, rel), 'utf8');
      const visible = stripHtmlComments(content);
      if (/\bFY2025\b|coctFY2025/i.test(visible)) {
        violations.push(`${rel}: superseded FY2025 / coctFY2025 reference found in static HTML`);
      }
      if (/\bAGENTS\.md\b/i.test(visible)) {
        violations.push(`${rel}: internal AGENTS.md governance reference found in static HTML`);
      }
    }
  }

  for (const rel of SEO_HTML_FILES) {
    const src = readRel(rel);
    if (!src) continue;
    if (!src.includes('FY2026/27')) {
      violations.push(`${rel}: expected FY2026/27 post-SAPOA tariff reference`);
    }
  }

  return { ok: violations.length === 0, violations };
}

const isMain = process.argv[1] && resolve(process.argv[1]) === __filename;
if (isMain) {
  const result = verifyPublicConversionTruth(DEFAULT_REPO_ROOT);
  if (result.ok) {
    console.log('PASS - public conversion truth, FY2026/27 tariff alignment, /pricing route, and sitemap verified.');
    process.exit(0);
  }
  console.error(`FAIL - ${result.violations.length} public conversion truth drift issue(s) found:\n`);
  for (const v of result.violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}
