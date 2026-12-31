/**
 * ============================================================
 * FILE: src/components/landing/__tests__/HeroCopy.unit.test.tsx
 * PURPOSE:
 *   Unit tests for HeroCopy inline search classification, debounced and
 *   submit-time GET /api/suburbs?search=... lookups, updated ERF/suburb copy,
 *   and unfiltered /app/map OmniSearchPalette router-state handoff.
 *
 * RESPONSIBILITIES:
 *   - Verify classifyHeroSearchQuery routes ERF numbers to /app/map?erf=...
 *   - Verify classifyHeroSearchQuery routes suburbs to /app/areas/:areaId
 *   - Verify classifyHeroSearchQuery routes unmatched text to unfiltered /app/map
 *     with { initialSearchQuery } router state (never /app/map?location=...)
 *   - Verify HeroCopy placeholder and ARIA labels reflect ERF and suburb search
 *   - Verify HeroCopy debounces suburb autocomplete (>=300ms), resolves fast-typed
 *     suburbs on submit, and hands unmatched queries to /app/map router state
 *   - Verify combobox ARIA activedescendant, flat role="option" markup, blur dismissal,
 *     and persistent role="status" live announcements
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { HeroCopy, classifyHeroSearchQuery } from '../HeroCopy';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const domGlobalKeys = [
    'window',
    'document',
    'Event',
    'FocusEvent',
    'MouseEvent',
    'KeyboardEvent',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'SVGElement',
    'Document',
    'getComputedStyle',
  ] as const;

  const prevGlobals = new Map<string, unknown>();
  for (const key of domGlobalKeys) {
    prevGlobals.set(key, (globalThis as Record<string, unknown>)[key]);
    if (key === 'window') {
      (globalThis as Record<string, unknown>)[key] = dom.window;
    } else {
      (globalThis as Record<string, unknown>)[key] = (dom.window as unknown as Record<string, unknown>)[key];
    }
  }
  const prevRAF = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCAF = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of domGlobalKeys) {
      (globalThis as Record<string, unknown>)[key] = prevGlobals.get(key);
    }
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setNativeInputValue(input: HTMLInputElement, value: string, dom: JSDOM) {
  const descriptor = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value');
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

async function waitForDebounce() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 350));
  });
}

describe('classifyHeroSearchQuery', () => {
  it('routes ERF numbers to /app/map?erf=...', () => {
    assert.deepStrictEqual(classifyHeroSearchQuery('104958'), { to: '/app/map?erf=104958' });
    assert.deepStrictEqual(classifyHeroSearchQuery('ERF 104958'), { to: '/app/map?erf=104958' });
    assert.deepStrictEqual(classifyHeroSearchQuery('erf #4521-1'), { to: '/app/map?erf=4521-1' });
  });

  it('routes matched suburbs to /app/areas/:areaId', () => {
    assert.deepStrictEqual(classifyHeroSearchQuery('Claremont', 'CLAREMONT'), { to: '/app/areas/claremont' });
    assert.deepStrictEqual(classifyHeroSearchQuery('Sea Point', 'SEA POINT'), { to: '/app/areas/sea-point' });
    assert.deepStrictEqual(classifyHeroSearchQuery('Bo-Kaap', 'BO-KAAP'), { to: '/app/areas/bo-kaap' });
  });

  it('routes unmatched street/text queries to unfiltered /app/map with initialSearchQuery state (never ?location=...)', () => {
    assert.deepStrictEqual(classifyHeroSearchQuery('12 Kloof Street, Gardens'), {
      to: '/app/map',
      state: { initialSearchQuery: '12 Kloof Street, Gardens' },
    });
    assert.deepStrictEqual(classifyHeroSearchQuery(''), { to: '/app/map' });
  });
});

describe('HeroCopy inline search form', () => {
  it('renders ERF and suburb search copy and ARIA labels without promising street geocoding', async () => {
    await withDom(async ({ container, render }) => {
      await render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(HeroCopy),
        ),
      );

      const form = container.querySelector('form[role="search"]');
      const label = container.querySelector('label');
      const input = container.querySelector('input[type="search"]') as HTMLInputElement | null;

      assert.ok(form, 'must render search form');
      assert.ok(label, 'must render accessible label');
      assert.ok(input, 'must render search input');

      assert.match(form!.getAttribute('aria-label') ?? '', /erf/i);
      assert.match(form!.getAttribute('aria-label') ?? '', /suburb/i);
      assert.doesNotMatch(form!.getAttribute('aria-label') ?? '', /street/i);

      assert.match(label!.textContent ?? '', /erf/i);
      assert.match(label!.textContent ?? '', /suburb/i);
      assert.doesNotMatch(label!.textContent ?? '', /street/i);

      assert.match(input!.placeholder, /erf/i);
      assert.match(input!.placeholder, /suburb/i);
      assert.doesNotMatch(input!.placeholder, /street/i);
    });
  });

  it('debounces suburb suggestions via GET /api/suburbs, renders flat role="option" items without nested buttons, and navigates on mouse selection', async () => {
    const originalFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      return new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement | null;
        assert.ok(input, 'must render inline search input');

        await act(async () => {
          input!.focus();
          setNativeInputValue(input!, 'Clar', dom);
        });

        // Must NOT fire immediately before 300ms debounce
        assert.strictEqual(fetchedUrls.length, 0, 'suburb autocomplete must debounce at least 300ms');

        await waitForDebounce();

        assert.strictEqual(fetchedUrls.length, 1, 'should call GET /api/suburbs once after debounce');
        assert.ok(
          fetchedUrls[0].includes('/api/suburbs?search=Clar'),
          `expected /api/suburbs?search=Clar, got ${fetchedUrls[0]}`,
        );

        const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLElement[];
        assert.strictEqual(options.length, 2, 'must render 2 flat role="option" elements');
        for (const option of options) {
          assert.strictEqual(option.querySelector('button'), null, 'role="option" must not nest <button>');
          assert.strictEqual(option.tabIndex, -1, 'role="option" must have tabIndex=-1');
          assert.ok(option.id.length > 0, 'role="option" must have a unique id');
        }
        assert.notStrictEqual(options[0].id, options[1].id, 'option ids must be unique');

        const claremontOption = options.find((el) => el.textContent?.includes('CLAREMONT'));
        assert.ok(claremontOption, 'must render CLAREMONT suburb suggestion');

        // Verify mousedown prevents default (preventing blur cancellation) and selects the suburb
        const mouseDownEvent = new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true });
        await act(async () => {
          claremontOption!.dispatchEvent(mouseDownEvent);
        });
        assert.strictEqual(mouseDownEvent.defaultPrevented, true, 'mousedown on option must prevent default');
        assert.strictEqual(currentRoute, '/app/areas/claremont');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('updates aria-activedescendant on ArrowDown, ArrowUp, and clears it on Escape', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Clar', dom);
        });
        await waitForDebounce();

        const options = Array.from(container.querySelectorAll('[role="option"]')) as HTMLElement[];
        assert.strictEqual(options.length, 2);
        assert.strictEqual(input.getAttribute('aria-expanded'), 'true');
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

        // ArrowDown -> first option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[0].id);
        assert.strictEqual(options[0].getAttribute('aria-selected'), 'true');
        assert.strictEqual(options[1].getAttribute('aria-selected'), 'false');

        // ArrowDown -> second option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[1].id);
        assert.strictEqual(options[1].getAttribute('aria-selected'), 'true');

        // ArrowUp -> back to first option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[0].id);

        // ArrowUp from first -> wraps to last option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(input.getAttribute('aria-activedescendant'), options[1].id);

        // Escape -> closes listbox and clears aria-activedescendant
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        });
        assert.strictEqual(container.querySelector('[role="listbox"]'), null);
        assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('closes the listbox and resets activeIndex when focus blurs to the Search button or external elements', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;
        const submitButton = container.querySelector('button[type="submit"]') as HTMLButtonElement;
        assert.ok(submitButton, 'must render Search submit button');

        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Clar', dom);
        });
        await waitForDebounce();

        // Highlight first option
        await act(async () => {
          input.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
        });
        assert.ok(container.querySelector('[role="listbox"]'), 'listbox should be open');
        assert.ok(input.getAttribute('aria-activedescendant'), 'active option should be set');

        // Blur into an option inside the listbox should keep it open
        const firstOption = container.querySelector('[role="option"]') as HTMLElement;
        await act(async () => {
          input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true, relatedTarget: firstOption }));
        });
        assert.ok(container.querySelector('[role="listbox"]'), 'listbox stays open when focus moves inside listbox');

        // Blur to Search submit button (outside listbox) should close listbox and clear active option
        await act(async () => {
          submitButton.focus();
        });
        assert.strictEqual(container.querySelector('[role="listbox"]'), null, 'listbox must close on blur to Search button');
        assert.strictEqual(input.getAttribute('aria-expanded'), 'false');
        assert.strictEqual(input.getAttribute('aria-activedescendant'), null);

        // Re-open on focus, then blur to null relatedTarget should also close listbox
        await act(async () => {
          input.focus();
        });
        assert.ok(container.querySelector('[role="listbox"]'), 'listbox re-opens on focus');
        await act(async () => {
          input.dispatchEvent(new dom.window.FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
        });
        assert.strictEqual(container.querySelector('[role="listbox"]'), null, 'listbox must close on blur with null relatedTarget');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('announces match count, zero-match fallback, load error, and clears status for short or ERF queries in a persistent role="status" region', async () => {
    const originalFetch = globalThis.fetch;
    let nextResponse: () => Promise<Response> = async () =>
      new Response(
        JSON.stringify({
          suburbs: [
            { suburb: 'CLAREMONT', propertyCount: 2100 },
            { suburb: 'CLAREMONT UPPER', propertyCount: 410 },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    globalThis.fetch = (async () => nextResponse()) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(HeroCopy),
          ),
        );

        const statusRegion = container.querySelector('[role="status"]') as HTMLElement | null;
        assert.ok(statusRegion, 'role="status" live region must be persistently mounted');
        assert.strictEqual(statusRegion.getAttribute('aria-live'), 'polite');
        assert.strictEqual(statusRegion.getAttribute('aria-atomic'), 'true');
        assert.strictEqual(statusRegion.textContent?.trim(), '', 'status region starts empty');

        const input = container.querySelector('input[role="combobox"]') as HTMLInputElement;

        // 1. Match count announcement
        await act(async () => {
          input.focus();
          setNativeInputValue(input, 'Clar', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /2 matching suburbs/i);

        // 2. Zero-match fallback announcement
        nextResponse = async () =>
          new Response(JSON.stringify({ suburbs: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        await act(async () => {
          setNativeInputValue(input, 'Zzznone', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /No matching suburbs found/i);

        // 3. Load error announcement
        nextResponse = async () => new Response('Server error', { status: 500 });
        await act(async () => {
          setNativeInputValue(input, 'Sea Point', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /Unable to load suburb suggestions/i);

        // 4. ERF query clears status
        await act(async () => {
          setNativeInputValue(input, '104958', dom);
        });
        assert.strictEqual(statusRegion.textContent?.trim(), '', 'ERF query must clear status message');

        // 5. Short query (< 2 chars) clears status
        nextResponse = async () =>
          new Response(JSON.stringify({ suburbs: [{ suburb: 'GARDENS' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        await act(async () => {
          setNativeInputValue(input, 'Ga', dom);
        });
        await waitForDebounce();
        assert.match(statusRegion.textContent ?? '', /1 matching suburb\b/i);

        await act(async () => {
          setNativeInputValue(input, 'G', dom);
        });
        assert.strictEqual(statusRegion.textContent?.trim(), '', 'short query must clear status message');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('resolves fast-typed suburb on immediate submit before 300ms debounce fires', async () => {
    const originalFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      fetchedUrls.push(url);
      return new Response(
        JSON.stringify({
          suburbs: [{ suburb: 'CLAREMONT', propertyCount: 2100 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        let currentState: unknown = null;
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          currentState = loc.state;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, 'Claremont', dom);
        });

        // Submit immediately before 300ms debounce resolves
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(fetchedUrls.length, 1);
        assert.ok(
          fetchedUrls[0].includes('/api/suburbs?search=Claremont&pageSize=6'),
          `expected submit-time /api/suburbs lookup, got ${fetchedUrls[0]}`,
        );
        assert.strictEqual(currentRoute, '/app/areas/claremont');
        assert.strictEqual(currentState, null);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('hands unmatched street queries to unfiltered /app/map with initialSearchQuery router state', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ suburbs: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        let currentState: unknown = null;
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          currentState = loc.state;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, '12 Kloof Street, Gardens', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(currentRoute, '/app/map');
        assert.deepStrictEqual(currentState, { initialSearchQuery: '12 Kloof Street, Gardens' });
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('routes ERF queries directly to /app/map?erf=... without calling /api/suburbs', async () => {
    const originalFetch = globalThis.fetch;
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return new Response(JSON.stringify({ suburbs: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      await withDom(async ({ dom, container, render }) => {
        let currentRoute = '/';
        const LocationSpy = () => {
          const loc = useLocation();
          currentRoute = `${loc.pathname}${loc.search}`;
          return null;
        };

        await render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/'] },
            React.createElement(LocationSpy),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: '/', element: React.createElement(HeroCopy) }),
              React.createElement(Route, { path: '*', element: React.createElement('div', null, 'Navigated') }),
            ),
          ),
        );

        const input = container.querySelector('input[type="search"]') as HTMLInputElement;
        const form = container.querySelector('form[role="search"]') as HTMLFormElement;

        await act(async () => {
          setNativeInputValue(input, 'ERF 104958', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.strictEqual(fetchCalls, 0);
        assert.strictEqual(currentRoute, '/app/map?erf=104958');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
