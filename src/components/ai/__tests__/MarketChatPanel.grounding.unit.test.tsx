/**
 * ============================================================
 * FILE: src/components/ai/__tests__/MarketChatPanel.grounding.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying Stop button cancellation (keeping partial output
 *   and allowing immediate follow-up prompts), interactive parcel/suburb
 *   citation chips inside ReactMarkdown, non-blocking unresolved notices,
 *   and deterministic viewport-grounded streamLocalMarketChat responses.
 *
 * RESPONSIBILITIES:
 *   - Verify Stop button appears during streaming, aborts AbortSignal,
 *     retains partial text, stops loading indicator, and unlocks input.
 *   - Verify clicking parcel and suburb citation chips invokes onFocusParcel
 *     and onFocusSuburb callbacks and displays non-blocking notice on failure.
 *   - Verify malformed citation tokens render safely as plain text.
 *   - Verify streamLocalMarketChat computes viewport-specific answers for
 *     price, zoning, risk, suburb, overview, and zero-parcel viewports.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/components/ai/__tests__/ executed by node:test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/client, jsdom
 *   - @/components/ai/MarketChatPanel
 *   - @/services/geminiService
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation covering Stop button, citations, and
 *     grounded local fallback responses.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MarketChatPanel } from '@/components/ai/MarketChatPanel';
import { geminiService } from '@/services/geminiService';

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  dom.window.HTMLElement.prototype.scrollIntoView = () => {};

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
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
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

describe('MarketChatPanel Stop button and interactive citations', () => {
  it('shows Stop button while streaming, aborts cleanly, keeps partial text, and allows follow-up prompts', async () => {
    let callCount = 0;
    let firstSignal: AbortSignal | undefined;
    let releaseFirstStream!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirstStream = resolve;
    });

    const origStream = geminiService.streamMarketChat;
    geminiService.streamMarketChat = async function* (_query, _stats, signal) {
      callCount += 1;
      if (callCount === 1) {
        firstSignal = signal;
        yield 'Partial valuation insight';
        await firstGate;
        yield ' SHOULD NOT APPEAR';
      } else {
        yield 'Follow-up answer completed.';
      }
    };

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(MarketChatPanel, {
            onClose: () => {},
            viewportStats: { parcelCount: 2 },
          })
        );

        const input = container.querySelector('input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          setInputValue(input, 'Analyze valuations');
        });
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });

        assert.equal(input.disabled, true, 'Input should be disabled while streaming');
        const stopBtn = container.querySelector(
          'button[aria-label="Stop generating"]'
        ) as HTMLButtonElement;
        assert.ok(stopBtn, 'Stop button must be visible while streaming');

        await act(async () => {
          stopBtn.click();
        });

        assert.equal(firstSignal?.aborted, true, 'Stop button must abort the active AbortSignal');
        assert.equal(input.disabled, false, 'Input must re-enable immediately after Stop');
        assert.ok(
          container.textContent?.includes('Partial valuation insight'),
          'Partial streamed text must remain visible after Stop'
        );
        assert.equal(
          container.querySelector('button[aria-label="Stop generating"]'),
          null,
          'Stop button must hide once streaming stops'
        );

        releaseFirstStream();
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
        assert.equal(
          container.textContent?.includes('SHOULD NOT APPEAR'),
          false,
          'Late chunks after Stop must be dropped'
        );

        // Immediate follow-up prompt succeeds
        await act(async () => {
          setInputValue(input, 'Now check zoning');
        });
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });

        assert.ok(container.textContent?.includes('Follow-up answer completed.'));
      });
    } finally {
      geminiService.streamMarketChat = origStream;
    }
  });

  it('renders parcel and suburb citation chips, invokes callbacks, handles unresolved targets, and degrades malformed tokens', async () => {
    const focusedParcels: Array<{ id: string; label?: string }> = [];
    const focusedSuburbs: Array<{ name: string; label?: string }> = [];

    const origStream = geminiService.streamMarketChat;
    geminiService.streamMarketChat = async function* () {
      yield 'Top parcel [[parcel:1001|Erf 1001]] in [[suburb:Sea Point]], missing [[parcel:9999|Erf 9999]], and raw [[unknown:42]].';
    };

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(MarketChatPanel, {
            onClose: () => {},
            viewportStats: { parcelCount: 2 },
            onFocusParcel: (ref) => {
              focusedParcels.push(ref);
              if (ref.id === '9999') {
                return { ok: false, message: 'Parcel Erf 9999 is no longer in viewport.' };
              }
              return { ok: true };
            },
            onFocusSuburb: (ref) => {
              focusedSuburbs.push(ref);
              return { ok: true };
            },
          })
        );

        const input = container.querySelector('input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          setInputValue(input, 'Show top parcels');
        });
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });

        const parcelBtn = container.querySelector(
          'button[data-citation-kind="parcel"][data-citation-target="1001"]'
        ) as HTMLButtonElement;
        const suburbBtn = container.querySelector(
          'button[data-citation-kind="suburb"][data-citation-target="Sea Point"]'
        ) as HTMLButtonElement;
        const missingParcelBtn = container.querySelector(
          'button[data-citation-kind="parcel"][data-citation-target="9999"]'
        ) as HTMLButtonElement;

        assert.ok(parcelBtn, 'Parcel citation chip must render as button');
        assert.ok(suburbBtn, 'Suburb citation chip must render as button');
        assert.ok(missingParcelBtn);
        assert.ok(
          container.textContent?.includes('[[unknown:42]]'),
          'Malformed/unrecognized token must degrade to plain text'
        );

        await act(async () => {
          parcelBtn.click();
          suburbBtn.click();
        });

        assert.deepEqual(focusedParcels[0], { id: '1001', label: 'Erf 1001' });
        assert.deepEqual(focusedSuburbs[0], { name: 'Sea Point', label: 'Sea Point' });

        await act(async () => {
          missingParcelBtn.click();
          await new Promise((r) => setTimeout(r, 10));
        });

        const notice = container.querySelector('[role="status"]');
        assert.ok(notice?.textContent?.includes('Parcel Erf 9999 is no longer in viewport.'));
      });
    } finally {
      geminiService.streamMarketChat = origStream;
    }
  });

  it('passes viewport ragContext to streamMarketChat, renders GroundingCitationsBar per assistant message, and opens citation details on click', async () => {
    let capturedRagContext: Record<string, unknown> | undefined;

    const origStream = geminiService.streamMarketChat;
    geminiService.streamMarketChat = async function* (_query, _stats, _signal, options) {
      capturedRagContext = options?.ragContext as Record<string, unknown> | undefined;
      options?.onGroundingCitations?.([
        {
          type: 'bylaw',
          id: 'DMS-GR4-S40',
          source: 'CoCT DMS Item 40',
          title: 'General Residential Subzoning GR4 bulk and height rules',
        },
        {
          type: 'workspace',
          id: 'note-1001',
          source: 'workspace:property_note:erf-1001',
          title: 'Pre-application density consultation',
        },
      ]);
      yield 'Visible GR4 parcels in Sea Point permit denser residential development under CoCT DMS Item 40.';
    };

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(MarketChatPanel, {
            onClose: () => {},
            viewportStats: {
              parcelCount: 2,
              center: [18.3912, -33.9145],
              topZoningCategories: [{ name: 'GR4', count: 2 }],
              topSuburbs: [{ name: 'Sea Point', count: 2 }],
            },
            getVisibleFeatures: () => [
              { PRTY_NMBR: '1001', OFC_SBRB_NAME: 'Sea Point', ZONING: 'GR4' },
              { PRTY_NMBR: '1002', OFC_SBRB_NAME: 'Sea Point', ZONING: 'MU2' },
            ],
          })
        );

        const input = container.querySelector('input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          setInputValue(input, 'Do visible parcels allow denser residential development?');
        });
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });

        assert.ok(capturedRagContext, 'MarketChatPanel must pass ragContext to streamMarketChat');
        assert.equal(capturedRagContext?.query, 'Do visible parcels allow denser residential development?');
        assert.deepEqual(capturedRagContext?.zoningCodes, ['GR4', 'MU2']);
        assert.equal(capturedRagContext?.suburb, 'Sea Point');
        assert.deepEqual(capturedRagContext?.center, [18.3912, -33.9145]);

        const citationsRegion = container.querySelector('[aria-label="Verified grounding sources"]');
        assert.ok(citationsRegion, 'GroundingCitationsBar region must render under grounded assistant message');

        const citationButtons = Array.from(
          container.querySelectorAll('[data-testid="grounding-citations-list"] button')
        ) as HTMLButtonElement[];
        assert.equal(citationButtons.length, 2, 'Both bylaw and workspace citation chips must render');
        assert.ok(citationButtons[0].textContent?.includes('CoCT DMS Item 40'));

        await act(async () => {
          citationButtons[0].click();
        });

        const detail = container.querySelector('[data-testid="grounding-citation-detail"]');
        assert.ok(detail, 'Clicking a citation chip must open citation details');
        assert.ok(detail.textContent?.includes('General Residential Subzoning GR4 bulk and height rules'));
        assert.ok(detail.textContent?.includes('Ref: DMS-GR4-S40'));
      });
    } finally {
      geminiService.streamMarketChat = origStream;
    }
  });
});

describe('streamLocalMarketChat deterministic viewport grounding', () => {
  const sampleStats = {
    zoom: 15.5,
    activeLayers: ['cadastre', 'zoning', 'flood-risk'],
    parcelCount: 3,
    valuationSummary: {
      count: 3,
      minZar: 2500000,
      medianZar: 4500000,
      maxZar: 9000000,
    },
    topZoningCategories: [
      { name: 'GR4', count: 2 },
      { name: 'MU2', count: 1 },
    ],
    topSuburbs: [
      { name: 'Sea Point', count: 2 },
      { name: 'Green Point', count: 1 },
    ],
    features: [
      { PRTY_NMBR: '1001', OFC_SBRB_NAME: 'Sea Point', ZONING: 'GR4', VALUATION: 4500000 },
      {
        PRTY_NMBR: '1002',
        OFC_SBRB_NAME: 'Sea Point',
        ZONING: 'GR4',
        VALUATION: 9000000,
        floodHazardArea: true,
      },
      { PRTY_NMBR: '2001', OFC_SBRB_NAME: 'Green Point', ZONING: 'MU2', VALUATION: 2500000 },
    ],
  };

  async function collectLocal(query: string, stats: Record<string, unknown>): Promise<string> {
    const out: string[] = [];
    for await (const chunk of geminiService.streamLocalMarketChat(query, stats)) {
      out.push(chunk);
    }
    return out.join('');
  }

  it('reports zero parcels clearly and instructs user to zoom in when zoomed out', async () => {
    const reply = await collectLocal('What is the median valuation?', {
      zoom: 10.2,
      parcelCount: 0,
      features: [],
    });
    assert.ok(reply.includes('No parcel features are currently rendered'));
    assert.ok(/zoom in/i.test(reply));
  });

  it('computes real valuation stats and parcel citations for price queries', async () => {
    const reply = await collectLocal('What are the property valuations here?', sampleStats);
    assert.ok(reply.includes('3 visible parcels'));
    assert.ok(reply.includes('R 2.50M'));
    assert.ok(reply.includes('R 4.50M'));
    assert.ok(reply.includes('R 9.00M'));
    assert.ok(reply.includes('[[parcel:1002|'));
    assert.ok(reply.includes('[[suburb:Sea Point]]'));
  });

  it('computes zoning breakdown for zoning queries', async () => {
    const reply = await collectLocal('What is the dominant zoning?', sampleStats);
    assert.ok(reply.includes('GR4'));
    assert.ok(reply.includes('MU2'));
    assert.ok(reply.includes('[[parcel:'));
  });

  it('computes risk summary from visible parcel flags and active layers', async () => {
    const reply = await collectLocal('Are there flood risks?', sampleStats);
    assert.ok(reply.includes('Flood-flagged parcels:** 1'));
    assert.ok(reply.includes('flood-risk'));
    assert.ok(reply.includes('[[parcel:1002|'));
  });

  it('computes suburb breakdown and overview with clickable citations', async () => {
    const suburbReply = await collectLocal('Which suburbs are visible?', sampleStats);
    assert.ok(suburbReply.includes('[[suburb:Sea Point]]'));
    assert.ok(suburbReply.includes('[[suburb:Green Point]]'));

    const overviewReply = await collectLocal('Give me an overview', sampleStats);
    assert.ok(overviewReply.includes('3 visible parcels'));
    assert.ok(overviewReply.includes('GR4 (2)'));
    assert.ok(overviewReply.includes('[[suburb:Sea Point]]'));
  });
});
