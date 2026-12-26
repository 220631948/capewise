/**
 * ============================================================
 * FILE: src/components/ui/__tests__/CollectionPaginationFooter.unit.test.tsx
 * PURPOSE:
 *   JSDOM unit tests for CollectionPaginationFooter verifying loaded-page
 *   disclosure copy, Load More button behavior, loading state, and hiding
 *   when no additional pages exist.
 *
 * RESPONSIBILITIES:
 *   - Verify footer renders nothing when hasMore and isLoadingMore are false
 *   - Verify loaded-page disclosure copy for unfiltered and filtered views
 *   - Verify clicking Load More invokes onLoadMore
 *   - Verify button is disabled and shows progress copy while isLoadingMore
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:discover` via `tsx --test`.
 *
 * KEY ELEMENTS:
 *   - CollectionPaginationFooter rendering and click assertions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../CollectionPaginationFooter
 *
 * DATA FLOW:
 *   Input: pagination props
 *   Output: DOM assertions on rendered footer text and button interactions
 *
 * CHANGE NOTES:
 *   - Created alongside CollectionPaginationFooter for bounded collection reads.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/components/ui/__tests__/CollectionPaginationFooter.unit.test.tsx`.
 * ============================================================
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { CollectionPaginationFooter } from '../CollectionPaginationFooter';

interface DomHarness {
  container: HTMLDivElement;
  cleanup: () => Promise<void>;
  render: (el: React.ReactElement) => Promise<void>;
}

async function setupDom(): Promise<DomHarness> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const win = dom.window;
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevNode = globalThis.Node;
  const prevElement = globalThis.Element;
  const prevSVGElement = globalThis.SVGElement;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  Object.assign(globalThis, {
    window: win,
    document: win.document,
    HTMLElement: win.HTMLElement,
    Node: win.Node,
    Element: win.Element,
    SVGElement: win.SVGElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  const { createRoot } = await import('react-dom/client');
  const container = win.document.getElementById('root') as HTMLDivElement;
  const root = createRoot(container);

  return {
    container,
    render: async (el: React.ReactElement) => {
      await act(async () => {
        root.render(el);
      });
    },
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      Object.assign(globalThis, {
        window: prevWindow,
        document: prevDocument,
        HTMLElement: prevHTMLElement,
        Node: prevNode,
        Element: prevElement,
        SVGElement: prevSVGElement,
        IS_REACT_ACT_ENVIRONMENT: prevActEnv,
      });
      dom.window.close();
    },
  };
}

describe('CollectionPaginationFooter', () => {
  let harness: DomHarness | null = null;

  afterEach(async () => {
    if (harness) {
      await harness.cleanup();
      harness = null;
    }
  });

  it('renders nothing when hasMore and isLoadingMore are both false', async () => {
    harness = await setupDom();
    await harness.render(
      <CollectionPaginationFooter
        loadedCount={12}
        itemLabel="bookmarks"
        hasMore={false}
        isLoadingMore={false}
        onLoadMore={() => {}}
      />,
    );
    assert.equal(harness.container.textContent, '');
  });

  it('renders loaded-page disclosure and invokes onLoadMore when clicked', async () => {
    harness = await setupDom();
    let clicks = 0;
    await harness.render(
      <CollectionPaginationFooter
        loadedCount={100}
        itemLabel="bookmarks"
        hasMore={true}
        isLoadingMore={false}
        onLoadMore={() => {
          clicks += 1;
        }}
      />,
    );

    assert.match(
      harness.container.textContent ?? '',
      /Showing 100 loaded bookmarks\. Search and item counts reflect loaded pages only\./,
    );
    const btn = harness.container.querySelector('button');
    assert.ok(btn);
    assert.equal(btn.disabled, false);
    assert.match(btn.textContent ?? '', /Load more bookmarks/);

    await act(async () => {
      btn.click();
    });
    assert.equal(clicks, 1);
  });

  it('shows filtered count disclosure and disables button while loading more', async () => {
    harness = await setupDom();
    await harness.render(
      <CollectionPaginationFooter
        loadedCount={100}
        itemLabel="annotations"
        hasMore={true}
        isLoadingMore={true}
        hasActiveFilter={true}
        filteredCount={7}
        onLoadMore={() => {}}
      />,
    );

    assert.match(
      harness.container.textContent ?? '',
      /Showing 7 matching of 100 loaded annotations\. Search and item counts reflect loaded pages only\./,
    );
    const btn = harness.container.querySelector('button');
    assert.ok(btn);
    assert.equal(btn.disabled, true);
    assert.match(btn.textContent ?? '', /Loading more…/);
  });
});
