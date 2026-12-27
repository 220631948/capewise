/**
 * ============================================================
 * FILE: src/components/deals/__tests__/AddDealDialog.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AddDealDialog verifying real save error reporting,
 *   form state preservation on rejected createDeal, plain-language
 *   error formatting, synchronous re-entrancy locking on double-click,
 *   and close-prevention while a write is in flight.
 *
 * RESPONSIBILITIES:
 *   - Verify rejected createDeal keeps AddDealDialog open with all inputs intact
 *   - Verify inline destructive alert renders plain-language error and no fake toast fires
 *   - Verify clicking Save after failure retries and completes cleanly
 *   - Verify rapid double-click invokes createDeal once and disables Cancel/Save while pending
 *   - Verify formatDealErrorMessage strips stack traces and Firestore error codes
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/deals/AddDealDialog.tsx and
 *   src/components/deals/dealErrorUtils.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter test harness for Radix Dialog
 *   - Behavioral tests for rejection, retry, and concurrency guard
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../AddDealDialog, ../dealErrorUtils, @/components/ui/useToast, @/hooks/useDeals
 *
 * DATA FLOW:
 *   Input: simulated form entries and deferred/rejected onCreateDeal mocks
 *   Output: assertions on DOM state, inputs, inline alert, and toast queue
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created unit test suite for AddDealDialog error handling and mutation guards.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/deals/__tests__/AddDealDialog.unit.test.tsx`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AddDealDialog } from '../AddDealDialog';
import { formatDealErrorMessage } from '../dealErrorUtils';
import { AuthContext } from '@/contexts/AuthContext';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';
import { useToast } from '@/components/ui/useToast';
import { DealMutationError } from '@/hooks/useDeals';

function TestProviders({ children }: { children: React.ReactNode }) {
  return React.createElement(
    AuthContext.Provider,
    { value: { user: null } as never },
    React.createElement(
      WorkspaceContext.Provider,
      { value: { activeProject: null } as never },
      React.createElement(MemoryRouter, { initialEntries: ['/app/deals'] }, children),
    ),
  );
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/deals',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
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
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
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

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? (el.ownerDocument.defaultView as Window & typeof globalThis).HTMLTextAreaElement.prototype
      : (el.ownerDocument.defaultView as Window & typeof globalThis).HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new el.ownerDocument.defaultView!.Event('input', { bubbles: true }));
}

test('formatDealErrorMessage strips stack traces and translates Firestore codes to plain language', () => {
  assert.equal(
    formatDealErrorMessage(new Error('FirebaseError: Missing or insufficient permissions. (permission-denied)'), 'Fallback'),
    'You do not have permission to save this deal. Check your workspace access and try again.',
  );
  assert.equal(
    formatDealErrorMessage(new Error('Connection lost\n    at Object.save (/app/src/hooks/useDeals.ts:181:15)'), 'Fallback'),
    'Connection lost',
  );
  assert.equal(
    formatDealErrorMessage(new Error('   '), 'Fallback message'),
    'Fallback message',
  );
});

test('AddDealDialog keeps dialog open with preserved form state and inline error on createDeal rejection, then retries cleanly', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];
  let dismissAll!: () => void;
  let closeCalls = 0;
  const successIds: string[] = [];
  let attempt = 0;

  function ToastObserver() {
    const { toasts, dismiss } = useToast();
    latestToasts = toasts;
    dismissAll = () => dismiss();
    return null;
  }

  const onCreateDeal = async () => {
    attempt += 1;
    if (attempt === 1) {
      throw new DealMutationError('create', 'Firestore write failed: service unavailable (unavailable)');
    }
    return 'deal-saved-123';
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          TestProviders,
          null,
          React.createElement(ToastObserver),
          React.createElement(AddDealDialog, {
            isOpen: true,
            onClose: () => {
              closeCalls += 1;
            },
            onSuccess: (id) => {
              successIds.push(id);
            },
            onCreateDeal,
            lookupParcelOverride: async () => null,
          }),
        ),
      );
    });

    await act(async () => {
      dismissAll();
    });

    const doc = dom.window.document;
    const projectInput = doc.getElementById('modal-deal-projectName') as HTMLInputElement;
    const parcelInput = doc.getElementById('modal-deal-parcelId') as HTMLInputElement;
    const addressInput = doc.getElementById('modal-deal-address') as HTMLInputElement;
    const valueInput = doc.getElementById('modal-deal-value') as HTMLInputElement;
    const notesInput = doc.getElementById('modal-deal-notes') as HTMLTextAreaElement;

    assert.ok(projectInput && parcelInput && addressInput && valueInput && notesInput, 'all form inputs should render');

    await act(async () => {
      setNativeValue(projectInput, 'Claremont Mixed-Use Parcel');
      setNativeValue(parcelInput, 'Erf 4421');
      setNativeValue(addressInput, '12 Main Rd, Claremont');
      setNativeValue(valueInput, '4500000');
      setNativeValue(notesInput, 'GR4 zoning with transit corridor upside');
    });

    const form = doc.querySelector('form') as HTMLFormElement;
    assert.ok(form, 'form should be rendered in dialog');

    // First attempt: rejects
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(attempt, 1);
    assert.equal(closeCalls, 0, 'dialog must stay open on createDeal rejection');
    assert.equal(successIds.length, 0);

    // Form fields must retain every entered value
    assert.equal(projectInput.value, 'Claremont Mixed-Use Parcel');
    assert.equal(parcelInput.value, 'Erf 4421');
    assert.equal(addressInput.value, '12 Main Rd, Claremont');
    assert.equal(valueInput.value, '4500000');
    assert.equal(notesInput.value, 'GR4 zoning with transit corridor upside');

    // Inline destructive alert must appear with plain-language reason
    const alertEl = doc.querySelector('[role="alert"]');
    assert.ok(alertEl, 'inline error alert must be rendered');
    assert.match(alertEl.textContent ?? '', /Could not save deal/i);
    assert.match(alertEl.textContent ?? '', /temporarily unavailable/i);
    assert.doesNotMatch(alertEl.textContent ?? '', /\(unavailable\)/i, 'raw Firestore code must not leak');

    // No fake "Deal staged locally" toast
    assert.equal(
      latestToasts.some((t) => String(t.description ?? '').includes('staged locally')),
      false,
      'fake local staging toast must not fire',
    );

    // Second attempt: clicking Save retries and succeeds
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(attempt, 2);
    assert.equal(closeCalls, 1, 'dialog should close after retry succeeds');
    assert.deepEqual(successIds, ['deal-saved-123']);
    assert.equal(
      latestToasts.some((t) => String(t.title ?? '') === 'Deal Registered with Evidence Dossier'),
      true,
      'success toast should appear after retry succeeds',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('AddDealDialog blocks rapid double-click submissions and prevents closing while a write is in flight', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  let createCalls = 0;
  let closeCalls = 0;
  let resolveCreate!: (id: string) => void;

  const onCreateDeal = () => {
    createCalls += 1;
    return new Promise<string>((resolve) => {
      resolveCreate = resolve;
    });
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          TestProviders,
          null,
          React.createElement(AddDealDialog, {
            isOpen: true,
            onClose: () => {
              closeCalls += 1;
            },
            initialData: {
              projectName: 'Sea Point Assembly',
              parcelId: 'Erf 8810',
            },
            onCreateDeal,
            lookupParcelOverride: async () => null,
          }),
        ),
      );
    });

    const doc = dom.window.document;
    const form = doc.querySelector('form') as HTMLFormElement;
    assert.ok(form);

    // Fire two submits synchronously in the same tick
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    });

    assert.equal(createCalls, 1, 're-entrant submit must be blocked synchronously');

    const buttons = Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[];
    const cancelBtn = buttons.find((b) => b.textContent?.trim() === 'Cancel');
    const submitBtn = buttons.find((b) => b.type === 'submit');

    assert.ok(cancelBtn && submitBtn, 'Cancel and submit buttons must exist');
    assert.equal(cancelBtn.disabled, true, 'Cancel button must be disabled while submitting');
    assert.equal(submitBtn.disabled, true, 'Submit button must be disabled while submitting');
    assert.equal(submitBtn.getAttribute('aria-busy'), 'true');
    assert.match(submitBtn.textContent ?? '', /Saving/i);

    // Clicking disabled Cancel must not close dialog
    await act(async () => {
      cancelBtn.click();
    });
    assert.equal(closeCalls, 0, 'modal must not close while write is in flight');

    // Finish write
    await act(async () => {
      resolveCreate('deal-8810');
      await Promise.resolve();
    });

    assert.equal(closeCalls, 1, 'modal closes once write resolves');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('AddDealDialog hydrates ZoningEnvelopeSnapshot from parcel lookup and never infers zoning from free-text notes', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const capturedPayloads: Array<Record<string, unknown>> = [];

  try {
    await act(async () => {
      root.render(
        React.createElement(
          TestProviders,
          null,
          React.createElement(AddDealDialog, {
            isOpen: true,
            onClose: () => {},
            lookupParcelOverride: async (erfNumber: string) => ({
              parcelId: `parcel-${erfNumber}`,
              erfNumber,
              sg26Code: 'C01600070000123400000',
              suburb: 'Woodstock',
              municipality: 'City of Cape Town',
              address: '45 Albert Rd, Woodstock',
              zoningCode: 'MU2',
              zoningDescription: 'Mixed Use 2',
              extentM2: 1450,
              municipalValuationZar: 12000000,
              coordinates: [18.4485, -33.9275] as [number, number],
              center: { lng: 18.4485, lat: -33.9275 },
              provenance: 'live-cadastre' as const,
              isDemoFixture: false,
              sourceLabel: 'City of Cape Town Open Data Portal',
            }),
            onCreateDeal: async (payload) => {
              capturedPayloads.push(payload as unknown as Record<string, unknown>);
              return 'deal-mu2-1';
            },
          }),
        ),
      );
    });

    const doc = dom.window.document;
    const projectInput = doc.getElementById('modal-deal-projectName') as HTMLInputElement;
    const parcelInput = doc.getElementById('modal-deal-parcelId') as HTMLInputElement;
    const valueInput = doc.getElementById('modal-deal-value') as HTMLInputElement;
    const notesInput = doc.getElementById('modal-deal-notes') as HTMLTextAreaElement;
    const lookupBtn = doc.querySelector(
      'button[aria-label="Look up parcel zoning"]',
    ) as HTMLButtonElement | null;

    assert.ok(lookupBtn, 'Lookup button must be rendered');

    await act(async () => {
      setNativeValue(projectInput, 'Woodstock Mixed-Use');
      setNativeValue(parcelInput, 'Erf 1234');
      setNativeValue(valueInput, '12000000');
      // Free-text notes containing misleading keywords that must NOT alter zoning
      setNativeValue(notesInput, 'municipal agent multi garage commercial note');
    });

    await act(async () => {
      lookupBtn.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    const zoningSelect = doc.getElementById('modal-deal-zoningCode') as HTMLSelectElement;
    assert.equal(zoningSelect.value, 'MU2', 'parcel lookup should hydrate zoning selector to MU2');
    const previewToggle = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      /Preview Evidence/i.test(b.textContent ?? ''),
    );
    assert.ok(previewToggle, 'Preview Evidence toggle should render');
    await act(async () => {
      previewToggle.click();
    });
    assert.match(doc.body.textContent ?? '', /MU2 · FAR 2\.5/i, 'evidence preview should show hydrated MU2 FAR');

    const form = doc.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(capturedPayloads.length, 1);
    const saved = capturedPayloads[0] as {
      zoningCode?: string;
      coordinates?: [number, number];
      evidenceDossier?: {
        zoningEnvelope?: {
          zoningCode: string;
          floorFactor: number;
          maxHeightMeters: number;
          maxCoveragePercent: number;
          primaryPermittedUses: string[];
        };
      };
    };
    assert.equal(saved.zoningCode, 'MU2');
    assert.deepEqual(saved.coordinates, [18.4485, -33.9275]);
    assert.ok(saved.evidenceDossier?.zoningEnvelope, 'hydrated parcel must populate evidenceDossier.zoningEnvelope');
    assert.equal(saved.evidenceDossier.zoningEnvelope.zoningCode, 'MU2');
    assert.equal(saved.evidenceDossier.zoningEnvelope.floorFactor, 2.5);
    assert.equal(saved.evidenceDossier.zoningEnvelope.maxHeightMeters, 25);
    assert.equal(saved.evidenceDossier.zoningEnvelope.maxCoveragePercent, 75);
    assert.ok(saved.evidenceDossier.zoningEnvelope.primaryPermittedUses.length > 0);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('AddDealDialog keeps zoning UNVERIFIED when parcel lookup misses and ignores free-text notes for CoCT underwriting', async () => {
  const { dom, container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(container);

  const capturedPayloads: Array<Record<string, unknown>> = [];

  try {
    await act(async () => {
      root.render(
        React.createElement(
          TestProviders,
          null,
          React.createElement(AddDealDialog, {
            isOpen: true,
            onClose: () => {},
            lookupParcelOverride: async () => null,
            onCreateDeal: async (payload) => {
              capturedPayloads.push(payload as unknown as Record<string, unknown>);
              return 'deal-unverified-1';
            },
          }),
        ),
      );
    });

    const doc = dom.window.document;
    const projectInput = doc.getElementById('modal-deal-projectName') as HTMLInputElement;
    const parcelInput = doc.getElementById('modal-deal-parcelId') as HTMLInputElement;
    const valueInput = doc.getElementById('modal-deal-value') as HTMLInputElement;
    const notesInput = doc.getElementById('modal-deal-notes') as HTMLTextAreaElement;

    await act(async () => {
      setNativeValue(projectInput, 'Unverified Site');
      setNativeValue(parcelInput, 'Erf 999999');
      setNativeValue(valueInput, '5000000');
      setNativeValue(notesInput, 'commercial municipal garage multi agent industrial');
    });

    const previewToggle = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      /Preview Evidence/i.test(b.textContent ?? ''),
    );
    assert.ok(previewToggle, 'Preview Evidence toggle should render');
    await act(async () => {
      previewToggle.click();
    });

    // Evidence preview must show Unverified and NEVER fabricate GR4 / FAR 1.5
    const bodyBefore = doc.body.textContent ?? '';
    assert.match(bodyBefore, /Unverified/i);
    assert.doesNotMatch(bodyBefore, /GR4 · FAR 1\.5/i);
    // CoCT underwriting must stay on Residential (no commercial/industrial inference from notes)
    assert.match(bodyBefore, /Residential SR\/GR/i);
    assert.doesNotMatch(bodyBefore, /Zoning Tariff Scheme:\s*Commercial/i);

    const form = doc.querySelector('form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
      await Promise.resolve();
    });

    assert.equal(capturedPayloads.length, 1);
    const saved = capturedPayloads[0] as {
      zoningCode?: string;
      evidenceDossier?: { zoningEnvelope?: unknown };
    };
    assert.equal(saved.zoningCode, 'UNVERIFIED', 'UNVERIFIED selection must store explicit UNVERIFIED sentinel');
    assert.equal(
      saved.evidenceDossier?.zoningEnvelope,
      undefined,
      'unmatched parcel with UNVERIFIED selection must leave zoningEnvelope undefined',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
