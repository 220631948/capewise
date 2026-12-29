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
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { SUBPROCESSOR_REGISTER } from '../../config/subprocessorRegister';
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
    const privacyHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, { initialEntries: ['/privacy'] }, React.createElement(PrivacyPage))
    );
    assert.ok(privacyHtml.includes('Section 72'), 'PrivacyPage must retain the POPIA Section 72 disclosure');
    assert.ok(
      privacyHtml.includes('Information Regulator'),
      'PrivacyPage must retain Information Regulator guidance'
    );
    assert.ok(
      !privacyHtml.includes('Other third parties'),
      'PrivacyPage must not display the inaccurate Other third parties: None row'
    );
    assert.ok(
      !privacyHtml.includes('not shared with third parties'),
      'PrivacyPage must not claim searched parcel/address queries are never shared with third parties'
    );

    const paiaHtml = renderToStaticMarkup(
      React.createElement(MemoryRouter, { initialEntries: ['/paia'] }, React.createElement(PaiaPage))
    );
    assert.ok(paiaHtml.includes('Section 51'), 'PaiaPage must retain the PAIA Section 51 manual disclosure');
    assert.ok(
      paiaHtml.includes(`${SUBPROCESSOR_REGISTER.length} active processors`),
      'PaiaPage must summarize the total processor count from SUBPROCESSOR_REGISTER'
    );

    for (const processor of SUBPROCESSOR_REGISTER) {
      const escapedName = processor.name.replace(/&/g, '&amp;');
      assert.ok(
        privacyHtml.includes(escapedName),
        `PrivacyPage must render processor "${processor.name}" from SUBPROCESSOR_REGISTER`
      );
      assert.ok(
        paiaHtml.includes(escapedName),
        `PaiaPage must list processor "${processor.name}" from SUBPROCESSOR_REGISTER`
      );
    }
    for (const category of ['Commercial Checkout', 'Transactional Email', 'Geocoding', 'Workspace Integrations']) {
      assert.ok(
        paiaHtml.includes(category),
        `PaiaPage must disclose ${category} record category`
      );
    }
    assert.ok(paiaHtml.includes('href="/privacy"'), 'PaiaPage must link to /privacy');
  });
});
