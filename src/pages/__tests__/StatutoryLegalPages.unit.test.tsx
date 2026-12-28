/**
 * ============================================================
 * FILE: src/pages/__tests__/StatutoryLegalPages.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests for PrivacyPage (/privacy), PaiaPage (/paia), and
 *   TermsPage (/terms) verifying centralized statutory configuration,
 *   removal of pre-launch draft banners when configured, complete POPIA
 *   Section 18/72 disclosures, PAIA Section 51(1) sections + Form 2/3/fees,
 *   and ECTA Section 43(1)/44 disclosures.
 *
 * RESPONSIBILITIES:
 *   - Verify PrivacyPage renders Responsible Party, CIPC, physical address,
 *     Information Officer, mandatory/voluntary notice, right to object,
 *     Information Regulator contacts, and Sentry/PayFast/Stripe/BigQuery/Resend
 *     without the contradictory "Other third parties: None" row
 *   - Verify PaiaPage removes pre-launch draft notice when statutoryConfig is valid
 *     and renders Section 10 Guide, automatic vs on-request record schedules,
 *     applicable legislation, security measures, Form 2, Form 3, and fees
 *   - Verify TermsPage removes pre-launch draft notice when statutoryConfig is valid
 *     and renders ECTA Section 43(1) supplier particulars, domicilium, payment
 *     security, and Section 44 cooling-off/refund terms
 *   - Verify unconfigured state never displays fake CIPC/VAT numbers
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered by npm run test:all / npm run test:discover.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { PrivacyPage } from '@/pages/PrivacyPage';
import { PaiaPage } from '@/pages/PaiaPage';
import { TermsPage } from '@/pages/TermsPage';
import { getStatutoryLegalConfig } from '@/config/statutoryLegalConfig';

const CONFIGURED_LEGAL = getStatutoryLegalConfig({
  VITE_STATUTORY_ENTITY_NAME: 'CapeWise Intelligence (Pty) Ltd',
  VITE_STATUTORY_CIPC_NUMBER: '2025/123456/07',
  VITE_STATUTORY_PHYSICAL_ADDRESS: '12 Bree Street, Cape Town, 8001, South Africa',
  VITE_STATUTORY_INFO_OFFICER_NAME: 'Information Officer',
  VITE_STATUTORY_INFO_OFFICER_EMAIL: 'privacy@capewise.co.za',
  VITE_STATUTORY_VAT_NUMBER: '4123456789',
});

const UNCONFIGURED_LEGAL = getStatutoryLegalConfig({});

async function renderInDom(
  element: React.ReactElement,
  fn: (ctx: { container: HTMLElement; text: string }) => void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(MemoryRouter, null, element));
    });
    fn({ container, text: container.textContent || '' });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prevWindow;
    g.document = prevDocument;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Statutory legal pages (/privacy, /paia, /terms)', () => {
  it('PrivacyPage renders POPIA Section 18 particulars, Information Regulator contacts, and all active Section 72 processors without "Other third parties: None"', async () => {
    await renderInDom(
      React.createElement(PrivacyPage, { statutoryConfig: CONFIGURED_LEGAL }),
      ({ container, text }) => {
        assert.match(text, /CapeWise Intelligence \(Pty\) Ltd/);
        assert.match(text, /2025\/123456\/07/);
        assert.match(text, /12 Bree Street, Cape Town, 8001, South Africa/);
        assert.match(text, /privacy@capewise\.co\.za/);
        assert.match(text, /Mandatory vs\. Voluntary Information/i);
        assert.match(text, /Section 18\(1\)\(d\)/);
        assert.match(text, /object to the processing/i);
        assert.match(text, /Section 11\(3\)/);
        assert.match(text, /Section 69/);
        assert.match(text, /POPIAComplaints@inforegulator\.org\.za/);
        assert.match(text, /JD House, 27 Stiemens Street/);

        // All active Section 72 processors must be listed
        for (const processor of ['Sentry', 'PayFast', 'Stripe', 'Google BigQuery', 'Resend']) {
          assert.ok(text.includes(processor), `PrivacyPage must list ${processor} in Section 72 register`);
        }
        assert.strictEqual(
          text.includes('Other third parties'),
          false,
          'PrivacyPage must not render contradictory "Other third parties: None" row'
        );

        // All table headers must carry scope="col"
        const headers = Array.from(container.querySelectorAll('thead th'));
        assert.ok(headers.length >= 7);
        for (const th of headers) {
          assert.strictEqual(th.getAttribute('scope'), 'col');
        }
      }
    );
  });

  it('PaiaPage omits pre-launch draft banner when statutory config is valid and renders complete PAIA Section 51(1) sections', async () => {
    await renderInDom(
      React.createElement(PaiaPage, { statutoryConfig: CONFIGURED_LEGAL }),
      ({ container, text }) => {
        assert.strictEqual(
          container.querySelector('[role="note"]'),
          null,
          'PaiaPage must not show a draft/pending banner when statutory config is valid'
        );
        assert.strictEqual(text.includes('Pre-Launch Draft'), false);
        assert.match(text, /CapeWise Intelligence \(Pty\) Ltd/);
        assert.match(text, /2025\/123456\/07/);
        assert.match(text, /Section 10 Guide/i);
        assert.match(text, /PAIAComplaints@inforegulator\.org\.za/);
        assert.match(text, /Records Automatically Available/i);
        assert.match(text, /Schedule of Records Available Only on Request/i);
        assert.match(text, /Applicable Legislation/i);
        assert.match(text, /Information Security Measures/i);
        assert.match(text, /Form 2/);
        assert.match(text, /Form 3/);
        assert.match(text, /Prescribed Fees/i);

        const headers = Array.from(container.querySelectorAll('thead th'));
        assert.strictEqual(headers.length, 3);
        for (const th of headers) {
          assert.strictEqual(th.getAttribute('scope'), 'col');
        }
      }
    );
  });

  it('TermsPage omits pre-launch draft banner when statutory config is valid and renders ECTA Section 43(1) and Section 44 disclosures', async () => {
    await renderInDom(
      React.createElement(TermsPage, { statutoryConfig: CONFIGURED_LEGAL }),
      ({ container, text }) => {
        assert.strictEqual(
          container.querySelector('[role="note"]'),
          null,
          'TermsPage must not show a draft/pending banner when statutory config is valid'
        );
        assert.strictEqual(text.includes('Pre-Launch Draft'), false);
        assert.match(text, /CapeWise Intelligence \(Pty\) Ltd/);
        assert.match(text, /2025\/123456\/07/);
        assert.match(text, /12 Bree Street, Cape Town, 8001, South Africa/);
        assert.match(text, /4123456789/);
        assert.match(text, /Domicilium Citandi et Executandi/i);
        assert.match(text, /PCI-DSS Level 1/i);
        assert.match(text, /VAT-Inclusive ZAR Pricing/i);
        assert.match(text, /Section 43\(2\)/);
        assert.match(text, /Section 44/);
        assert.match(text, /7 calendar days/i);
      }
    );
  });

  it('PaiaPage and TermsPage show configuration notice without fake CIPC or VAT numbers when env config is unset', async () => {
    await renderInDom(
      React.createElement(PaiaPage, { statutoryConfig: UNCONFIGURED_LEGAL }),
      ({ container, text }) => {
        assert.ok(container.querySelector('[role="note"]'), 'Unconfigured PaiaPage should render configuration notice');
        assert.strictEqual(text.includes('2025/123456/07'), false);
      }
    );
    await renderInDom(
      React.createElement(TermsPage, { statutoryConfig: UNCONFIGURED_LEGAL }),
      ({ container, text }) => {
        assert.ok(container.querySelector('[role="note"]'), 'Unconfigured TermsPage should render configuration notice');
        assert.strictEqual(text.includes('4123456789'), false);
      }
    );
  });
});
