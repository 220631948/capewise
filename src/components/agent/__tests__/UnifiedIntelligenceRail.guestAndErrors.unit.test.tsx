/**
 * ============================================================
 * FILE: src/components/agent/__tests__/UnifiedIntelligenceRail.guestAndErrors.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying UnifiedIntelligenceRail embedded right-rail layout,
 *   MapRightRail tab switching, ProgressiveAuthGateCard guest gating with
 *   route-preserving sign-in/sign-up navigation, HTTP 401/403 fallback,
 *   and dedicated error InlineAlert versus green Synthesized Spatial Insight
 *   rendering.
 *
 * RESPONSIBILITIES:
 *   - Assert UnifiedIntelligenceRail fills its host container (w-full h-full)
 *     without fixed z-40 viewport overlay classes or duplicate close controls.
 *   - Assert MapRightRail keeps GIS Agent and Market Chat tabs visible and
 *     clickable while hosting UnifiedIntelligenceRail.
 *   - Assert signed-out guests see ProgressiveAuthGateCard, trigger zero
 *     POST /api/agent/stream calls, and preserve /app/map routes on sign-in
 *     and sign-up.
 *   - Assert HTTP 401/403 switches to ProgressiveAuthGateCard and never
 *     renders the green Synthesized Spatial Insight card.
 *   - Assert HTTP 500 and SSE error events render an error InlineAlert with a
 *     working Retry action and never render the green Synthesized Spatial
 *     Insight card until a run completes successfully.
 *
 * ARCHITECTURE ROLE:
 *   Client unit test suite executed by node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - makeAuthContextValue helper
 *   - withDom JSDOM mount helper
 *   - UnifiedIntelligenceRail embedded, guest gate, and error tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, react-router, jsdom
 *   - @/components/agent/UnifiedIntelligenceRail
 *   - @/components/map/rail/MapRightRail
 *   - @/contexts/AuthContext
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation covering embedded layout, guest gate,
 *     HTTP 401/403 recovery, and error-vs-success rendering.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { UnifiedIntelligenceRail } from '@/components/agent/UnifiedIntelligenceRail';
import type { RightRailTab } from '@/components/map/rail/MapRightRail';
import { AuthContext } from '@/contexts/AuthContext';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { AgentStreamEvent } from '@/agent-core/types';

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeAuthContextValue(user: User | null): AuthContextValue {
  return {
    user,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => {
      throw new Error('not implemented');
    },
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeSignedInUser(): User {
  return {
    uid: 'user-analyst-1',
    email: 'analyst@capewise.test',
    displayName: 'Cape Analyst',
  } as unknown as User;
}

function makeSseResponse(frames: Array<{ id?: number; event: AgentStreamEvent }>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        const idLine = frame.id !== undefined ? `id: ${frame.id}\n` : '';
        controller.enqueue(
          encoder.encode(`${idLine}event: ${frame.event.type}\ndata: ${JSON.stringify(frame.event)}\n\n`)
        );
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'location-probe' },
    `${location.pathname}${location.search}`
  );
};

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map?erf=1029',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevSVGElement = (globalThis as Record<string, unknown>).SVGElement;
  const prevCustomEvent = (globalThis as Record<string, unknown>).CustomEvent;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  (globalThis as Record<string, unknown>).cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  if (!dom.window.HTMLElement.prototype.scrollIntoView) {
    dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  }
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  if (!prevResizeObserver) {
    (globalThis as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  };

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
    await flush();
  };

  try {
    await fn({ container, mount, flush });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    dom.window.close();
  }
}

describe('UnifiedIntelligenceRail embedded layout, guest gate, and error alerts', () => {
  beforeEach(() => {
    useAgentScratchpadStore.getState().clearScratchpad();
    useOverlayRegistry.getState().setActiveMajorOverlay('none');
  });

  it('uses embedded w-full h-full layout classes without fixed z-40 overlay or duplicate close button', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(
        React.createElement(UnifiedIntelligenceRail, {
          isOpen: true,
          onClose: () => {},
          embedded: true,
        })
      );

      const aside = container.querySelector('aside[aria-label="Unified Intelligence Rail"]');
      assert.ok(aside, 'Expected UnifiedIntelligenceRail <aside>');
      const className = aside.getAttribute('class') ?? '';
      assert.ok(className.includes('w-full'), 'Expected w-full on embedded <aside>');
      assert.ok(className.includes('h-full'), 'Expected h-full on embedded <aside>');
      assert.ok(!className.includes('fixed'), 'Must not use fixed viewport positioning');
      assert.ok(!className.includes('z-40'), 'Must not paint at z-40 above MapRightRail');
      assert.ok(!className.includes('w-[460px]'), 'Must not hardcode 460px drawer width');
      assert.ok(!className.includes('w-[500px]'), 'Must not hardcode 500px drawer width');

      const duplicateClose = container.querySelector('button[aria-label="Close Intelligence Rail"]');
      assert.equal(duplicateClose, null, 'Must omit duplicate close button when embedded in MapRightRail');
    });
  });

  it('keeps GIS Agent and Market Chat tabs visible and clickable inside MapRightRail', async () => {
    await withDom(async ({ container, mount, flush }) => {
      const { MapRightRail } = await import('@/components/map/rail/MapRightRail');
      const tabChanges: RightRailTab[] = [];
      const Harness: React.FC = () => {
        const [tab, setTab] = React.useState<RightRailTab>('agent');
        return React.createElement(
          AuthContext.Provider,
          { value: makeAuthContextValue(null) },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map?erf=1029'] },
            React.createElement(MapRightRail, {
              activeTab: tab,
              onTabChange: (next) => {
                tabChanges.push(next);
                setTab(next);
              },
              showGisAgent: tab === 'agent',
              showMarketChat: tab === 'chat',
              onClose: () => {},
              activeLayers: [],
              getVisibleFeatures: () => [],
              viewportStats: {
                center: [18.4241, -33.9249],
                zoom: 13,
                visibleBounds: [],
                activeLayers: [],
              },
            })
          )
        );
      };

      await mount(React.createElement(Harness));
      await flush();

      const agentTab = container.querySelector('#right-rail-tab-agent') as HTMLButtonElement | null;
      const chatTab = container.querySelector('#right-rail-tab-chat') as HTMLButtonElement | null;
      assert.ok(agentTab, 'GIS Agent tab must remain visible');
      assert.ok(chatTab, 'Market Chat tab must remain visible');
      assert.equal(agentTab.getAttribute('aria-selected'), 'true');
      assert.equal(chatTab.getAttribute('aria-selected'), 'false');

      await act(async () => {
        chatTab.click();
      });
      await flush();

      assert.deepEqual(tabChanges, ['chat']);
      assert.equal(chatTab.getAttribute('aria-selected'), 'true');
    });
  });

  it('gates signed-out visitors behind ProgressiveAuthGateCard with zero /api/agent/stream calls and route-preserving auth navigation', async () => {
    const prevFetch = globalThis.fetch;
    const fetchCalls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchCalls.push(String(input));
      return new Response(null, { status: 401, statusText: 'Unauthorized' });
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount, flush }) => {
        const renderAtMap = () =>
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthContextValue(null) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map?erf=1029'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(UnifiedIntelligenceRail, {
                    isOpen: true,
                    onClose: () => {},
                    initialQuery: 'Full planning due diligence',
                  }),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(LocationProbe),
                }),
                React.createElement(Route, {
                  path: '/sign-up',
                  element: React.createElement(LocationProbe),
                })
              )
            )
          );

        await mount(renderAtMap());

        const gate = container.querySelector('[data-testid="gis-agent-auth-gate"]');
        assert.ok(gate, 'Expected ProgressiveAuthGateCard for signed-out visitor');
        assert.equal(
          container.querySelector('input[aria-label="Spatial analysis query"]'),
          null,
          'Query input must not render while signed out'
        );
        assert.equal(fetchCalls.length, 0, 'Must not fire POST /api/agent/stream while signed out');

        const signInBtn = container.querySelector(
          '[data-testid="gis-agent-auth-gate-sign-in"]'
        ) as HTMLButtonElement | null;
        assert.ok(signInBtn, 'Expected Sign in button');

        await act(async () => {
          signInBtn.click();
        });
        await flush();

        const signInLocation = container.querySelector('[data-testid="location-probe"]')?.textContent ?? '';
        assert.equal(signInLocation, '/sign-in?returnTo=%2Fapp%2Fmap%3Ferf%3D1029');
        assert.equal(fetchCalls.length, 0);
      });

      // Verify Create free account preserves route as well
      await withDom(async ({ container, mount, flush }) => {
        await mount(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthContextValue(null) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map?erf=1029'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(UnifiedIntelligenceRail, {
                    isOpen: true,
                    onClose: () => {},
                  }),
                }),
                React.createElement(Route, {
                  path: '/sign-up',
                  element: React.createElement(LocationProbe),
                })
              )
            )
          )
        );

        const signUpBtn = container.querySelector(
          '[data-testid="gis-agent-auth-gate-sign-up"]'
        ) as HTMLButtonElement | null;
        assert.ok(signUpBtn, 'Expected Create free account button');

        await act(async () => {
          signUpBtn.click();
        });
        await flush();

        const signUpLocation = container.querySelector('[data-testid="location-probe"]')?.textContent ?? '';
        assert.equal(signUpLocation, '/sign-up?returnTo=%2Fapp%2Fmap%3Ferf%3D1029');
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('switches to ProgressiveAuthGateCard on HTTP 401 and never renders green Synthesized Spatial Insight card', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        statusText: 'Unauthorized',
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount, flush }) => {
        await mount(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthContextValue(makeSignedInUser()) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map?suburb=Claremont'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(UnifiedIntelligenceRail, {
                    isOpen: true,
                    onClose: () => {},
                    initialQuery: 'Check flood risk near Claremont',
                  }),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(LocationProbe),
                })
              )
            )
          )
        );

        const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Run')
        );
        assert.ok(runBtn, 'Expected Run button for authenticated user');

        await act(async () => {
          runBtn.click();
        });
        await flush();

        assert.ok(
          container.querySelector('[data-testid="gis-agent-auth-gate"]'),
          'HTTP 401 must switch panel to ProgressiveAuthGateCard'
        );
        assert.equal(
          container.querySelector('[data-testid="gis-agent-synthesized-insight"]'),
          null,
          'HTTP 401 must never render the green Synthesized Spatial Insight card'
        );
        assert.ok(
          !(container.textContent ?? '').includes('Synthesized Spatial Insight'),
          'Must not display Synthesized Spatial Insight heading on 401'
        );

        const signInBtn = container.querySelector(
          '[data-testid="gis-agent-auth-gate-sign-in"]'
        ) as HTMLButtonElement | null;
        assert.ok(signInBtn);
        await act(async () => {
          signInBtn.click();
        });
        await flush();

        assert.equal(
          container.querySelector('[data-testid="location-probe"]')?.textContent,
          '/sign-in?returnTo=%2Fapp%2Fmap%3Fsuburb%3DClaremont'
        );
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('renders HTTP 500 and SSE error events in error InlineAlert with Retry, and renders green insight card only on completion', async () => {
    const prevFetch = globalThis.fetch;
    let attempt = 0;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      attempt += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { runId?: string; query?: string };

      if (attempt === 1) {
        return new Response('Internal Server Error', {
          status: 500,
          statusText: 'Internal Server Error',
        });
      }

      if (attempt === 2) {
        return makeSseResponse([
          {
            id: 1,
            event: {
              type: 'error',
              runId: body.runId ?? 'run-2',
              message: 'Spatial planner failed to reach cadastre service',
              timestamp: '2027-01-01T10:00:00.000Z',
            },
          },
        ]);
      }

      return makeSseResponse([
        {
          id: 1,
          event: {
            type: 'done',
            runId: body.runId ?? 'run-3',
            result: {
              traceId: 'trace-3',
              plan: { intent: 'parcel_due_diligence', query: body.query ?? '', steps: [] },
              stepResults: [],
              answer: 'Parcel is outside the 1:100 year flood line.',
              evidence: [],
              totalCostCent: 0,
              converged: true,
              badges: [],
            },
            timestamp: '2027-01-01T10:00:05.000Z',
          },
        },
      ]);
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount, flush }) => {
        await mount(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthContextValue(makeSignedInUser()) },
            React.createElement(UnifiedIntelligenceRail, {
              isOpen: true,
              onClose: () => {},
              initialQuery: 'Check flood risk',
            })
          )
        );

        const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Run')
        );
        assert.ok(runBtn);

        // Attempt 1: HTTP 500
        await act(async () => {
          runBtn.click();
        });
        await flush();

        const errorAlert1 = container.querySelector('[data-testid="gis-agent-error-alert"]');
        assert.ok(errorAlert1, 'HTTP 500 must render error InlineAlert');
        assert.equal(errorAlert1.getAttribute('role'), 'alert');
        assert.ok(errorAlert1.textContent?.includes('500'));
        assert.equal(
          container.querySelector('[data-testid="gis-agent-synthesized-insight"]'),
          null,
          'HTTP 500 must never render green Synthesized Spatial Insight card'
        );

        // Attempt 2: Retry -> SSE error event
        const retryBtn1 = container.querySelector(
          '[data-testid="gis-agent-retry-button"]'
        ) as HTMLButtonElement | null;
        assert.ok(retryBtn1, 'Error alert must provide a Retry button');

        await act(async () => {
          retryBtn1.click();
        });
        await flush();

        const errorAlert2 = container.querySelector('[data-testid="gis-agent-error-alert"]');
        assert.ok(errorAlert2, 'SSE error event must render error InlineAlert');
        assert.ok(errorAlert2.textContent?.includes('Spatial planner failed to reach cadastre service'));
        assert.equal(
          container.querySelector('[data-testid="gis-agent-synthesized-insight"]'),
          null,
          'SSE error event must never render green Synthesized Spatial Insight card'
        );

        // Attempt 3: Retry -> Completed success
        const retryBtn2 = container.querySelector(
          '[data-testid="gis-agent-retry-button"]'
        ) as HTMLButtonElement | null;
        assert.ok(retryBtn2);

        await act(async () => {
          retryBtn2.click();
        });
        await flush();

        assert.equal(attempt, 3);
        assert.equal(
          container.querySelector('[data-testid="gis-agent-error-alert"]'),
          null,
          'Error alert must clear on successful retry'
        );
        const successCard = container.querySelector('[data-testid="gis-agent-synthesized-insight"]');
        assert.ok(successCard, 'Completed run must render Synthesized Spatial Insight card');
        assert.ok(successCard.textContent?.includes('Parcel is outside the 1:100 year flood line.'));
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
