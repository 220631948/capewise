/*
 * FILE: src/components/map/__tests__/OsintVerificationModal.unit.test.tsx
 * PURPOSE: Strictly offline JSDOM unit tests for OsintVerificationModal
 *   (null guard, no auto-verify on mount, coordinate & reason validation,
 *   explicit user submission, and error handling).
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';

interface MountedUi {
  container: HTMLDivElement;
  root: Root;
  dom: JSDOM;
}

const mounted: MountedUi[] = [];

function setupDom(): JSDOM {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  return dom;
}

function cleanupDom(): void {
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (!entry) continue;
    act(() => {
      entry.root.unmount();
    });
    entry.container.remove();
    entry.dom.window.close();
  }
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof globalThis.HTMLTextAreaElement
      ? globalThis.HTMLTextAreaElement.prototype
      : globalThis.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
}

function findButtonByText(doc: Document, label: string): HTMLButtonElement | null {
  const buttons = Array.from(doc.querySelectorAll('button'));
  return (buttons.find((b) => (b.textContent ?? '').includes(label)) as HTMLButtonElement | undefined) ?? null;
}

describe('OsintVerificationModal', () => {
  afterEach(() => {
    cleanupDom();
  });

  async function renderModal(options: {
    isOpen: boolean;
    onClose: () => void;
    featureInfo: { layerId: string; feature: Record<string, unknown> } | null;
    onVerifyComplete?: () => void;
    saveVerificationOverride?: (
      layerId: string,
      featureId: string,
      originalCoords: [number, number],
      newCoords: [number, number],
      reason: string
    ) => Promise<void>;
    user?: { uid: string } | null;
  }): Promise<{ dom: JSDOM; container: HTMLDivElement; getToasts: () => Array<{ title?: unknown; description?: unknown; variant?: unknown }> }> {
    const dom = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { AuthContext } = await import('@/contexts/AuthContext');
    const { useToast } = await import('@/components/ui/useToast');
    const { OsintVerificationModal } = await import('../OsintVerificationModal');

    let latestToasts: Array<{ title?: unknown; description?: unknown; variant?: unknown }> = [];
    function ToastObserver() {
      const { toasts } = useToast();
      latestToasts = toasts;
      return null;
    }

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    mounted.push({ container, root, dom });

    const authValue = {
      user: options.user === undefined ? { uid: 'analyst-1' } : options.user,
    } as unknown as React.ContextType<typeof AuthContext>;

    const modalProps = {
      isOpen: options.isOpen,
      onClose: options.onClose,
      featureInfo: options.featureInfo,
      ...(options.onVerifyComplete ? { onVerifyComplete: options.onVerifyComplete } : {}),
      ...(options.saveVerificationOverride
        ? { saveVerificationOverride: options.saveVerificationOverride }
        : {}),
    };

    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: authValue },
          React.createElement(ToastObserver),
          React.createElement(OsintVerificationModal, modalProps)
        )
      );
    });

    return { dom, container, getToasts: () => latestToasts };
  }

  it('renders nothing when featureInfo is null', async () => {
    const { container } = await renderModal({
      isOpen: true,
      onClose: () => {},
      featureInfo: null,
    });
    assert.equal(container.innerHTML, '');
  });

  it('does not auto-verify on mount and keeps Save Correction disabled until reason is entered', async () => {
    let saveCalls = 0;
    const { dom } = await renderModal({
      isOpen: true,
      onClose: () => {},
      featureInfo: {
        layerId: 'layer-cct_parcels',
        feature: {
          properties: { OBJECTID: 77 },
          geometry: { coordinates: [18.423, -33.918] },
        },
      },
      saveVerificationOverride: async () => {
        saveCalls += 1;
      },
    });

    assert.equal(saveCalls, 0, 'modal must never auto-verify on mount');
    const saveBtn = findButtonByText(dom.window.document, 'Save Correction');
    assert.ok(saveBtn, 'expected Save Correction button');
    assert.equal(saveBtn.disabled, true);
  });

  it('emits Invalid Coordinates warning toast and skips persistence when coordinates are empty/NaN', async () => {
    let saveCalls = 0;
    const { dom, getToasts } = await renderModal({
      isOpen: true,
      onClose: () => {},
      featureInfo: {
        layerId: 'layer-cct_parcels',
        feature: {
          properties: { OBJECTID: 88 },
          geometry: { coordinates: [18.423, -33.918] },
        },
      },
      saveVerificationOverride: async () => {
        saveCalls += 1;
      },
    });

    const inputs = Array.from(dom.window.document.querySelectorAll('input')) as HTMLInputElement[];
    const textarea = dom.window.document.querySelector('textarea');
    assert.equal(inputs.length, 2);
    assert.ok(textarea, 'expected reason textarea');

    await act(async () => {
      setNativeValue(inputs[0], '');
      setNativeValue(textarea, 'Confirmed via street view');
    });

    const saveBtn = findButtonByText(dom.window.document, 'Save Correction');
    assert.ok(saveBtn);
    assert.equal(saveBtn.disabled, false);

    await act(async () => {
      saveBtn.click();
    });

    assert.equal(saveCalls, 0);
    const warningToast = getToasts().find((t) => t.title === 'Invalid Coordinates');
    assert.ok(warningToast, 'expected Invalid Coordinates toast');
    assert.equal(warningToast.variant, 'warning');
  });

  it('persists stripped layerId, feature id, [lng, lat] coordinates, and reason on explicit submit', async () => {
    const calls: Array<{
      layerId: string;
      featureId: string;
      originalCoords: [number, number];
      newCoords: [number, number];
      reason: string;
    }> = [];
    let verifyCompleteCalls = 0;
    let closeCalls = 0;

    const { dom, getToasts } = await renderModal({
      isOpen: true,
      onClose: () => {
        closeCalls += 1;
      },
      onVerifyComplete: () => {
        verifyCompleteCalls += 1;
      },
      featureInfo: {
        layerId: 'layer-cct_zoning',
        feature: {
          properties: { OBJECTID: 404 },
          geometry: { coordinates: [18.423, -33.918] },
        },
      },
      saveVerificationOverride: async (layerId, featureId, originalCoords, newCoords, reason) => {
        calls.push({ layerId, featureId, originalCoords, newCoords, reason });
      },
    });

    const inputs = Array.from(dom.window.document.querySelectorAll('input')) as HTMLInputElement[];
    const textarea = dom.window.document.querySelector('textarea');
    assert.ok(textarea);

    await act(async () => {
      setNativeValue(inputs[0], '-33.9195');
      setNativeValue(inputs[1], '18.4245');
      setNativeValue(textarea, 'Confirmed entrance shifted 20m north');
    });

    const saveBtn = findButtonByText(dom.window.document, 'Save Correction');
    assert.ok(saveBtn);

    await act(async () => {
      saveBtn.click();
    });

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      layerId: 'cct_zoning',
      featureId: '404',
      originalCoords: [18.423, -33.918],
      newCoords: [18.4245, -33.9195],
      reason: 'Confirmed entrance shifted 20m north',
    });
    assert.equal(verifyCompleteCalls, 1);
    assert.equal(closeCalls, 1);
    const successToast = getToasts().find((t) => t.title === 'Location Corrected');
    assert.ok(successToast, 'expected Location Corrected toast');
    assert.equal(successToast.variant, 'success');
  });

  it('surfaces destructive error toast when unauthenticated user attempts to save', async () => {
    let verifyCompleteCalls = 0;
    let closeCalls = 0;

    const { dom, getToasts } = await renderModal({
      isOpen: true,
      onClose: () => {
        closeCalls += 1;
      },
      onVerifyComplete: () => {
        verifyCompleteCalls += 1;
      },
      featureInfo: {
        layerId: 'layer-cct_zoning',
        feature: {
          properties: { id: 'feat-99' },
          geometry: { coordinates: [18.42, -33.92] },
        },
      },
      user: null,
    });

    const textarea = dom.window.document.querySelector('textarea');
    assert.ok(textarea);

    await act(async () => {
      setNativeValue(textarea, 'Unauthenticated attempt');
    });

    const saveBtn = findButtonByText(dom.window.document, 'Save Correction');
    assert.ok(saveBtn);

    await act(async () => {
      saveBtn.click();
    });

    assert.equal(verifyCompleteCalls, 0);
    assert.equal(closeCalls, 0);
    const errorToast = getToasts().find((t) => t.title === 'Error Saving Location');
    assert.ok(errorToast, 'expected Error Saving Location toast');
    assert.equal(errorToast.variant, 'destructive');
    assert.equal(errorToast.description, 'Must be logged in');
  });
});
