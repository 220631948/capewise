/**
 * ============================================================
 * FILE: src/components/legal/__tests__/ConsentCheckboxes.unit.test.tsx
 * PURPOSE:
 *   Unit tests for shared LegalConsentCheckbox and MarketingOptInCheckbox
 *   components verifying legal links (/terms, /privacy, /terms#refunds),
 *   unchecked default for POPIA Section 69 marketing opt-in, accessible
 *   >= 44px touch target classes, and controlled state toggling.
 *
 * RESPONSIBILITIES:
 *   - Verify LegalConsentCheckbox renders links to /terms, /privacy, and
 *     optional /terms#refunds disclosure.
 *   - Verify MarketingOptInCheckbox defaults to unchecked and links to /privacy.
 *   - Verify both controls maintain >= 44px touch target wrappers and toggle
 *     cleanly via user clicks.
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite for src/components/legal/*.
 *
 * KEY ELEMENTS:
 *   - LegalConsentCheckbox, MarketingOptInCheckbox
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *
 * DATA FLOW:
 *   Input: component props and simulated checkbox clicks
 *   Output: TAP assertions on rendered DOM, links, aria attributes, callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit tests for shared legal and marketing checkboxes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { LegalConsentCheckbox } from '@/components/legal/LegalConsentCheckbox';
import { MarketingOptInCheckbox } from '@/components/legal/MarketingOptInCheckbox';

async function withDom(fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn({ dom, container });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Shared legal & marketing consent checkboxes', () => {
  it('LegalConsentCheckbox renders /terms, /privacy, and refund terms links with 44px touch target', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      let checkedState = false;

      await act(async () => {
        root.render(
          React.createElement(LegalConsentCheckbox, {
            id: 'test-legal',
            checked: checkedState,
            onCheckedChange: (next) => {
              checkedState = next;
            },
            includeRefundDisclosure: true,
            variant: 'surface',
          }),
        );
      });

      const checkbox = container.querySelector('#test-legal') as HTMLInputElement | null;
      assert.ok(checkbox, 'checkbox input must render');
      assert.equal(checkbox.checked, false);
      assert.equal(checkbox.getAttribute('aria-required'), 'true');

      const touchWrapper = checkbox.parentElement;
      assert.ok(
        touchWrapper?.className.includes('min-h-[44px]') &&
          touchWrapper?.className.includes('min-w-[44px]'),
        'checkbox wrapper must provide at least 44x44px touch target',
      );

      const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
      assert.ok(hrefs.includes('/terms'), 'must link to /terms');
      assert.ok(hrefs.includes('/privacy'), 'must link to /privacy');
      assert.ok(hrefs.includes('/terms#refunds'), 'paid flows must link to /terms#refunds');

      await act(async () => {
        checkbox.click();
      });
      assert.equal(checkedState, true, 'clicking checkbox must invoke onCheckedChange(true)');

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('MarketingOptInCheckbox defaults to unchecked and links to /privacy with POPIA Section 69 notice', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      let optedIn = false;

      await act(async () => {
        root.render(
          React.createElement(MarketingOptInCheckbox, {
            id: 'test-marketing',
            onCheckedChange: (next) => {
              optedIn = next;
            },
          }),
        );
      });

      const checkbox = container.querySelector('#test-marketing') as HTMLInputElement | null;
      assert.ok(checkbox, 'marketing checkbox must render');
      assert.equal(checkbox.checked, false, 'POPIA Section 69 opt-in must default to unchecked');
      assert.match(container.textContent || '', /POPIA Section 69/i);

      const hrefs = Array.from(container.querySelectorAll('a')).map((a) => a.getAttribute('href'));
      assert.ok(hrefs.includes('/privacy'), 'marketing opt-in must link to /privacy');

      await act(async () => {
        checkbox.click();
      });
      assert.equal(optedIn, true);

      await act(async () => {
        root.unmount();
      });
    });
  });
});
