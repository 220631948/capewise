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

    for (const route of PUBLIC_TRANSPARENCY_ROUTES) {
      assert.ok(
        appSource.includes(`path="${route}"`),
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

    const activeWorkspaceApis = [
      'Google Meet',
      'Gmail',
      'People/Contacts',
      'Chat',
      'Drive',
      'Docs',
      'Sheets',
      'Slides',
      'Calendar',
      'Tasks',
      'Forms',
      'Keep',
    ];
    for (const apiName of activeWorkspaceApis) {
      assert.ok(
        privacySource.includes(apiName),
        `PrivacyPage must disclose active Google Workspace API: ${apiName}`
      );
      assert.ok(
        paiaSource.includes(apiName),
        `PaiaPage must disclose active Google Workspace API: ${apiName}`
      );
    }
    assert.ok(
      privacySource.includes('third-party contact'),
      'PrivacyPage must disclose third-party contact processing'
    );
    assert.ok(
      paiaSource.includes('third-party contact'),
      'PaiaPage must disclose third-party contact processing'
    );
  });
});
