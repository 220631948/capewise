/**
 * ============================================================
 * FILE: src/contexts/__tests__/ThemeContext.resolvedTheme.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that ThemeContext exposes `resolvedTheme` ('light' | 'dark')
 *   accurately across explicit 'light', 'dark', and reactive 'system' OS preference
 *   transitions.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveActiveTheme pure helper across light, dark, and system modes
 *   - Verify ThemeProvider updates resolvedTheme and documentElement classes when
 *     setTheme() is called or when prefers-color-scheme media query changes
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and `npm run gates`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - ../ThemeContext
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { resolveActiveTheme, ThemeProvider, useTheme } from '../ThemeContext';

describe('ThemeContext resolvedTheme', () => {
  it('resolves explicit light, dark, and system themes via resolveActiveTheme', () => {
    assert.strictEqual(resolveActiveTheme('light', true), 'light');
    assert.strictEqual(resolveActiveTheme('light', false), 'light');
    assert.strictEqual(resolveActiveTheme('dark', false), 'dark');
    assert.strictEqual(resolveActiveTheme('dark', true), 'dark');
    assert.strictEqual(resolveActiveTheme('system', true), 'dark');
    assert.strictEqual(resolveActiveTheme('system', false), 'light');
  });

  it('tracks resolvedTheme reactively across system media changes and explicit toggles', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    let mediaMatches = true;
    const listeners = new Set<() => void>();
    const mockMatchMedia = () => ({
      get matches() {
        return mediaMatches;
      },
      media: '(prefers-color-scheme: dark)',
      addEventListener: (_event: string, cb: () => void) => {
        listeners.add(cb);
      },
      removeEventListener: (_event: string, cb: () => void) => {
        listeners.delete(cb);
      },
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      localStorage: g.localStorage,
      actEnv: g.IS_REACT_ACT_ENVIRONMENT,
      HTMLElement: g.HTMLElement,
      Node: g.Node,
    };

    Object.defineProperty(dom.window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: mockMatchMedia,
    });

    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.HTMLElement = dom.window.HTMLElement;
    g.Node = dom.window.Node;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    let setThemeFn: ((t: 'light' | 'dark' | 'system') => void) | null = null;
    const Probe: React.FC = () => {
      const { theme, resolvedTheme, setTheme } = useTheme();
      setThemeFn = setTheme;
      return React.createElement(
        'div',
        { 'data-testid': 'probe', 'data-theme': theme, 'data-resolved': resolvedTheme },
        `${theme}:${resolvedTheme}`,
      );
    };

    try {
      await act(async () => {
        root.render(
          <ThemeProvider defaultTheme="system" storageKey="test-theme-key">
            <Probe />
          </ThemeProvider>,
        );
      });

      const probe = () => container.querySelector('[data-testid="probe"]');
      assert.strictEqual(probe()?.getAttribute('data-theme'), 'system');
      assert.strictEqual(probe()?.getAttribute('data-resolved'), 'dark');
      assert.ok(dom.window.document.documentElement.classList.contains('dark'));

      // Simulate OS switching to light mode while app theme is 'system'
      await act(async () => {
        mediaMatches = false;
        listeners.forEach((cb) => cb());
      });

      assert.strictEqual(probe()?.getAttribute('data-resolved'), 'light');
      assert.ok(dom.window.document.documentElement.classList.contains('light'));

      // Explicitly switch to dark mode
      await act(async () => {
        setThemeFn?.('dark');
      });

      assert.strictEqual(probe()?.getAttribute('data-theme'), 'dark');
      assert.strictEqual(probe()?.getAttribute('data-resolved'), 'dark');
      assert.ok(dom.window.document.documentElement.classList.contains('dark'));

      // Explicitly switch to light mode
      await act(async () => {
        setThemeFn?.('light');
      });

      assert.strictEqual(probe()?.getAttribute('data-theme'), 'light');
      assert.strictEqual(probe()?.getAttribute('data-resolved'), 'light');
      assert.ok(dom.window.document.documentElement.classList.contains('light'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.localStorage = prev.localStorage;
      g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      dom.window.close();
    }
  });
});
