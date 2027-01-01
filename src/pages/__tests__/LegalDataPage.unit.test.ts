/**
 * ============================================================================
 * FILE: src/pages/__tests__/LegalDataPage.unit.test.ts
 * PURPOSE:
 *   Unit tests for the legal and data transparency surfaces mounted on this
 *   branch. Verifies real public components, routes, and statutory disclosures
 *   without importing the unmerged LegalDataPage candidate from another branch.
 *
 * RESPONSIBILITIES:
 *   - Verify public legal/data page modules export usable components
 *   - Verify the five public transparency routes remain mounted
 *   - Verify POPIA and PAIA disclosures remain in their owning pages
 * ============================================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PaiaPage } from '../PaiaPage';
import { PrivacyPage } from '../PrivacyPage';
import { SourcesPage } from '../SourcesPage';
import { TermsPage } from '../TermsPage';
import { PUBLIC_TOOL_ROUTE_TABLE } from '../../config/appRouteTable';

const PUBLIC_COMPONENTS = {
  PaiaPage,
  PrivacyPage,
  SourcesPage,
  TermsPage,
};

const PUBLIC_TRANSPARENCY_ROUTES = ['/sources', '/rates', '/privacy', '/paia', '/terms'];

function readPageSource(pageName: string): string {
  return readFileSync(new URL(`../${pageName}.tsx`, import.meta.url), 'utf8');
}

describe('Legal & data transparency surface invariants', () => {
  it('exports the public legal and data components implemented on this branch', () => {
    for (const [name, component] of Object.entries(PUBLIC_COMPONENTS)) {
      assert.equal(typeof component, 'function', `${name} must be a React functional component`);
    }
  });

  it('mounts all five public transparency routes', () => {
    const appSource = readFileSync(new URL('../../App.tsx', import.meta.url), 'utf8');
    const declarativePublicToolPaths = new Set(PUBLIC_TOOL_ROUTE_TABLE.map((entry) => entry.fullPath));
    const mountsPublicToolTable = appSource.includes('PUBLIC_TOOL_ROUTE_TABLE.map(');
    const componentsStart = appSource.indexOf('const PUBLIC_TOOL_COMPONENTS');
    const componentsEnd = componentsStart !== -1 ? appSource.indexOf('};', componentsStart) : -1;
    const publicComponentsBlock =
      componentsStart !== -1 && componentsEnd !== -1
        ? appSource.slice(componentsStart, componentsEnd)
        : '';

    for (const route of PUBLIC_TRANSPARENCY_ROUTES) {
      const routeKey = route.replace(/^\//, '');
      const mountedDirectly = appSource.includes(`path="${route}"`);
      const mountedDeclaratively =
        mountsPublicToolTable &&
        declarativePublicToolPaths.has(route) &&
        (publicComponentsBlock.includes(`${routeKey}:`) ||
          publicComponentsBlock.includes(`'${routeKey}':`));

      assert.ok(
        mountedDirectly || mountedDeclaratively,
        `App.tsx must mount ${route} in the public route surface`
      );
    }
  });

  it('keeps statutory privacy and access-to-information disclosures in their owning pages', () => {
    const privacySource = readPageSource('PrivacyPage');
    assert.ok(privacySource.includes('Section 72'), 'PrivacyPage must retain the POPIA Section 72 disclosure');
    assert.ok(
      privacySource.includes('Information Regulator'),
      'PrivacyPage must retain Information Regulator guidance'
    );

    const paiaSource = readPageSource('PaiaPage');
    assert.ok(paiaSource.includes('Section 51'), 'PaiaPage must retain the PAIA Section 51 manual disclosure');
  });

  it('discloses all thirteen POPIA Section 72 processors and removes contradictory non-sharing copy', () => {
    const privacySource = readPageSource('PrivacyPage');
    for (const processor of [
      'Azure App Service &amp; Blob Storage',
      'Firebase Authentication',
      'Cloud Firestore',
      'Google Gemini API',
      'Algolia Search',
      'Google Analytics (GA4)',
      'Resend',
      'Stripe',
      'PayFast',
      'OpenCage',
      'OpenStreetMap Nominatim',
      'Google Meet',
      'Google Maps Platform (Places, Address Validation, and Routes)',
    ]) {
      assert.ok(
        privacySource.includes(processor),
        `PrivacyPage POPIA Section 72 register must include ${processor}`
      );
    }

    assert.equal(
      privacySource.includes('Other third parties'),
      false,
      'PrivacyPage must replace the inaccurate Other third parties: None row'
    );
    assert.equal(
      privacySource.includes('not shared with third parties'),
      false,
      'PrivacyPage must remove the inaccurate parcel query non-sharing claim'
    );

    const paiaSource = readPageSource('PaiaPage');
    assert.ok(paiaSource.includes('to="/privacy"'), 'PaiaPage must link to /privacy');
    for (const category of ['Commercial Checkout', 'Transactional Email', 'Geocoding', 'Workspace Integrations']) {
      assert.ok(
        paiaSource.includes(category),
        `PaiaPage must disclose ${category} record category`
      );
    }

    assert.ok(
      privacySource.includes('Google Meet'),
      'PrivacyPage must disclose incremental Google Meet OAuth usage'
    );
    assert.ok(
      privacySource.includes('revoked on sign-out'),
      'PrivacyPage must disclose Google Meet token revocation on sign-out'
    );
    assert.ok(
      paiaSource.includes('Google Meet'),
      'PaiaPage must disclose incremental Google Meet OAuth usage'
    );
    assert.ok(
      paiaSource.includes('revoked on sign-out'),
      'PaiaPage must disclose Google Meet token revocation on sign-out'
    );
  });
});
