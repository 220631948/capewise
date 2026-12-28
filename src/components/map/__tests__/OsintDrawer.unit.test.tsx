/*
 * FILE: src/components/map/__tests__/OsintDrawer.unit.test.tsx
 * PURPOSE: Strictly offline JSDOM unit tests for OsintDrawer (null/closed guards,
 *   raw metadata filtering, tablist/tab aria-selected semantics, advisory vs verified
 *   tagging, external comparison links, and location correction action).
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
  g.localStorage = dom.window.localStorage;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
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

async function renderDrawer(props: {
  isOpen: boolean;
  onClose: () => void;
  featureInfo: { layerId: string; feature: Record<string, unknown> } | null;
  onInitiateLocationCorrection: () => void;
}): Promise<{ container: HTMLDivElement; dom: JSDOM }> {
  const dom = setupDom();
  const { createRoot } = await import('react-dom/client');
  const { ProfileContext } = await import('@/contexts/useProfile');
  const { OsintDrawer } = await import('../OsintDrawer');

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  mounted.push({ container, root, dom });

  const profileValue = {
    profile: null,
    loading: false,
    updateProfile: async () => {},
    refetch: async () => {},
  } as unknown as React.ContextType<typeof ProfileContext>;

  await act(async () => {
    root.render(
      React.createElement(
        ProfileContext.Provider,
        { value: profileValue },
        React.createElement(OsintDrawer, props)
      )
    );
  });

  return { container, dom };
}

describe('OsintDrawer', () => {
  afterEach(() => {
    cleanupDom();
  });

  it('renders nothing when closed or when featureInfo is null', async () => {
    const closed = await renderDrawer({
      isOpen: false,
      onClose: () => {},
      featureInfo: {
        layerId: 'layer-cct_parcels',
        feature: { properties: { ERF_NO: '100' }, geometry: { coordinates: [18.42, -33.92] } },
      },
      onInitiateLocationCorrection: () => {},
    });
    assert.equal(closed.container.innerHTML, '');

    cleanupDom();

    const missingFeature = await renderDrawer({
      isOpen: true,
      onClose: () => {},
      featureInfo: null,
      onInitiateLocationCorrection: () => {},
    });
    assert.equal(missingFeature.container.innerHTML, '');
  });

  it('renders raw metadata while filtering SHAPE*, OBJECTID, null, and empty string properties', async () => {
    let closeCalls = 0;
    const { container } = await renderDrawer({
      isOpen: true,
      onClose: () => {
        closeCalls += 1;
      },
      featureInfo: {
        layerId: 'layer-cct_parcels',
        feature: {
          properties: {
            OBJECTID: 999,
            SHAPE_Area: 450.5,
            SHAPE_Length: 90.2,
            EMPTY_VAL: '',
            NULL_VAL: null,
            ERF_NO: '1234',
            SUBURB: 'SEA POINT',
          },
          geometry: { coordinates: [18.389123, -33.916543] },
        },
      },
      onInitiateLocationCorrection: () => {},
    });

    const text = container.textContent ?? '';
    assert.match(text, /OSINT:\s*cct parcels/i);
    assert.match(text, /ERF_NO/);
    assert.match(text, /1234/);
    assert.match(text, /SUBURB/);
    assert.match(text, /SEA POINT/);
    assert.doesNotMatch(text, /SHAPE_Area/);
    assert.doesNotMatch(text, /SHAPE_Length/);
    assert.doesNotMatch(text, /OBJECTID/);
    assert.doesNotMatch(text, /EMPTY_VAL/);
    assert.doesNotMatch(text, /NULL_VAL/);

    const closeBtn = container.querySelector('button[aria-label*="Close OSINT"]');
    assert.ok(closeBtn, 'expected close button');
    await act(async () => {
      (closeBtn as HTMLButtonElement).click();
    });
    assert.equal(closeCalls, 1);
  });

  it('exposes tablist/tab semantics with aria-selected, shows Pending Verification advisory for unverified features, and triggers location correction', async () => {
    let correctionCalls = 0;
    const { container, dom } = await renderDrawer({
      isOpen: true,
      onClose: () => {},
      featureInfo: {
        layerId: 'layer-cct_zoning',
        feature: {
          properties: {
            ERF_NO: '500',
            isVerified: false,
          },
          geometry: { coordinates: [18.423456, -33.918765] },
        },
      },
      onInitiateLocationCorrection: () => {
        correctionCalls += 1;
      },
    });

    const tablist = container.querySelector('[role="tablist"]');
    assert.ok(tablist, 'expected tablist role');
    const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
    assert.equal(tabs.length, 2);
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    assert.equal(tabs[1].getAttribute('aria-selected'), 'false');

    // Switch to verify tab (Radix Tabs responds to pointerdown / mousedown / click)
    await act(async () => {
      tabs[1].dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
      tabs[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, button: 0 }));
    });

    assert.equal(tabs[0].getAttribute('aria-selected'), 'false');
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true');

    const verifyText = container.textContent ?? '';
    assert.match(verifyText, /Pending Verification/);
    assert.match(verifyText, /pending spatial verification/i);
    assert.doesNotMatch(verifyText, /Location Verified/);
    assert.match(verifyText, /-33\.918765,\s*18\.423456/);

    const links = Array.from(container.querySelectorAll('a'));
    const googleLink = links.find((a) => {
      const url = new URL(a.href);
      return url.hostname === 'www.google.com' && url.pathname.startsWith('/maps/');
    });
    const osmLink = links.find((a) => new URL(a.href).hostname === 'www.openstreetmap.org');
    assert.ok(googleLink, 'expected Google Maps comparison link');
    assert.ok(osmLink, 'expected OpenStreetMap comparison link');
    assert.match(googleLink.href, /-33\.918765,18\.423456/);
    assert.match(osmLink.href, /mlat=-33\.918765&mlon=18\.423456/);

    const buttons = Array.from(container.querySelectorAll('button'));
    const correctBtn = buttons.find((b) => (b.textContent ?? '').includes('Correct Location'));
    assert.ok(correctBtn, 'expected Correct Location button');
    await act(async () => {
      correctBtn.click();
    });
    assert.equal(correctionCalls, 1);
  });

  it('displays Location Verified badge with analyst attribution when feature is verified', async () => {
    const { container, dom } = await renderDrawer({
      isOpen: true,
      onClose: () => {},
      featureInfo: {
        layerId: 'layer-cct_valuations',
        feature: {
          properties: {
            isVerified: true,
            verifiedBy: 'analyst@capewise.test',
            verifiedReason: 'Confirmed against municipal cadastral survey',
          },
          geometry: { coordinates: [18.42, -33.92] },
        },
      },
      onInitiateLocationCorrection: () => {},
    });

    const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
    await act(async () => {
      tabs[1].dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
      tabs[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, button: 0 }));
    });

    const text = container.textContent ?? '';
    assert.match(text, /Location Verified/);
    assert.match(text, /analyst@capewise\.test/);
    assert.match(text, /Confirmed against municipal cadastral survey/);
    assert.doesNotMatch(text, /Pending Verification/);
  });
});
