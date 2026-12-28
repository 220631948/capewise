/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Combobox.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the shared WAI-ARIA 1.2 Combobox primitive
 *   and MunicipalitySelector integration verifying ArrowDown, ArrowUp,
 *   Home, End, Enter, Escape, aria-activedescendant, single-element
 *   role="option" rows, external role="status" announcements, and
 *   focus restoration.
 *
 * RESPONSIBILITIES:
 *   - Verify Combobox primitives are exported from @/components/ui
 *   - Verify ArrowDown, ArrowUp, Home, End update aria-activedescendant
 *   - Verify Enter selects the active option without a pointer
 *   - Verify Escape closes the listbox, clears aria-activedescendant, and invokes onEscape
 *   - Verify pointer click selects an option without losing selection on mousedown
 *   - Verify no <button> nests inside role="option"
 *   - Verify ComboboxStatus renders role="status" outside role="listbox"
 *   - Verify MunicipalitySelector exposes aria-controls, accessible listbox name,
 *     keyboard navigation, and restores focus to its trigger on close
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting Combobox and MunicipalitySelector WCAG 2.2
 *   Level A keyboard, ARIA, and focus-order contracts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/ui/Combobox, @/components/ui, @/components/map/MunicipalitySelector
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for Combobox primitive and MunicipalitySelector.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import {
  Combobox,
  ComboboxInput,
  ComboboxList,
  ComboboxOption,
  ComboboxStatus,
} from '@/components/ui/Combobox';
import { Combobox as BarrelCombobox } from '@/components/ui';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/planning',
  });
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    MutationObserver: g.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

interface DemoOption {
  id: string;
  label: string;
}

const DEMO_OPTIONS: DemoOption[] = [
  { id: 'erf-101', label: 'Erf 101 — Claremont' },
  { id: 'erf-202', label: 'Erf 202 — Rondebosch' },
  { id: 'erf-303', label: 'Erf 303 — Constantia' },
];

function DemoCombobox({
  options = DEMO_OPTIONS,
  isLoading = false,
  onSelectItem,
  onEscape,
}: {
  options?: DemoOption[];
  isLoading?: boolean;
  onSelectItem: (item: DemoOption) => void;
  onEscape?: () => void;
}) {
  const [open, setOpen] = useState(true);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const filtered = options.filter((o) => o.label.toLowerCase().includes(query.toLowerCase()));

  return (
    <Combobox
      open={open}
      onOpenChange={setOpen}
      listboxId="demo-erf-listbox"
      onEscape={onEscape}
    >
      <ComboboxInput
        id="demo-erf-input"
        aria-label="Search Erf"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
      />
      {open && (
        <div>
          <ComboboxList aria-label="Erf suggestions">
            {!isLoading &&
              filtered.map((item) => (
                <ComboboxOption
                  key={item.id}
                  value={item.id}
                  selected={selectedId === item.id}
                  onSelect={() => {
                    setSelectedId(item.id);
                    onSelectItem(item);
                    setOpen(false);
                  }}
                >
                  <span>{item.label}</span>
                </ComboboxOption>
              ))}
          </ComboboxList>
          {isLoading && <ComboboxStatus>Searching parcels…</ComboboxStatus>}
          {!isLoading && filtered.length === 0 && (
            <ComboboxStatus>No matching parcels found.</ComboboxStatus>
          )}
        </div>
      )}
    </Combobox>
  );
}

describe('Combobox primitive', () => {
  it('is re-exported from the UI barrel index', () => {
    assert.equal(BarrelCombobox, Combobox);
  });

  it('supports ArrowDown, ArrowUp, Home, End, aria-activedescendant, and Enter selection', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    const selected: DemoOption[] = [];

    try {
      await act(async () => {
        root.render(
          React.createElement(DemoCombobox, {
            onSelectItem: (item) => selected.push(item),
          })
        );
      });

      const input = env.container.querySelector<HTMLInputElement>('#demo-erf-input');
      assert.ok(input, 'ComboboxInput must render');
      assert.equal(input.getAttribute('role'), 'combobox');
      assert.equal(input.getAttribute('aria-autocomplete'), 'list');
      assert.equal(input.getAttribute('aria-controls'), 'demo-erf-listbox');
      assert.equal(input.getAttribute('aria-expanded'), 'true');
      assert.equal(input.getAttribute('aria-activedescendant'), null);

      const options = Array.from(env.container.querySelectorAll('[role="option"]')) as HTMLElement[];
      assert.equal(options.length, 3);
      for (const opt of options) {
        assert.equal(
          opt.querySelector('button'),
          null,
          'role="option" must be a single element without nested <button>'
        );
      }

      // ArrowDown -> first option
      await act(async () => {
        input.focus();
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });
      assert.equal(input.getAttribute('aria-activedescendant'), options[0].id);
      assert.equal(options[0].getAttribute('data-active'), 'true');

      // ArrowDown -> second option
      await act(async () => {
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });
      assert.equal(input.getAttribute('aria-activedescendant'), options[1].id);

      // End -> last option
      await act(async () => {
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      });
      assert.equal(input.getAttribute('aria-activedescendant'), options[2].id);

      // Home -> first option
      await act(async () => {
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      });
      assert.equal(input.getAttribute('aria-activedescendant'), options[0].id);

      // ArrowUp from first wraps to last option
      await act(async () => {
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      });
      assert.equal(input.getAttribute('aria-activedescendant'), options[2].id);

      // Enter selects last option (Erf 303)
      await act(async () => {
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      assert.equal(selected.length, 1);
      assert.equal(selected[0].id, 'erf-303');
      assert.equal(input.getAttribute('aria-expanded'), 'false');
      assert.equal(input.getAttribute('aria-activedescendant'), null);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('closes on Escape, clears aria-activedescendant, invokes onEscape, and keeps focus on input', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    let escaped = false;

    try {
      await act(async () => {
        root.render(
          React.createElement(DemoCombobox, {
            onSelectItem: () => {},
            onEscape: () => {
              escaped = true;
            },
          })
        );
      });

      const input = env.container.querySelector<HTMLInputElement>('#demo-erf-input')!;
      await act(async () => {
        input.focus();
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      });
      assert.ok(input.getAttribute('aria-activedescendant'));

      await act(async () => {
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });

      assert.equal(escaped, true);
      assert.equal(input.getAttribute('aria-expanded'), 'false');
      assert.equal(input.getAttribute('aria-activedescendant'), null);
      assert.equal(env.dom.window.document.activeElement, input);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('renders loading and empty announcements in external role="status" outside role="listbox"', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    try {
      // Loading state
      await act(async () => {
        root.render(
          React.createElement(DemoCombobox, {
            options: [],
            isLoading: true,
            onSelectItem: () => {},
          })
        );
      });

      const listbox = env.container.querySelector('[role="listbox"]');
      const status = env.container.querySelector('[role="status"]');
      assert.ok(listbox, 'role="listbox" must exist');
      assert.ok(status, 'external role="status" must render for loading state');
      assert.equal(listbox.contains(status), false, 'role="status" must sit outside role="listbox"');
      assert.ok(status.textContent?.includes('Searching parcels'));

      // Empty state
      await act(async () => {
        root.render(
          React.createElement(DemoCombobox, {
            options: [],
            isLoading: false,
            onSelectItem: () => {},
          })
        );
      });

      const emptyStatus = env.container.querySelector('[role="status"]');
      const emptyListbox = env.container.querySelector('[role="listbox"]');
      assert.ok(emptyStatus, 'external role="status" must render for empty state');
      assert.equal(emptyListbox?.contains(emptyStatus), false, 'empty status must sit outside role="listbox"');
      assert.ok(emptyStatus.textContent?.includes('No matching parcels found.'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('supports pointer click selection on ComboboxOption', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    const selected: DemoOption[] = [];

    try {
      await act(async () => {
        root.render(
          React.createElement(DemoCombobox, {
            onSelectItem: (item) => selected.push(item),
          })
        );
      });

      const secondOption = env.container.querySelectorAll<HTMLButtonElement>('[role="option"]')[1];
      assert.ok(secondOption);

      await act(async () => {
        secondOption.dispatchEvent(new env.dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        secondOption.click();
      });

      assert.equal(selected.length, 1);
      assert.equal(selected[0].id, 'erf-202');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});

describe('MunicipalitySelector combobox integration', () => {
  it('exposes aria-controls on trigger, supports keyboard filtering/selection, and restores focus to trigger on Escape and selection', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const { mapFilterStore } = await import('@/store/mapFilterStore');
    const { MunicipalitySelector } = await import('@/components/map/MunicipalitySelector');

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ municipalities: ['City of Cape Town', 'Stellenbosch', 'Drakenstein'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    mapFilterStore.clearMunicipality();
    await mapFilterStore.fetchMunicipalities();

    const root = createRoot(env.container);

    try {
      await act(async () => {
        root.render(React.createElement(MunicipalitySelector));
      });

      const trigger = env.container.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]');
      assert.ok(trigger, 'MunicipalitySelector trigger button must render');
      const controlsId = trigger.getAttribute('aria-controls');
      assert.ok(controlsId, 'Trigger must expose aria-controls');
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');

      // Open popup
      await act(async () => {
        trigger.click();
      });
      assert.equal(trigger.getAttribute('aria-expanded'), 'true');

      const listbox = env.dom.window.document.getElementById(controlsId);
      assert.ok(listbox, 'aria-controls must resolve to mounted role="listbox"');
      assert.equal(listbox.getAttribute('role'), 'listbox');
      assert.ok(listbox.getAttribute('aria-label'), 'Listbox must have an explicit aria-label');

      const input = env.container.querySelector<HTMLInputElement>('#municipality-search-input');
      assert.ok(input, 'Search input must render inside popup');
      assert.equal(env.dom.window.document.activeElement, input, 'Opening popup must focus search input');

      // Escape closes popup and restores focus to trigger
      await act(async () => {
        input.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(env.dom.window.document.activeElement, trigger, 'Escape must restore focus to trigger');

      // Reopen, navigate with ArrowDown + End, select with Enter -> restores focus to trigger
      await act(async () => {
        trigger.click();
      });
      const input2 = env.container.querySelector<HTMLInputElement>('#municipality-search-input')!;
      await act(async () => {
        input2.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      });
      await act(async () => {
        input2.dispatchEvent(new env.dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });

      assert.ok(
        mapFilterStore.getState().selectedMunicipality !== null,
        'Enter must select a municipality in mapFilterStore'
      );
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(env.dom.window.document.activeElement, trigger, 'Selection must restore focus to trigger');
    } finally {
      globalThis.fetch = prevFetch;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
