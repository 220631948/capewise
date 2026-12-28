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
    assert.equal(
      /Other third parties[\s\S]{0,80}>None</.test(privacySource),
      false,
      'PrivacyPage must not claim "Other third parties: None"'
    );
    for (const processor of ['Sentry', 'PayFast', 'Stripe', 'BigQuery', 'Resend']) {
      assert.ok(
        privacySource.includes(processor),
        `PrivacyPage Section 72 register must document ${processor}`
      );
    }
    assert.ok(
      privacySource.includes('Section 18(1)(d)') && privacySource.includes('Voluntary information'),
      'PrivacyPage must include POPIA Section 18 mandatory vs voluntary notices'
    );
    assert.ok(
      privacySource.includes('Section 11(3)') && privacySource.includes('Section 69'),
      'PrivacyPage must document POPIA right to object (Section 11(3) and Section 69)'
    );
    assert.ok(
      privacySource.includes('POPIAComplaints@inforegulator.org.za'),
      'PrivacyPage must include Information Regulator POPIA complaint contact details'
    );

    const paiaSource = readPageSource('PaiaPage');
    assert.ok(paiaSource.includes('Section 51'), 'PaiaPage must retain the PAIA Section 51 manual disclosure');
    assert.ok(paiaSource.includes('Section 10'), 'PaiaPage must document the PAIA Section 10 Guide');
    assert.ok(
      paiaSource.includes('Automatically Available') && paiaSource.includes('Available on Request'),
      'PaiaPage must include automatic and on-request record schedules'
    );
    assert.ok(
      paiaSource.includes('Applicable South African Legislation'),
      'PaiaPage must include applicable legislation'
    );
    assert.ok(
      paiaSource.includes('Information Security Measures'),
      'PaiaPage must include information security measures'
    );
    assert.ok(
      paiaSource.includes('Form 2') && paiaSource.includes('Form 3'),
      'PaiaPage must reference prescribed Form 2 and Form 3'
    );
    assert.ok(
      paiaSource.includes('Pre-Launch Draft'),
      'PaiaPage must retain pre-launch draft status notice'
    );
  });
});
