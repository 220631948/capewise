/**
 * ============================================================
 * FILE: src/components/planning/__tests__/SsruEligibilityCard.unit.test.tsx
 * PURPOSE:
 *   Unit and interactive DOM tests for the shared SsruEligibilityCard component.
 *
 * RESPONSIBILITIES:
 *   - Verify SR1, SR2, and GR2 erven render SSRU unit caps, coverage ceiling,
 *     0.0m boundary fire-wall notes, DC rebate indicator, and CoCT disclaimer
 *   - Verify non-residential zones (e.g. GB1) render a clear non-applicable state
 *   - Verify OPW_DESC-derived parking hints are labeled honestly without claiming
 *     verified PT2 exemption
 *   - Verify toggling between Standard, PT1, and PT2 updates required parking bays
 *     and displays an explicit unverified-override notice
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/server, react-dom/client
 *   - @/components/planning/SsruEligibilityCard
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created SSR and interactive JSDOM tests for SsruEligibilityCard.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import { SsruEligibilityCard } from '@/components/planning/SsruEligibilityCard';

let activeDom: JSDOM | null = null;

afterEach(() => {
  if (activeDom) {
    activeDom.window.close();
    activeDom = null;
  }
});

describe('SsruEligibilityCard (SSR)', () => {
  it('renders SR1, SR2, and GR2 eligibility details with statutory disclaimer', () => {
    const sr2Html = renderToStaticMarkup(
      React.createElement(SsruEligibilityCard, {
        zoningCode: 'SR2',
        erfAreaSqm: 380,
        erfLabel: 'Erf 8812',
      }),
    );
    assert.ok(sr2Html.includes('SSRU Eligible'));
    assert.ok(sr2Html.includes('12 units'));
    assert.ok(sr2Html.includes('80%'));
    assert.ok(sr2Html.includes('0.0m Boundary Fire-Wall Triggered'));
    assert.ok(sr2Html.includes('Indicative DC Rebate Eligible'));
    assert.ok(sr2Html.includes('Default fail-closed (Standard)'));
    assert.ok(sr2Html.includes('City of Cape Town'));

    const gr2Html = renderToStaticMarkup(
      React.createElement(SsruEligibilityCard, {
        zoningCode: 'GR2',
        erfAreaSqm: 500,
      }),
    );
    assert.ok(gr2Html.includes('10 units'));
    assert.ok(gr2Html.includes('60%'));
  });

  it('renders clear non-applicable state for non-residential zones (GB1)', () => {
    const gb1Html = renderToStaticMarkup(
      React.createElement(SsruEligibilityCard, {
        zoningCode: 'GB1',
        erfAreaSqm: 750,
      }),
    );
    assert.ok(gb1Html.includes('Not Applicable (GB1)'));
    assert.ok(!gb1Html.includes('SSRU Eligible'));
    assert.ok(gb1Html.includes('City of Cape Town'));
  });

  it('labels OPW_DESC-derived PT2 hints honestly without claiming verified exemption', () => {
    const pt2Html = renderToStaticMarkup(
      React.createElement(SsruEligibilityCard, {
        zoningCode: 'SR1',
        erfAreaSqm: 700,
        opwDesc: 'Heritage Overlay; PT2 Public Transport Area',
      }),
    );
    assert.ok(pt2Html.includes('Derived from OPW_DESC overlay'));
    assert.ok(pt2Html.includes('0.00 bays/unit'));
    assert.ok(pt2Html.includes('not a live GIS-verified PT1/PT2 exemption'));
  });
});

describe('SsruEligibilityCard (interactive parking toggle)', () => {
  it('updates required bays and displays explicit unverified-override notice when toggling Standard -> PT1 -> PT2', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/',
    });
    activeDom = dom;

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevNode = globalThis.Node;
    const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'HTMLElement', { value: dom.window.HTMLElement, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'Node', { value: dom.window.Node, configurable: true, writable: true });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const { act } = await import('react');

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(SsruEligibilityCard, {
            zoningCode: 'SR2',
            erfAreaSqm: 400,
          }),
        );
      });

      // Default Standard: 12 SSRU units -> 12 bays
      assert.ok(container.textContent?.includes('12 bays'));
      assert.ok(container.textContent?.includes('Default fail-closed (Standard)'));

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const pt1Btn = buttons.find((b) => b.textContent?.includes('PT1'));
      const pt2Btn = buttons.find((b) => b.textContent?.includes('PT2'));
      assert.ok(pt1Btn && pt2Btn, 'Expected PT1 and PT2 toggle buttons');

      // Toggle to PT1 -> 6 bays + unverified-override notice
      await act(async () => {
        pt1Btn.click();
      });
      assert.ok(container.textContent?.includes('6 bays'));
      assert.ok(container.textContent?.includes('User-selected override (unverified)'));
      assert.ok(container.textContent?.includes('Manual PT1 assumption active'));

      // Toggle to PT2 -> 0 bays + unverified-override notice
      await act(async () => {
        pt2Btn.click();
      });
      assert.ok(container.textContent?.includes('0 bays'));
      assert.ok(container.textContent?.includes('User-selected override (unverified)'));
      assert.ok(container.textContent?.includes('Manual PT2 assumption active'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'HTMLElement', { value: prevHTMLElement, configurable: true, writable: true });
      Object.defineProperty(globalThis, 'Node', { value: prevNode, configurable: true, writable: true });
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  });
});
