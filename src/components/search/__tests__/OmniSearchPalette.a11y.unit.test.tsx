/**
 * ============================================================
 * FILE: src/components/search/__tests__/OmniSearchPalette.a11y.unit.test.tsx
 * PURPOSE:
 *   Unit and axe-core accessibility tests for OmniSearchPalette verifying
 *   WAI-ARIA 1.2 combobox, listbox/group/option, toggle (aria-pressed),
 *   and persistent polite status region semantics (WCAG 2.2 SC 4.1.2 & 4.1.3).
 *
 * RESPONSIBILITIES:
 *   - Verify combobox attributes (role, aria-autocomplete, aria-expanded,
 *     aria-controls, aria-activedescendant) and clamping on result shrink
 *   - Verify ArrowDown/ArrowUp update aria-activedescendant and aria-selected
 *   - Verify aria-activedescendant is omitted in ai, layers, and empty states
 *   - Verify aria-pressed on all 6 mode chips and the voice search toggle
 *   - Verify persistent polite role="status" live region across loading,
 *     populated, empty, and voice listening states
 *   - Verify zero axe-core ARIA violations across all dialog states
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/search/OmniSearchPalette.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter + AuthContext test harness
 *   - axe-core 4.x DOM accessibility audits across empty, populated, layers, and AI states
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router, axe-core
 *   - ../OmniSearchPalette, @/contexts/AuthContext, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: simulated clicks, keyboard events, mocked fetch/SpeechRecognition
 *   Output: assertions on ARIA attributes, live status text, and axe-core results
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created accessibility unit test suite for OmniSearchPalette.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/search/__tests__/OmniSearchPalette.a11y.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import axe from 'axe-core';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map3d',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'KeyboardEvent',
    'MouseEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'ResizeObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

function setNativeInputValue(input: HTMLInputElement, value: string) {
  const proto = (input.ownerDocument.defaultView as Window & typeof globalThis).HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new input.ownerDocument.defaultView!.Event('input', { bubbles: true }));
}

async function flush(ms = 20) {
  await act(async () => {
    await new Promise((r) => setTimeout(r, ms));
  });
}

async function mountPalette(container: HTMLElement): Promise<{ root: Root; unmount: () => void }> {
  const [{ createRoot }, { OmniSearchPalette }, { AuthContext }, { ProfileContext }] = await Promise.all([
    import('react-dom/client'),
    import('../OmniSearchPalette'),
    import('@/contexts/AuthContext'),
    import('@/contexts/useProfile'),
  ]);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      React.createElement(
        AuthContext.Provider,
        {
          value: {
            user: { uid: 'test-user', email: 'analyst@capewise.test' },
            claims: { role: 'standard_user', tenantId: 'tenant-test' },
            loading: false,
          } as never,
        },
        React.createElement(
          ProfileContext.Provider,
          {
            value: {
              profile: { tenantId: 'tenant-test', role: 'standard_user' },
              loading: false,
              isSuperAdmin: false,
              isTenantAdmin: false,
            } as never,
          },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map3d'] },
            React.createElement(OmniSearchPalette, { activeLayers: [] }),
          ),
        ),
      ),
    );
  });

  return {
    root,
    unmount: () => {
      act(() => {
        root.unmount();
      });
    },
  };
}

async function openPaletteDialog(doc: Document): Promise<HTMLElement> {
  const trigger = doc.querySelector<HTMLButtonElement>(
    'button[aria-label="Search pages, address, erf, AI spatial query, layers"]',
  );
  assert.ok(trigger, 'expected OmniSearchPalette trigger button');
  await act(async () => {
    trigger.click();
  });
  const dialog = doc.querySelector<HTMLElement>('[role="dialog"]');
  assert.ok(dialog, `expected OmniSearchPalette dialog to open, body=${doc.body.innerHTML.slice(0, 500)}`);
  return dialog;
}

async function assertZeroAxeAriaViolations(element: HTMLElement, label: string) {
  const results = await axe.run(element, {
    rules: {
      'color-contrast': { enabled: false },
      region: { enabled: false },
    },
  });
  assert.equal(
    results.violations.length,
    0,
    `Expected 0 axe-core violations in ${label}, got: ${JSON.stringify(
      results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.failureSummary),
      })),
      null,
      2,
    )}`,
  );
}

test('OmniSearchPalette exposes WAI-ARIA 1.2 combobox, arrow-key navigation, clamping, and mode toggle semantics', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
    assert.ok(input, 'expected search input with role="combobox"');
    assert.equal(input.getAttribute('aria-autocomplete'), 'list');
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    const controlsId = input.getAttribute('aria-controls');
    assert.ok(controlsId, 'expected aria-controls on combobox input');
    assert.equal(input.getAttribute('aria-activedescendant'), null);

    // Persistent polite status region must be mounted immediately on open
    const statusRegion = dialog.querySelector<HTMLElement>('[role="status"]');
    assert.ok(statusRegion, 'expected persistent role="status" live region');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.ok(statusRegion.className.includes('sr-only'));

    // Audit initial open state
    await assertZeroAxeAriaViolations(dialog, 'initial open state');

    // Verify mode chips group and aria-pressed states
    const modeGroup = dialog.querySelector<HTMLElement>('[role="group"][aria-label="Search mode"]');
    assert.ok(modeGroup, 'expected mode chips container with role="group" aria-label="Search mode"');
    const modeButtons = Array.from(modeGroup.querySelectorAll<HTMLButtonElement>('button[type="button"]'));
    assert.equal(modeButtons.length, 6, 'expected all 6 search mode chips');
    assert.equal(modeButtons[0].getAttribute('aria-pressed'), 'true', 'All chip should start pressed');
    for (const btn of modeButtons.slice(1)) {
      assert.equal(btn.getAttribute('aria-pressed'), 'false');
    }

    // Switch to Pages mode
    const pagesChip = modeButtons.find((b) => b.textContent?.trim() === 'Pages');
    assert.ok(pagesChip, 'expected Pages mode chip');
    await act(async () => {
      pagesChip.click();
    });
    assert.equal(pagesChip.getAttribute('aria-pressed'), 'true');
    assert.equal(modeButtons[0].getAttribute('aria-pressed'), 'false');

    // Combobox should now be expanded with listbox + group + options
    assert.equal(input.getAttribute('aria-expanded'), 'true');
    const listbox = dom.window.document.getElementById(controlsId);
    assert.ok(listbox, 'expected listbox matching aria-controls');
    assert.equal(listbox.getAttribute('role'), 'listbox');
    assert.equal(listbox.getAttribute('aria-label'), 'Search results');

    const options = Array.from(dialog.querySelectorAll<HTMLElement>('[role="option"]'));
    assert.ok(options.length >= 3, `expected at least 3 page options, got ${options.length}`);
    assert.equal(input.getAttribute('aria-activedescendant'), options[0].id);
    assert.equal(options[0].getAttribute('aria-selected'), 'true');
    assert.equal(options[1].getAttribute('aria-selected'), 'false');

    // Status region reports settled result count
    assert.match(statusRegion.textContent || '', new RegExp(`${options.length} results available\\.`));

    // ArrowDown moves active descendant to option 1 and then option 2
    await act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    assert.equal(input.getAttribute('aria-activedescendant'), options[1].id);
    assert.equal(options[1].getAttribute('aria-selected'), 'true');
    assert.equal(options[0].getAttribute('aria-selected'), 'false');

    await act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    assert.equal(input.getAttribute('aria-activedescendant'), options[2].id);

    // ArrowUp moves back to option 1
    await act(async () => {
      input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    assert.equal(input.getAttribute('aria-activedescendant'), options[1].id);

    // Narrow query so fewer options match; aria-activedescendant must stay valid (clamped/reset)
    const targetPageLabel = options[0].querySelector('span')?.textContent?.trim() || 'Map';
    await act(async () => {
      setNativeInputValue(input, targetPageLabel);
    });
    const narrowedOptions = Array.from(dialog.querySelectorAll<HTMLElement>('[role="option"]'));
    assert.ok(narrowedOptions.length >= 1, `expected at least 1 narrowed page option for "${targetPageLabel}"`);
    assert.ok(narrowedOptions.length < options.length, 'expected narrowed query to reduce option count');
    const activeIdAfterNarrow = input.getAttribute('aria-activedescendant');
    assert.ok(activeIdAfterNarrow, 'expected active descendant after narrowing');
    assert.ok(
      dom.window.document.getElementById(activeIdAfterNarrow),
      'aria-activedescendant must always reference an existing DOM node',
    );

    // Audit populated Pages state
    await assertZeroAxeAriaViolations(dialog, 'populated Pages state');

    // Switch to AI mode: aria-activedescendant must be omitted and aria-expanded="false"
    const aiChip = modeButtons.find((b) => b.textContent?.includes('AI spatial query'));
    assert.ok(aiChip, 'expected AI mode chip');
    await act(async () => {
      aiChip.click();
    });
    assert.equal(aiChip.getAttribute('aria-pressed'), 'true');
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    assert.equal(input.getAttribute('aria-activedescendant'), null);
    await assertZeroAxeAriaViolations(dialog, 'AI mode state');

    // Switch to Layers mode: aria-activedescendant must be omitted and aria-expanded="false"
    const layersChip = modeButtons.find((b) => b.textContent?.includes('Layer & Styler Filter'));
    assert.ok(layersChip, 'expected Layers mode chip');
    await act(async () => {
      layersChip.click();
    });
    assert.equal(layersChip.getAttribute('aria-pressed'), 'true');
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    assert.equal(input.getAttribute('aria-activedescendant'), null);
    await assertZeroAxeAriaViolations(dialog, 'Layers mode state');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette keeps secondary action buttons outside role="option" and passes axe-core with suburbs and parcels', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('/api/suburbs')) {
      return new Response(
        JSON.stringify({
          suburbs: [
            {
              suburb: 'Sea Point',
              medianValueZar: 6200000,
              zarPerSqm: 45000,
              propertyCount: 1200,
              valueChangePct: 4.5,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { unmount } = await mountPalette(container);
  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
    assert.ok(input);

    // Search for a suburb present in both /api/suburbs and CADASTRE_PARCELS_STORE
    await act(async () => {
      setNativeInputValue(input, 'Sea Point');
    });

    // Wait for debounced suburb (300ms) and Algolia/cadastre (250ms) lookups
    await flush(450);

    const viewOnMapBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="View on map: Sea Point"]');
    assert.ok(viewOnMapBtn, 'expected View on map secondary button');
    assert.equal(
      viewOnMapBtn.closest('[role="option"]'),
      null,
      'View on map button must not be nested inside role="option"',
    );
    assert.equal(
      viewOnMapBtn.closest('[role="listbox"]'),
      null,
      'View on map button must not be inside role="listbox"',
    );

    const options = Array.from(dialog.querySelectorAll<HTMLElement>('[role="option"]'));
    assert.ok(options.length >= 1, 'expected selectable options for suburbs/parcels');

    const groups = Array.from(dialog.querySelectorAll<HTMLElement>('[role="group"][aria-labelledby]'));
    assert.ok(groups.length >= 1, 'expected category groups with aria-labelledby');
    for (const grp of groups) {
      const labelId = grp.getAttribute('aria-labelledby');
      assert.ok(labelId && dom.window.document.getElementById(labelId), 'group aria-labelledby must resolve');
    }

    await assertZeroAxeAriaViolations(dialog, 'populated suburbs and parcels state');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});

test('OmniSearchPalette announces loading, empty results, and voice toggle transitions in polite status region', async () => {
  const { dom, container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;

  let resolvePlacesFetch: ((value: Response) => void) | null = null;
  globalThis.fetch = (async (inputUrl: RequestInfo | URL) => {
    const url = String(inputUrl);
    if (url.includes('/api/maps/autocomplete')) {
      return await new Promise<Response>((resolve) => {
        resolvePlacesFetch = resolve;
      });
    }
    return new Response(JSON.stringify({ suburbs: [], hits: [], suggestions: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  // Mock Web Speech API on window
  let recognitionStartCount = 0;

  (dom.window as unknown as Record<string, unknown>).SpeechRecognition = class MockSpeechRecognition {
    lang = '';
    continuous = false;
    interimResults = false;
    onstart?: () => void;
    onend?: () => void;
    onerror?: () => void;
    onresult?: (e: unknown) => void;
    start() {
      recognitionStartCount += 1;
      this.onstart?.();
    }
    stop() {
      this.onend?.();
    }
  };

  const { unmount } = await mountPalette(container);
  try {
    const dialog = await openPaletteDialog(dom.window.document);
    const statusRegion = dialog.querySelector<HTMLElement>('[role="status"]');
    assert.ok(statusRegion, 'expected persistent polite status region');

    // Voice toggle aria-pressed + status announcements
    const voiceBtn = dialog.querySelector<HTMLButtonElement>('button[aria-label="Voice search"]');
    assert.ok(voiceBtn, 'expected Voice search toggle button');
    assert.equal(voiceBtn.getAttribute('type'), 'button');
    assert.equal(voiceBtn.getAttribute('aria-pressed'), 'false');

    await act(async () => {
      voiceBtn.click();
    });
    assert.equal(recognitionStartCount, 1, 'expected SpeechRecognition instance to start');
    assert.equal(voiceBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(statusRegion.textContent, 'Listening for voice search.');

    await act(async () => {
      voiceBtn.click();
    });
    assert.equal(voiceBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(statusRegion.textContent, 'Voice search stopped.');

    // Switch to Places mode and trigger pending fetch to verify loading status
    const placesChip = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button[type="button"]')).find((b) =>
      b.textContent?.includes('Places (Google)'),
    );
    assert.ok(placesChip, 'expected Places mode chip');
    await act(async () => {
      placesChip.click();
    });

    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]');
    assert.ok(input);
    await act(async () => {
      setNativeInputValue(input, 'zzzz-nonexistent-place-999');
    });

    // Wait past the 300ms Google Places debounce while fetch stays pending
    await flush(360);
    assert.equal(statusRegion.textContent, 'Searching results.');

    // Resolve fetch with empty suggestions -> empty state announcement
    await act(async () => {
      resolvePlacesFetch?.(
        new Response(JSON.stringify({ suggestions: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    });
    await flush(30);

    assert.equal(statusRegion.textContent, 'No results found for "zzzz-nonexistent-place-999".');
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    assert.equal(input.getAttribute('aria-activedescendant'), null);

    await assertZeroAxeAriaViolations(dialog, 'empty search results state');
  } finally {
    unmount();
    globalThis.fetch = originalFetch;
    cleanup();
  }
});
