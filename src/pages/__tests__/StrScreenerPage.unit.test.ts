/**
 * ============================================================
 * FILE: src/pages/__tests__/StrScreenerPage.unit.test.ts
 * PURPOSE:
 *   SSR, JSDOM interactive, and guardrail unit tests for StrScreenerPage
 *   (/str-screener): FY2026/27 rates shock rendering, URL query prefill,
 *   on-blur valuation sanity check, live /api/commercial/lookup/erf handling
 *   (200, 404, 409, 503), and lazy CommercialSnapshotCheckoutModal launch.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { StrScreenerPage } from '@/pages/StrScreenerPage';
import { PublicParcelProvider, writeStoredPublicParcel } from '@/contexts/PublicParcelContext';
import {
  computeStrRatesShock,
  screenStrCompliance,
} from '@/services/permitwise/strComplianceScreener';
import { buildStrScreenerPdf } from '@/services/proformaExportService';
import { STATUTORY_DISCLAIMER } from '@/services/permitwise/dms2015RulesMatrix';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..');

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    Element: g.Element,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Element = dom.window.Element;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      g[k] = v;
    }
    dom.window.close();
  };

  return { dom, restore };
}

describe('StrScreenerPage Unit & Interactive Suite', () => {
  it('renders default R5,000,000 / 4-room SR1 scenario via SSR with exact rates shock and disclaimers', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(StrScreenerPage))
    );

    assert.ok(html.includes('Section 42(i) Consent Use'));
    assert.ok(html.includes('CoCT MPBL Item 21(c)'));
    assert.ok(html.includes('30,704') || html.includes('30\u00a0704'));
    assert.ok(html.includes('84,550') || html.includes('84\u00a0550'));
    assert.ok(html.includes('53,846') || html.includes('53\u00a0846'));
    assert.ok(html.includes('620,000') || html.includes('620\u00a0000'));
    assert.ok(html.includes('0% VAT'));
    assert.ok(html.includes(STATUTORY_DISCLAIMER));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
  });

  it('prefills compliant 2-bedroom resident B&B from URL query parameters', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/str-screener?val=3500000&rooms=2&resident=1&zone=SR1&erf=1234&suburb=Sea+Point',
          ],
        },
        React.createElement(StrScreenerPage)
      )
    );

    assert.ok(html.includes('Bed and breakfast establishment'));
    assert.ok(html.includes('CoCT MPBL Item 21(b)'));
    assert.ok(html.includes('6 paying guests'));
  });

  it('validates valuation onBlur and offers millions-shorthand quick-fix button', async () => {
    const { dom, restore } = setupJsdom('http://localhost/str-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, null, React.createElement(StrScreenerPage)));
      });

      const valInput = container.querySelector('#str-valuation-input') as HTMLInputElement;
      assert.ok(valInput, 'Valuation input must render');

      const setNativeValue = (el: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set;
        setter?.call(el, value);
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      };

      // Mid-typing negative value does not trigger role="alert" before blur
      await act(async () => {
        setNativeValue(valInput, '-100');
      });
      assert.strictEqual(container.querySelector('[role="alert"]'), null);

      // Blur triggers role="alert"
      await act(async () => {
        valInput.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
        valInput.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }));
      });
      assert.ok(container.querySelector('[role="alert"]'));

      // Shorthand "5" + blur shows "Did you mean R 5,000,000?"
      await act(async () => {
        setNativeValue(valInput, '5');
      });
      await act(async () => {
        valInput.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true }));
        valInput.dispatchEvent(new dom.window.FocusEvent('blur', { bubbles: false }));
      });

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const fixBtn = buttons.find((b) =>
        /Did you mean R\s+5[\s,]000[\s,]000\?/.test((b.textContent || '').replace(/\s+/g, ' '))
      );
      assert.ok(fixBtn, 'Must offer shorthand quick-fix button');

      await act(async () => {
        fixBtn.click();
      });
      assert.strictEqual(valInput.value, '5000000');
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('handles 409 suburb disambiguation, 200 resolution, 404, and 503 during live erf lookup and opens lazy Tier 2 checkout modal', async () => {
    const { dom, restore } = setupJsdom('http://localhost/str-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    const requestedUrls: string[] = [];
    let mode: '409_then_200' | '404' | '503' = '409_then_200';

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (mode === '404') {
        return new Response(JSON.stringify({ error: 'Not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === '503') {
        return new Response(JSON.stringify({ error: 'Service unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!url.includes('suburb=')) {
        return new Response(JSON.stringify({ suburbs: ['SEA POINT', 'CAMPS BAY'] }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          erfNumber: '1234',
          suburb: 'SEA POINT',
          zoning: 'GR2',
          extentM2: 650,
          address: '12 Beach Road, Sea Point',
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, null, React.createElement(StrScreenerPage)));
      });

      const erfInput = container.querySelector('#str-erf-input') as HTMLInputElement;
      const lookupBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes('Look Up Zoning')
      );
      assert.ok(erfInput && lookupBtn);

      const setNativeValue = (el: HTMLInputElement, value: string) => {
        const setter = Object.getOwnPropertyDescriptor(
          dom.window.HTMLInputElement.prototype,
          'value'
        )?.set;
        setter?.call(el, value);
        el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      };

      // 409 ambiguity -> suburb buttons render
      await act(async () => {
        setNativeValue(erfInput, '1234');
      });
      await act(async () => {
        lookupBtn.click();
      });

      const seaPointBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => (b.textContent || '').trim() === 'SEA POINT'
      );
      assert.ok(seaPointBtn, '409 response must render suburb disambiguation buttons');

      // Click SEA POINT -> 200 resolves GR2 and prefills erf/suburb
      await act(async () => {
        seaPointBtn.click();
      });
      const zoneSelect = container.querySelector('#str-zone-select') as HTMLSelectElement;
      assert.strictEqual(zoneSelect.value, 'GR2');
      assert.ok(
        (container.textContent || '').includes('Resolved Erf 1234'),
        'Resolved parcel banner must render'
      );

      // Click Tier 2 CTA -> lazy-loads CommercialSnapshotCheckoutModal with TIER_2_FEASIBILITY
      const ctaBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel)
      );
      assert.ok(ctaBtn, 'Tier 2 CTA button must render');

      await act(async () => {
        ctaBtn.click();
      });
      // Allow lazy chunk promise to flush
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      const modalText = dom.window.document.body.textContent || '';
      assert.ok(
        modalText.includes('1234') && modalText.includes('SEA POINT'),
        'Checkout modal must prefill looked-up erfNumber and suburb'
      );

      // 404 graceful error
      mode = '404';
      await act(async () => {
        lookupBtn.click();
      });
      assert.ok(
        (container.textContent || '').includes('No City of Cape Town parcel found'),
        '404 must render graceful not-found message'
      );

      // 503 graceful error
      mode = '503';
      await act(async () => {
        lookupBtn.click();
      });
      assert.ok(
        (container.textContent || '').includes('temporarily unavailable'),
        '503 must render graceful outage message'
      );

      assert.ok(requestedUrls.some((u) => u.startsWith('/api/commercial/lookup/erf')));
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('hydrates Erf, suburb, zoning, /rates handoff links, and Tier 2 checkout from street-address autocomplete', async () => {
    const { dom, restore } = setupJsdom('http://localhost/str-screener');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const prevFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('/api/commercial/lookup/address')) {
        return new Response(
          JSON.stringify({
            results: [
              {
                sg26Code: 'C01600070000123400000',
                erfNumber: '1234',
                suburb: 'SEA POINT',
                address: '12 Beach Road, Sea Point',
                zoning: 'GR2',
                extentM2: 650,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            erfNumber: '1234',
            suburb: 'SEA POINT',
            zoning: 'GR2',
            extentM2: 650,
            address: '12 Beach Road, Sea Point',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(React.createElement(MemoryRouter, null, React.createElement(StrScreenerPage)));
      });

      const addressInput = container.querySelector(
        '#str-street-address-input'
      ) as HTMLInputElement | null;
      assert.ok(addressInput, 'Street address autocomplete input must render on /str-screener');

      await act(async () => {
        setNativeValue(addressInput, '12 Beach');
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 360));
      });

      const option = container.querySelector('[role="option"]') as HTMLLIElement | null;
      assert.ok(option, 'Address autocomplete option must render');

      await act(async () => {
        option.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      assert.ok(
        requestedUrls.some((u) => u.includes('/api/commercial/lookup/address')),
        'Must call /api/commercial/lookup/address'
      );
      assert.ok(
        requestedUrls.some((u) => u.includes('/api/commercial/lookup/erf?erfNumber=1234&suburb=SEA+POINT')),
        'Must call /api/commercial/lookup/erf with selected erf and suburb'
      );

      const erfInput = container.querySelector('#str-erf-input') as HTMLInputElement;
      const suburbInput = container.querySelector('#str-suburb-input') as HTMLInputElement;
      const zoneSelect = container.querySelector('#str-zone-select') as HTMLSelectElement;
      assert.strictEqual(erfInput.value, '1234');
      assert.strictEqual(suburbInput.value, 'SEA POINT');
      assert.strictEqual(zoneSelect.value, 'GR2');

      // Update live valuation and verify both /rates links preserve live val, erf, and suburb
      const valInput = container.querySelector('#str-valuation-input') as HTMLInputElement;
      await act(async () => {
        setNativeValue(valInput, '6500000');
      });

      const openFullRatesLink = Array.from<Element>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Open Full Rates Calculator')
      );
      const footerRatesLink = Array.from<Element>(container.querySelectorAll('footer a')).find((a) =>
        (a.textContent || '').includes('Rates Calculator')
      );
      assert.strictEqual(
        openFullRatesLink?.getAttribute('href'),
        '/rates?val=6500000&erf=1234&suburb=SEA+POINT&sg26=C01600070000123400000'
      );
      assert.strictEqual(
        footerRatesLink?.getAttribute('href'),
        '/rates?val=6500000&erf=1234&suburb=SEA+POINT&sg26=C01600070000123400000'
      );

      // Verify Tier 2 checkout modal receives resolved erf & suburb
      const ctaBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel)
      );
      assert.ok(ctaBtn, 'Tier 2 CTA button must render');
      await act(async () => {
        ctaBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });
      const modalText = dom.window.document.body.textContent || '';
      assert.ok(
        modalText.includes('1234') && modalText.includes('SEA POINT'),
        'Tier 2 checkout modal must be prefilled with autocomplete-resolved parcel'
      );
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('generates STR summary PDF via lazy pdf-lib without window.print() and renders Export PDF beside Share Link', async () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(StrScreenerPage))
    );
    assert.ok(html.includes('Share Link'), 'Must render Share Link button');
    assert.ok(html.includes('Export PDF'), 'Must render Export PDF button beside Share Link');

    const compliance = screenStrCompliance({
      zoneCode: 'SR1',
      guestRooms: 4,
      residentOperator: true,
    });
    const ratesShock = computeStrRatesShock(5_000_000);

    const pdfBytes = await buildStrScreenerPdf({
      compliance,
      ratesShock,
      erfNumber: '1234',
      suburb: 'Sea Point',
      extentM2: 650,
      generatedAt: '2026-12-30T10:00:00.000Z',
    });

    assert.ok(pdfBytes instanceof Uint8Array);
    assert.ok(pdfBytes.byteLength > 1000, 'Generated STR summary PDF must be non-empty');
    assert.strictEqual(
      Buffer.from(pdfBytes.slice(0, 5)).toString('ascii'),
      '%PDF-',
      'Output must start with valid %PDF- header'
    );
  });

  it('enforces lazy checkout import, lazy PDF export, zero window.print(), zero hardcoded prices, and zero raw section symbols in StrScreenerPage.tsx', () => {
    const pageSrc = readFileSync(join(REPO_ROOT, 'src/pages/StrScreenerPage.tsx'), 'utf8');
    const codeOnly = pageSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/.*$/gm, '$1');
    assert.ok(
      pageSrc.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"),
      'StrScreenerPage must lazy-load CommercialSnapshotCheckoutModal'
    );
    assert.ok(
      !pageSrc.includes("from '@/components/commercial/CommercialSnapshotCheckoutModal'"),
      'StrScreenerPage must not statically import CommercialSnapshotCheckoutModal'
    );
    assert.doesNotMatch(
      codeOnly,
      /window\.print\s*\(/,
      'StrScreenerPage must not invoke window.print()'
    );
    assert.doesNotMatch(
      codeOnly,
      /^\s*import\s+(?!type\b)[\s\S]*?from\s+['"]pdf-lib['"]/m,
      'StrScreenerPage must not statically runtime-import pdf-lib'
    );
    assert.ok(!pageSrc.includes('R450') && !pageSrc.includes('R 450'), 'Must not hardcode R450');
    assert.ok(!pageSrc.includes('§'), 'Must not render raw section symbols');
  });

  it('renders street-address autocomplete, forwards live val/erf/suburb/sg26 on Rates Calculator links, and enforces URL-over-storage precedence', async () => {
    const { dom, restore } = setupJsdom('http://localhost/str-screener');
    const g = globalThis as Record<string, unknown>;
    const prevSessionStorage = g.sessionStorage;
    const prevFetch = globalThis.fetch;
    g.sessionStorage = dom.window.sessionStorage;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/commercial/lookup/erf')) {
        return new Response(
          JSON.stringify({
            erfNumber: '1234',
            suburb: 'SEA POINT',
            sg26Code: 'C01600070000123400000',
            zoning: 'GR2',
            extentM2: 650,
            address: '12 Beach Road, Sea Point',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      // Seed sessionStorage with stale parcel; explicit URL val/zone must win
      writeStoredPublicParcel({
        erf: '8888',
        suburb: 'STALE',
        sg26: 'C01600070000888800000',
        zoning: 'SR2',
        extentM2: 400,
        valuationZar: 2_000_000,
      });

      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/str-screener?val=6200000&zone=SR1'] },
            React.createElement(PublicParcelProvider, null, React.createElement(StrScreenerPage))
          )
        );
      });

      // URL val=6200000 and zone=SR1 override stale storage
      const valInput = container.querySelector('#str-valuation-input') as HTMLInputElement;
      const zoneSelect = container.querySelector('#str-zone-select') as HTMLSelectElement;
      assert.strictEqual(valInput.value, '6200000');
      assert.strictEqual(zoneSelect.value, 'SR1');

      // Street address autocomplete input must render
      assert.ok(
        container.querySelector('#str-street-address-input'),
        'Street address autocomplete input must render on /str-screener'
      );

      // Perform Erf lookup and verify "Open Full Rates Calculator" link carries live val + parcel
      const erfInput = container.querySelector('#str-erf-input') as HTMLInputElement;
      const lookupBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => (b.textContent || '').includes('Look Up Zoning'))!;

      await act(async () => {
        setNativeValue(erfInput, '1234');
      });
      await act(async () => {
        lookupBtn.click();
      });

      const ratesLink = Array.from<Element>(container.querySelectorAll('a')).find((a) =>
        (a.textContent || '').includes('Open Full Rates Calculator')
      ) as HTMLAnchorElement | undefined;
      assert.ok(ratesLink, 'Open Full Rates Calculator link must render');
      const href = ratesLink.getAttribute('href') || '';
      assert.ok(href.startsWith('/rates?'), 'Must point to /rates');
      assert.ok(href.includes('val=6200000'), 'Must carry live valuation');
      assert.ok(href.includes('erf=1234'), 'Must carry resolved erf');
      assert.ok(href.includes('suburb=SEA+POINT'), 'Must carry resolved suburb');
      assert.ok(href.includes('sg26=C01600070000123400000'), 'Must carry resolved sg26');
    } finally {
      globalThis.fetch = prevFetch;
      g.sessionStorage = prevSessionStorage;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
