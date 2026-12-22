/**
 * ============================================================
 * FILE: src/hooks/__tests__/useRouteFocusReset.test.ts
 * PURPOSE:
 *   Unit test suite for useRouteFocusReset hook covering React StrictMode
 *   double-mount safety, client-side pathname navigation focus reset,
 *   same-pathname hash/query preservation, and modal focus-trap protection.
 *
 * RESPONSIBILITIES:
 *   - Verify initial mount under React StrictMode does not move focus to #main-content
 *   - Verify pathname navigation focuses #main-content with { preventScroll: true }
 *   - Verify same-pathname hash or query changes do not steal focus
 *   - Verify open modal dialogs prevent focus stealing and do not trigger delayed jumps
 *   - Verify missing target element is handled safely without throwing
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx + jsdom.
 *
 * KEY ELEMENTS:
 *   - withDom() jsdom + createRoot + act test harness
 *   - StrictMode + MemoryRouter test shell component
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom
 *   - react, react-dom/client, react-router
 *   - ../useRouteFocusReset
 *
 * DATA FLOW:
 *   Input: Initial route, imperative navigations, optional open modal DOM nodes
 *   Output: Assertions against document.activeElement and focus() call options
 *
 * CHANGE NOTES:
 *   - Uses React.createElement so the test remains a pure .ts module.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useRouteFocusReset.test.ts`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { StrictMode, act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { useRouteFocusReset } from '../useRouteFocusReset';

interface DomHarness {
  dom: JSDOM;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const harness: DomHarness = {
    dom,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(harness);
  } finally {
    await harness.unmount();
    dom.window.close();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
  }
}

interface ShellProps {
  onNavigateReady: (navigate: NavigateFunction) => void;
  showModal?: 'dialog' | 'alertdialog' | 'aria-modal' | null;
  includeMain?: boolean;
  targetId?: string;
}

function TestShell({
  onNavigateReady,
  showModal = null,
  includeMain = true,
  targetId = 'main-content',
}: ShellProps): React.ReactElement {
  useRouteFocusReset(targetId);
  const navigate = useNavigate();
  onNavigateReady(navigate);

  const children: React.ReactNode[] = [
    React.createElement(
      'a',
      { key: 'skip', id: 'skip-link', href: `#${targetId}` },
      'Skip to main content'
    ),
  ];

  if (includeMain) {
    children.push(
      React.createElement('main', { key: 'main', id: targetId, tabIndex: -1 }, 'Main content')
    );
  }

  if (showModal === 'dialog') {
    children.push(
      React.createElement(
        'div',
        { key: 'modal', role: 'dialog' },
        React.createElement('button', { id: 'modal-btn', type: 'button' }, 'Close')
      )
    );
  } else if (showModal === 'alertdialog') {
    children.push(
      React.createElement(
        'div',
        { key: 'modal', role: 'alertdialog' },
        React.createElement('button', { id: 'modal-btn', type: 'button' }, 'Confirm')
      )
    );
  } else if (showModal === 'aria-modal') {
    children.push(
      React.createElement(
        'div',
        { key: 'modal', 'aria-modal': 'true' },
        React.createElement('button', { id: 'modal-btn', type: 'button' }, 'Dismiss')
      )
    );
  }

  return React.createElement('div', null, ...children);
}

describe('useRouteFocusReset', () => {
  it('does not focus #main-content on initial mount under React StrictMode', async () => {
    await withDom(async ({ dom, mount }) => {
      let nav: NavigateFunction | null = null;
      await mount(
        React.createElement(
          StrictMode,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(TestShell, {
              onNavigateReady: (n) => {
                nav = n;
              },
            })
          )
        )
      );

      assert.ok(nav, 'navigate should be initialized');
      assert.equal(
        dom.window.document.activeElement,
        dom.window.document.body,
        'StrictMode double mount must leave initial focus on document.body'
      );
    });
  });

  it('focuses #main-content with preventScroll: true on pathname navigation', async () => {
    await withDom(async ({ dom, mount }) => {
      let nav: NavigateFunction | null = null;
      await mount(
        React.createElement(
          StrictMode,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(TestShell, {
              onNavigateReady: (n) => {
                nav = n;
              },
            })
          )
        )
      );

      const mainEl = dom.window.document.getElementById('main-content') as HTMLElement;
      assert.ok(mainEl, '#main-content should exist');

      const focusCalls: Array<FocusOptions | undefined> = [];
      const originalFocus = mainEl.focus.bind(mainEl);
      mainEl.focus = (options?: FocusOptions) => {
        focusCalls.push(options);
        originalFocus(options);
      };

      await act(async () => {
        nav!('/rates');
      });

      assert.equal(dom.window.document.activeElement, mainEl);
      assert.equal(focusCalls.length, 1);
      assert.deepEqual(focusCalls[0], { preventScroll: true });
    });
  });

  it('does not steal focus when only hash or query string changes on the same pathname', async () => {
    await withDom(async ({ dom, mount }) => {
      let nav: NavigateFunction | null = null;
      await mount(
        React.createElement(
          StrictMode,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(TestShell, {
              onNavigateReady: (n) => {
                nav = n;
              },
            })
          )
        )
      );

      const skipLink = dom.window.document.getElementById('skip-link') as HTMLElement;
      skipLink.focus();
      assert.equal(dom.window.document.activeElement, skipLink);

      await act(async () => {
        nav!('/#commercial-sections');
      });
      assert.equal(
        dom.window.document.activeElement,
        skipLink,
        'hash navigation on same pathname must not move focus to #main-content'
      );

      await act(async () => {
        nav!('/?tab=pricing');
      });
      assert.equal(
        dom.window.document.activeElement,
        skipLink,
        'query param change on same pathname must not move focus to #main-content'
      );
    });
  });

  it('preserves modal focus trap during navigation and avoids delayed jump after modal closes', async () => {
    for (const modalKind of ['dialog', 'alertdialog', 'aria-modal'] as const) {
      await withDom(async ({ dom, mount }) => {
        let nav: NavigateFunction | null = null;
        let setModalOpen: ((open: boolean) => void) | null = null;

        function Wrapper(): React.ReactElement {
          const [open, setOpen] = React.useState(true);
          setModalOpen = setOpen;
          return React.createElement(TestShell, {
            onNavigateReady: (n) => {
              nav = n;
            },
            showModal: open ? modalKind : null,
          });
        }

        await mount(
          React.createElement(
            StrictMode,
            null,
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/'] },
              React.createElement(Wrapper)
            )
          )
        );

        const modalBtn = dom.window.document.getElementById('modal-btn') as HTMLElement;
        modalBtn.focus();
        assert.equal(dom.window.document.activeElement, modalBtn);

        await act(async () => {
          nav!('/app/map');
        });
        assert.equal(
          dom.window.document.activeElement,
          modalBtn,
          `open ${modalKind} must retain focus during pathname transition`
        );

        await act(async () => {
          setModalOpen!(false);
        });
        const mainEl = dom.window.document.getElementById('main-content') as HTMLElement;
        assert.notEqual(
          dom.window.document.activeElement,
          mainEl,
          `closing ${modalKind} must not trigger a delayed focus jump to #main-content`
        );
      });
    }
  });

  it('handles missing target element gracefully on pathname navigation', async () => {
    await withDom(async ({ dom, mount }) => {
      let nav: NavigateFunction | null = null;
      await mount(
        React.createElement(
          StrictMode,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(TestShell, {
              onNavigateReady: (n) => {
                nav = n;
              },
              includeMain: false,
            })
          )
        )
      );

      await assert.doesNotReject(async () => {
        await act(async () => {
          nav!('/sign-in');
        });
      });

      assert.equal(dom.window.document.activeElement, dom.window.document.body);
    });
  });
});
