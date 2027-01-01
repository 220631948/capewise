/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ServicesValuationsPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for scoped proxy error propagation in
 *   `queryCctValuationSuburbs`, `queryCctBuildingPlanApprovalTrend`,
 *   and `ServicesValuationsPage` error/partial-outage/empty/retry states.
 *
 * RESPONSIBILITIES:
 *   - Verify `queryCctValuationSuburbs` rejects on HTTP 502 and returns `[]` on healthy empty HTTP 200
 *   - Verify `queryCctBuildingPlanApprovalTrend` rejects when all years fail with HTTP 502 and
 *     returns mixed available/unavailable rows on partial outage
 *   - Verify `ServicesValuationsPage` renders both error cards and 44px Retry buttons on total outage
 *   - Verify `BuildingPlanApprovalsTrendPanel` renders available years, unavailable-year notice,
 *     and a working 44px Retry button on partial outage without claiming zero approvals
 *   - Verify `ValuationBandsPanel` renders its empty state on healthy zero-record HTTP 200 responses
 *   - Verify Retry buttons recover both panels when upstream becomes healthy
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover` protecting
 *   `/app/services/valuations` outage handling and retry recovery.
 *
 * KEY ELEMENTS:
 *   - Mocked globalThis.fetch for deterministic /api/proxy responses
 *   - jsdom + MemoryRouter + React 19 createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:module, jsdom, react, react-dom/client, react-router
 *   - @/source_connectors/cctOpenDataClient, @/pages/app/ServicesValuationsPage
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial unit test suite for valuation proxy error propagation and Retry recovery.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { JSDOM } from 'jsdom';

registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

import {
  queryCctBuildingPlanApprovalTrend,
  queryCctValuationSuburbs,
} from '@/source_connectors/cctOpenDataClient';
import { ApiError } from '@/lib/apiError';

const originalFetch = globalThis.fetch;
const originalApiBaseUrl = process.env.VITE_API_BASE_URL;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function getUpstreamUrl(input: RequestInfo | URL): string {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const parsed = new URL(raw, 'http://localhost:3000');
  return parsed.searchParams.get('url') ?? raw;
}

function extractYearFromUrl(upstreamUrl: string): number | null {
  const decoded = decodeURIComponent(upstreamUrl);
  const match = decoded.match(/timestamp '(\d{4})-01-01 00:00:00'/);
  return match ? Number(match[1]) : null;
}

describe('cctOpenDataClient valuation strict proxy error propagation', () => {
  beforeEach(() => {
    process.env.VITE_API_BASE_URL = 'http://localhost:3000';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalApiBaseUrl === undefined) {
      delete process.env.VITE_API_BASE_URL;
    } else {
      process.env.VITE_API_BASE_URL = originalApiBaseUrl;
    }
  });

  it('queryCctValuationSuburbs rejects with ApiError when /api/proxy returns HTTP 502', async () => {
    globalThis.fetch = (async () => jsonResponse({ error: 'Bad Gateway' }, 502)) as typeof fetch;

    await assert.rejects(
      () => queryCctValuationSuburbs(),
      (err: unknown) => {
        assert.ok(err instanceof ApiError, 'expected ApiError');
        assert.equal(err.status, 502);
        return true;
      },
    );
  });

  it('queryCctValuationSuburbs returns empty array on healthy HTTP 200 with zero records', async () => {
    globalThis.fetch = (async () => jsonResponse({ features: [] }, 200)) as typeof fetch;

    const records = await queryCctValuationSuburbs();
    assert.deepEqual(records, []);
  });

  it('queryCctBuildingPlanApprovalTrend rejects when every year returns HTTP 502', async () => {
    globalThis.fetch = (async () => jsonResponse({ error: 'Bad Gateway' }, 502)) as typeof fetch;

    await assert.rejects(
      () => queryCctBuildingPlanApprovalTrend(2024),
      (err: unknown) => {
        assert.ok(err instanceof ApiError, 'expected ApiError');
        assert.equal(err.status, 502);
        return true;
      },
    );
  });

  it('queryCctBuildingPlanApprovalTrend returns mixed available/unavailable rows on partial outage', async () => {
    const currentYear = new Date().getFullYear();
    const fromYear = currentYear - 2;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const year = extractYearFromUrl(getUpstreamUrl(input));
      if (year === fromYear) {
        return jsonResponse({ error: 'Bad Gateway' }, 502);
      }
      return jsonResponse({ count: 42 }, 200);
    }) as typeof fetch;

    const rows = await queryCctBuildingPlanApprovalTrend(fromYear);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows[0], { year: fromYear, approvalCount: null, available: false });
    assert.deepEqual(rows[1], { year: fromYear + 1, approvalCount: 42, available: true });
    assert.deepEqual(rows[2], { year: fromYear + 2, approvalCount: 42, available: true });
  });
});

interface DomHarness {
  doc: Document;
  mountPage: () => Promise<void>;
  unmount: () => Promise<void>;
  flush: () => Promise<void>;
  click: (el: Element | null) => Promise<void>;
}

async function withDom(
  fetchImpl: typeof fetch,
  fn: (h: DomHarness) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/services/valuations',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    HTMLFormElement: g.HTMLFormElement,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    localStorage: g.localStorage,
    fetch: g.fetch,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  class StubResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = StubResizeObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = StubResizeObserver;
  g.localStorage = dom.window.localStorage;
  g.fetch = fetchImpl;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>);

  const React = await import('react');
  const { act } = React;
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { ServicesValuationsPage } = await import('@/pages/app/ServicesValuationsPage');

  let root: ReturnType<typeof createRoot> | null = null;

  const flush = async () => {
    for (let i = 0; i < 4; i++) {
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });
    }
  };

  const mountPage = async () => {
    const container = dom.window.document.getElementById('app')!;
    root = createRoot(container);
    await act(async () => {
      root!.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/services/valuations'] },
          React.createElement(ServicesValuationsPage),
        ),
      );
    });
    await flush();
  };

  const unmount = async () => {
    if (root) {
      await act(async () => {
        root!.unmount();
      });
      root = null;
    }
  };

  const click = async (el: Element | null) => {
    assert.ok(el, 'expected clickable element');
    await act(async () => {
      el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
    });
    await flush();
  };

  try {
    await fn({ doc: dom.window.document, mountPage, unmount, flush, click });
  } finally {
    await unmount();
    dom.window.close();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.SVGElement = prev.SVGElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.NodeFilter = prev.NodeFilter;
    g.DocumentFragment = prev.DocumentFragment;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MutationObserver = prev.MutationObserver;
    g.ResizeObserver = prev.ResizeObserver;
    g.localStorage = prev.localStorage;
    g.fetch = prev.fetch;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
  }
}

describe('ServicesValuationsPage error propagation, partial outage, empty state, and Retry recovery', () => {
  beforeEach(() => {
    process.env.VITE_API_BASE_URL = 'http://localhost:3000';
  });

  afterEach(() => {
    if (originalApiBaseUrl === undefined) {
      delete process.env.VITE_API_BASE_URL;
    } else {
      process.env.VITE_API_BASE_URL = originalApiBaseUrl;
    }
  });

  it('shows both error cards with 44px Retry buttons on total HTTP 502 outage and recovers on Retry', async () => {
    let failUpstream = true;

    const mockFetch = (async (input: RequestInfo | URL) => {
      if (failUpstream) {
        return jsonResponse({ error: 'Bad Gateway' }, 502);
      }
      const upstream = getUpstreamUrl(input);
      if (upstream.includes('Valuations_Suburbs')) {
        return jsonResponse({
          features: [
            {
              attributes: {
                OBJECTID: 1,
                OFFICIAL_SUBURB: 'CLAREMONT',
                GV2025_VAL: 3500000,
                GV2022_VAL: 3000000,
                MED_LAND_EXTENT_m2: 650,
                NUM_RES_PROP: 1200,
              },
            },
          ],
        });
      }
      return jsonResponse({ count: 150 });
    }) as typeof fetch;

    await withDom(mockFetch, async ({ doc, mountPage, click }) => {
      await mountPage();

      const text = doc.body.textContent ?? '';
      assert.match(text, /Failed to load valuation-roll data/);
      assert.match(text, /Failed to load approvals trend/);
      assert.doesNotMatch(text, /No valued suburbs on roll/);
      assert.doesNotMatch(text, /No building-plan approvals are recorded by the source since 2014\./);

      const retryButtons = Array.from(doc.querySelectorAll('button')).filter(
        (btn) => btn.textContent?.trim() === 'Retry',
      );
      assert.equal(retryButtons.length, 2, 'expected two Retry buttons (one per panel)');
      for (const btn of retryButtons) {
        assert.match(btn.className, /min-h-\[44px\]/, 'Retry button must preserve 44px touch target');
      }

      // Recover upstream and click both Retry buttons
      failUpstream = false;
      await click(retryButtons[0]);
      await click(retryButtons[1]);

      const recoveredText = doc.body.textContent ?? '';
      assert.doesNotMatch(recoveredText, /Failed to load valuation-roll data/);
      assert.doesNotMatch(recoveredText, /Failed to load approvals trend/);
      assert.match(recoveredText, /Suburbs on roll/);
      assert.match(recoveredText, /Building-plan approvals per calendar year since 2014/);
    });
  });

  it('renders available bars, unavailable-year notice, and working Retry button on partial trend outage', async () => {
    let failYear2014And2015 = true;

    const mockFetch = (async (input: RequestInfo | URL) => {
      const upstream = getUpstreamUrl(input);
      if (upstream.includes('Valuations_Suburbs')) {
        return jsonResponse({
          features: [
            {
              attributes: {
                OBJECTID: 1,
                OFFICIAL_SUBURB: 'OBSERVATORY',
                GV2025_VAL: 2400000,
                GV2022_VAL: 2100000,
                MED_LAND_EXTENT_m2: 320,
                NUM_RES_PROP: 900,
              },
            },
          ],
        });
      }
      const year = extractYearFromUrl(upstream);
      if (failYear2014And2015 && (year === 2014 || year === 2015)) {
        return jsonResponse({ error: 'Bad Gateway' }, 502);
      }
      return jsonResponse({ count: 250 });
    }) as typeof fetch;

    await withDom(mockFetch, async ({ doc, mountPage, click }) => {
      await mountPage();

      const text = doc.body.textContent ?? '';
      assert.doesNotMatch(text, /Failed to load approvals trend/);
      assert.doesNotMatch(text, /No building-plan approvals are recorded by the source since 2014\./);
      assert.match(text, /Register unavailable for 2 year\(s\) since 2014 \(2014, 2015\)/);

      const retryButtons = Array.from(doc.querySelectorAll('button')).filter(
        (btn) => btn.textContent?.trim() === 'Retry',
      );
      assert.equal(retryButtons.length, 1, 'expected footer Retry button for partial trend outage');
      assert.match(retryButtons[0].className, /min-h-\[44px\]/);

      // Recover failed years and click Retry
      failYear2014And2015 = false;
      await click(retryButtons[0]);

      const recoveredText = doc.body.textContent ?? '';
      assert.doesNotMatch(recoveredText, /Register unavailable for/);
    });
  });

  it('renders ValuationBandsPanel empty state and guarded zero-approvals notice on healthy HTTP 200 zero-record responses', async () => {
    const mockFetch = (async (input: RequestInfo | URL) => {
      const upstream = getUpstreamUrl(input);
      if (upstream.includes('Valuations_Suburbs')) {
        return jsonResponse({ features: [] }, 200);
      }
      return jsonResponse({ count: 0 }, 200);
    }) as typeof fetch;

    await withDom(mockFetch, async ({ doc, mountPage }) => {
      await mountPage();

      const text = doc.body.textContent ?? '';
      assert.match(text, /No valued suburbs on roll/);
      assert.doesNotMatch(text, /Failed to load valuation-roll data/);
      assert.doesNotMatch(text, /Failed to load approvals trend/);
      assert.match(text, /No building-plan approvals are recorded by the source since 2014\./);

      const retryButtons = Array.from(doc.querySelectorAll('button')).filter(
        (btn) => btn.textContent?.trim() === 'Retry',
      );
      assert.equal(retryButtons.length, 0, 'healthy empty response must not show Retry buttons');
    });
  });
});
