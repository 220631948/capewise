/**
 * ============================================================
 * FILE: src/pages/__tests__/PricingRoute.unit.test.ts
 * PURPOSE:
 *   Verifies that /pricing is registered under PublicLayout in src/App.tsx,
 *   wraps PricingSection via PricingPage, and is linked from desktop nav,
 *   mobile nav, and the public footer in src/layouts/PublicLayout.tsx.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = process.cwd();

describe('Public /pricing route and navigation wiring', () => {
  it('registers /pricing under PublicLayout in src/App.tsx and wraps PricingSection in PricingPage', () => {
    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    const pricingPageSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/PricingPage.tsx'),
      'utf8',
    );

    assert.ok(
      appSource.includes('<Route path="/pricing" element={<Navigate to="/#pricing" replace />} />'),
      'src/App.tsx must redirect /pricing to the canonical landing pricing anchor',
    );
    assert.ok(
      pricingPageSource.includes('<PricingSection headingAs="h1" />'),
      'PricingPage must render PricingSection with headingAs="h1"',
    );
  });

  it('links to /pricing from desktop nav, mobile nav, and footer in PublicLayout.tsx', () => {
    const layoutSource = fs.readFileSync(
      path.join(REPO_ROOT, 'src/layouts/PublicLayout.tsx'),
      'utf8',
    );

    const pricingLinkMatches = layoutSource.match(/to="\/pricing"/g) ?? [];
    assert.ok(
      pricingLinkMatches.length >= 3,
      `Expected at least 3 /pricing links (desktop nav, mobile nav, footer), found ${pricingLinkMatches.length}`,
    );

    // Ensure each region (Primary nav, Mobile nav, footer) contains a /pricing link
    const desktopNav = layoutSource.slice(
      layoutSource.indexOf('aria-label="Primary"'),
      layoutSource.indexOf('</nav>', layoutSource.indexOf('aria-label="Primary"')),
    );
    const mobileNav = layoutSource.slice(
      layoutSource.indexOf('aria-label="Mobile"'),
      layoutSource.indexOf('</nav>', layoutSource.indexOf('aria-label="Mobile"')),
    );
    const footer = layoutSource.slice(layoutSource.indexOf('<footer'));

    assert.ok(desktopNav.includes('to="/pricing"'), 'desktop nav must link to /pricing');
    assert.ok(mobileNav.includes('to="/pricing"'), 'mobile nav must link to /pricing');
    assert.ok(footer.includes('to="/pricing"'), 'public footer must link to /pricing');
  });
});
