/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/scopedSelectorsAndContextMemo.unit.test.tsx
 * PURPOSE:
 *   Render-count and reference-stability regression tests verifying:
 *   - Scoped atomic selectors in useGisAgentShell, useBufferAnalysis, and
 *     DockedHUDToolbar skip re-renders on unrelated overlayRegistryStore updates.
 *   - Scoped atomic selectors in AgentScratchpadLayers and UnifiedIntelligenceRail
 *     skip re-renders on unrelated agentScratchpadStore querySummary updates.
 *   - Memoized context values and callbacks in ImpersonationProvider, ThemeProvider,
 *     and CompareProvider preserve strict reference equality (===) and prevent
 *     React.memo consumer re-renders across parent and AuthContext updates.
 *
 * RESPONSIBILITIES:
 *   - Measure exact render counts using React.Profiler and React.memo probes in jsdom.
 *   - Verify subscribed state changes and context actions continue to work identically.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/pages/app/map/__tests__/ executed by npm run test:unit.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/client, jsdom
 *   - Target hooks, components, stores, and context providers
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation for scoped store selectors and context memoization.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, memo, Profiler, useState } from 'react';
import { JSDOM } from 'jsdom';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useAppStore } from '@/store/appStore';
import { useGisAgentShell } from '@/pages/app/map/useGisAgentShell';
import { useBufferAnalysis } from '@/pages/app/map/useBufferAnalysis';
import { AgentScratchpadLayers } from '@/components/map/AgentScratchpadLayers';
import { UnifiedIntelligenceRail } from '@/components/agent/UnifiedIntelligenceRail';
import { AuthContext } from '@/contexts/AuthContext';
import { ImpersonationProvider, useImpersonation } from '@/contexts/ImpersonationContext';
import { ThemeProvider, useTheme } from '@/contexts/ThemeContext';
import { CompareProvider, useCompareState } from '@/contexts/CompareContext';

/** Mounts a React root in a fresh jsdom and restores globals afterwards. */
async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevDocumentFragment = (globalThis as Record<string, unknown>).DocumentFragment;
  const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevLocalStorage = globalThis.localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  if (!(dom.window as unknown as Record<string, unknown>).matchMedia) {
    (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).DocumentFragment = dom.window.DocumentFragment;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  Object.defineProperty(globalThis, 'localStorage', {
    value: dom.window.localStorage,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ container, mount });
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
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).DocumentFragment = prevDocumentFragment;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevLocalStorage,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function resetStores() {
  useOverlayRegistry.setState({
    activeMajorOverlay: 'none',
    activePrimaryTool: 'none',
    activeContextualTool: 'none',
    activeSearch: 'closed',
    showBuffer: false,
    isBufferPanelOpen: false,
    showSpatialBuilder: false,
    isLegendExpanded: false,
    isMiniMapOpen: false,
    isMobileSheetOpen: false,
    inactiveBackgroundFeatures: null,
    isModalLocked: false,
  });
  useAgentScratchpadStore.getState().clearScratchpad();
  useAgentScratchpadStore.setState({ isVisible: true, querySummary: null });
}

describe('Scoped Zustand selectors — overlayRegistryStore', () => {
  beforeEach(() => {
    resetStores();
  });

  it('useGisAgentShell triggers zero re-renders on unrelated overlay mutations', async () => {
    await withDom(async ({ mount }) => {
      let renderCount = 0;

      const Probe = () => {
        const shell = useGisAgentShell();
        renderCount += 1;
        return React.createElement('div', null, String(shell.showSpatialBuilder));
      };

      await mount(React.createElement(Probe));
      const initialRenders = renderCount;
      assert.strictEqual(initialRenders, 1);

      await act(async () => {
        useOverlayRegistry.getState().setMiniMapOpen(true);
        useOverlayRegistry.getState().setMobileSheetOpen(true);
        useOverlayRegistry.getState().setActiveSearch('omni');
        useOverlayRegistry.getState().setModalLocked(true);
      });

      assert.strictEqual(
        renderCount - initialRenders,
        0,
        'unrelated overlayRegistryStore mutations must cause zero re-renders in useGisAgentShell'
      );

      await act(async () => {
        useOverlayRegistry.getState().setSpatialBuilderOpen(true);
      });
      assert.strictEqual(
        renderCount - initialRenders,
        1,
        'subscribed showSpatialBuilder update must still re-render useGisAgentShell'
      );
    });
  });

  it('useBufferAnalysis triggers zero re-renders on unrelated overlay mutations', async () => {
    await withDom(async ({ mount }) => {
      let renderCount = 0;

      const Probe = () => {
        const buffer = useBufferAnalysis();
        renderCount += 1;
        return React.createElement('div', null, `${buffer.showBuffer}:${buffer.isBufferPanelOpen}`);
      };

      await mount(React.createElement(Probe));
      const initialRenders = renderCount;
      assert.strictEqual(initialRenders, 1);

      await act(async () => {
        useOverlayRegistry.getState().setMiniMapOpen(true);
        useOverlayRegistry.getState().setMobileSheetOpen(true);
        useOverlayRegistry.getState().setActiveSearch('omni');
        useOverlayRegistry.getState().setModalLocked(true);
      });

      assert.strictEqual(
        renderCount - initialRenders,
        0,
        'unrelated overlayRegistryStore mutations must cause zero re-renders in useBufferAnalysis'
      );

      await act(async () => {
        useOverlayRegistry.getState().setShowBuffer(true);
      });
      assert.strictEqual(
        renderCount - initialRenders,
        1,
        'subscribed showBuffer update must still re-render useBufferAnalysis'
      );
    });
  });

  it('DockedHUDToolbar triggers zero re-renders on unrelated overlay mutations', async () => {
    await withDom(async ({ mount }) => {
      const { DockedHUDToolbar } = await import('@/components/map/DockedHUDToolbar');
      let renderCount = 0;

      await mount(
        React.createElement(
          Profiler,
          {
            id: 'DockedHUDToolbar',
            onRender: () => {
              renderCount += 1;
            },
          },
          React.createElement(DockedHUDToolbar)
        )
      );

      const initialRenders = renderCount;
      assert.strictEqual(initialRenders, 1);

      await act(async () => {
        useOverlayRegistry.getState().setMiniMapOpen(true);
        useOverlayRegistry.getState().setMobileSheetOpen(true);
        useOverlayRegistry.getState().setActiveSearch('omni');
        useOverlayRegistry.getState().setModalLocked(true);
      });

      assert.strictEqual(
        renderCount - initialRenders,
        0,
        'unrelated overlayRegistryStore mutations must cause zero re-renders in DockedHUDToolbar'
      );

      await act(async () => {
        useOverlayRegistry.getState().setLegendExpanded(true);
      });
      assert.strictEqual(
        renderCount - initialRenders,
        1,
        'subscribed isLegendExpanded update must still re-render DockedHUDToolbar'
      );
    });
  });
});

describe('Scoped Zustand selectors — agentScratchpadStore', () => {
  beforeEach(() => {
    resetStores();
  });

  it('AgentScratchpadLayers triggers zero re-renders when querySummary updates', async () => {
    await withDom(async ({ mount }) => {
      let renderCount = 0;

      await mount(
        React.createElement(
          Profiler,
          {
            id: 'AgentScratchpadLayers',
            onRender: () => {
              renderCount += 1;
            },
          },
          React.createElement(AgentScratchpadLayers)
        )
      );

      const initialRenders = renderCount;
      assert.strictEqual(initialRenders, 1);

      await act(async () => {
        useAgentScratchpadStore.setState({ querySummary: 'Streamed summary chunk 1' });
        useAgentScratchpadStore.setState({ querySummary: 'Streamed summary chunk 2' });
      });

      assert.strictEqual(
        renderCount - initialRenders,
        0,
        'querySummary updates must cause zero re-renders in AgentScratchpadLayers'
      );

      await act(async () => {
        useAgentScratchpadStore.getState().setActiveEvidenceId('evidence-42');
      });
      assert.strictEqual(
        renderCount - initialRenders,
        1,
        'subscribed activeEvidenceId update must still re-render AgentScratchpadLayers'
      );
    });
  });

  it('UnifiedIntelligenceRail triggers zero re-renders when querySummary updates', async () => {
    await withDom(async ({ mount }) => {
      let renderCount = 0;
      const onClose = () => {};

      await mount(
        React.createElement(
          Profiler,
          {
            id: 'UnifiedIntelligenceRail',
            onRender: () => {
              renderCount += 1;
            },
          },
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose,
          })
        )
      );

      const initialRenders = renderCount;
      assert.ok(initialRenders >= 1);

      await act(async () => {
        useAgentScratchpadStore.setState({ querySummary: 'Streamed summary chunk 1' });
        useAgentScratchpadStore.setState({ querySummary: 'Streamed summary chunk 2' });
      });

      assert.strictEqual(
        renderCount - initialRenders,
        0,
        'querySummary updates must cause zero re-renders in UnifiedIntelligenceRail'
      );

      await act(async () => {
        useAgentScratchpadStore.getState().setActiveEvidenceId('evidence-99');
      });
      assert.strictEqual(
        renderCount - initialRenders,
        1,
        'subscribed activeEvidenceId update must still re-render UnifiedIntelligenceRail'
      );
    });
  });
});

describe('Memoized root context providers', () => {
  it('ImpersonationProvider preserves value === and skips React.memo consumer re-renders on AuthContext updates', async () => {
    await withDom(async ({ mount }) => {
      let memoConsumerRenders = 0;
      const capturedValues: Array<ReturnType<typeof useImpersonation>> = [];
      let triggerAuthUpdate!: () => void;

      const MemoConsumer = memo(() => {
        const ctx = useImpersonation();
        memoConsumerRenders += 1;
        capturedValues.push(ctx);
        return React.createElement('span', null, String(ctx.isImpersonating));
      });

      const DirectProbe = () => {
        capturedValues.push(useImpersonation());
        return null;
      };

      const Harness = () => {
        const [tick, setTick] = useState(0);
        triggerAuthUpdate = () => setTick((n) => n + 1);

        // Fresh AuthContext value object on every tick (simulating background token/claims refresh)
        const authValue = {
          user: null,
          claims: null,
          loading: tick % 2 === 0,
        } as unknown as React.ContextType<typeof AuthContext>;

        return React.createElement(
          AuthContext.Provider,
          { value: authValue },
          React.createElement(
            ImpersonationProvider,
            null,
            React.createElement(MemoConsumer),
            React.createElement(DirectProbe)
          )
        );
      };

      await mount(React.createElement(Harness));
      const initialMemoRenders = memoConsumerRenders;
      const initialValue = capturedValues[0];
      assert.strictEqual(initialMemoRenders, 1);

      await act(async () => {
        triggerAuthUpdate();
      });
      await act(async () => {
        triggerAuthUpdate();
      });

      assert.strictEqual(
        memoConsumerRenders - initialMemoRenders,
        0,
        'React.memo consumer of useImpersonation must not re-render on unrelated AuthContext updates'
      );
      for (const val of capturedValues) {
        assert.strictEqual(
          val,
          initialValue,
          'ImpersonationProvider context value must preserve strict reference equality (===)'
        );
      }
    });
  });

  it('ThemeProvider preserves value === and skips React.memo consumer re-renders on AuthContext updates', async () => {
    await withDom(async ({ mount }) => {
      let memoConsumerRenders = 0;
      const capturedValues: Array<ReturnType<typeof useTheme>> = [];
      let triggerAuthUpdate!: () => void;

      const MemoConsumer = memo(() => {
        const ctx = useTheme();
        memoConsumerRenders += 1;
        capturedValues.push(ctx);
        return React.createElement('span', null, `${ctx.theme}:${ctx.isMapFullscreen}`);
      });

      const DirectProbe = () => {
        capturedValues.push(useTheme());
        return null;
      };

      const Harness = () => {
        const [tick, setTick] = useState(0);
        triggerAuthUpdate = () => setTick((n) => n + 1);

        const authValue = {
          user: null,
          claims: null,
          loading: tick % 2 === 0,
        } as unknown as React.ContextType<typeof AuthContext>;

        return (
          <AuthContext.Provider value={authValue}>
            <ThemeProvider defaultTheme="light" storageKey="test-theme-key">
              <MemoConsumer />
              <DirectProbe />
            </ThemeProvider>
          </AuthContext.Provider>
        );
      };

      await mount(React.createElement(Harness));
      const initialMemoRenders = memoConsumerRenders;
      const initialValue = capturedValues[0];
      assert.strictEqual(initialMemoRenders, 1);

      await act(async () => {
        triggerAuthUpdate();
      });
      await act(async () => {
        triggerAuthUpdate();
      });

      assert.strictEqual(
        memoConsumerRenders - initialMemoRenders,
        0,
        'React.memo consumer of useTheme must not re-render on unrelated AuthContext updates'
      );
      for (const val of capturedValues) {
        assert.strictEqual(
          val,
          initialValue,
          'ThemeProvider context value must preserve strict reference equality (===)'
        );
      }

      // Verify setTheme and setIsMapFullscreen still function and sync Zustand store
      await act(async () => {
        initialValue.setTheme('dark');
      });
      assert.strictEqual(useAppStore.getState().theme, 'dark');
      assert.strictEqual(localStorage.getItem('test-theme-key'), 'dark');
      assert.strictEqual(
        capturedValues[capturedValues.length - 1].setTheme,
        initialValue.setTheme,
        'setTheme callback identity must remain stable across theme changes'
      );

      await act(async () => {
        initialValue.setIsMapFullscreen(true);
      });
      assert.strictEqual(useAppStore.getState().isMapFullscreen, true);
      assert.strictEqual(
        capturedValues[capturedValues.length - 1].setIsMapFullscreen,
        initialValue.setIsMapFullscreen,
        'setIsMapFullscreen callback identity must remain stable'
      );
    });
  });

  it('CompareProvider preserves value === and skips React.memo consumer re-renders on parent updates', async () => {
    await withDom(async ({ mount }) => {
      let memoConsumerRenders = 0;
      const capturedValues: Array<ReturnType<typeof useCompareState>> = [];
      let triggerParentRender!: () => void;

      const MemoConsumer = memo(() => {
        const ctx = useCompareState();
        memoConsumerRenders += 1;
        capturedValues.push(ctx);
        return React.createElement('span', null, String(ctx.compareItems.length));
      });

      const DirectProbe = () => {
        capturedValues.push(useCompareState());
        return null;
      };

      const Harness = () => {
        const [, setTick] = useState(0);
        triggerParentRender = () => setTick((n) => n + 1);

        return React.createElement(
          CompareProvider,
          null,
          React.createElement(MemoConsumer),
          React.createElement(DirectProbe)
        );
      };

      await mount(React.createElement(Harness));
      const initialMemoRenders = memoConsumerRenders;
      const initialValue = capturedValues[0];
      assert.strictEqual(initialMemoRenders, 1);

      await act(async () => {
        triggerParentRender();
      });
      await act(async () => {
        triggerParentRender();
      });

      assert.strictEqual(
        memoConsumerRenders - initialMemoRenders,
        0,
        'React.memo consumer of useCompareState must not re-render on unrelated parent updates'
      );
      for (const val of capturedValues) {
        assert.strictEqual(
          val,
          initialValue,
          'CompareProvider context value must preserve strict reference equality (===)'
        );
      }

      // Verify compare actions still work and mutation callbacks keep stable identity
      await act(async () => {
        initialValue.addToCompare({
          id: 'parcel-1',
          type: 'parcel',
          title: 'ERF 1001',
          projectId: null,
        });
      });

      const afterAdd = capturedValues[capturedValues.length - 1];
      assert.strictEqual(afterAdd.compareItems.length, 1);
      assert.strictEqual(afterAdd.isComparing('parcel-1'), true);
      assert.strictEqual(afterAdd.addToCompare, initialValue.addToCompare);
      assert.strictEqual(afterAdd.removeFromCompare, initialValue.removeFromCompare);
      assert.strictEqual(afterAdd.clearCompare, initialValue.clearCompare);

      await act(async () => {
        afterAdd.clearCompare();
      });
      assert.strictEqual(capturedValues[capturedValues.length - 1].compareItems.length, 0);
    });
  });
});
