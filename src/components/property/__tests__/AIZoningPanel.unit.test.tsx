/**
 * ============================================================
 * FILE: src/components/property/__tests__/AIZoningPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying AIZoningPanel abortable parcel-scoped fetching via
 *   geminiService.generateText + useParcelAsyncFetch, DMS 2015 bulk &
 *   OPW_DESC overlay prompt grounding, deterministic DMS fallbacks,
 *   fail-closed notices for unmapped codes, and HTTP 401 auth error UI.
 *
 * RESPONSIBILITIES:
 *   - Verify rapid parcel switching aborts prior AbortSignal and blocks stale
 *     Parcel A responses from overwriting Parcel B
 *   - Verify buildZoningSynthesisPrompt injects DMS 2015 rules,
 *     DevelopmentRightsService metrics, and OPW_DESC overlays within 8000 chars
 *   - Verify findExactDmsZoningParams distinguishes mapped vs unmapped codes
 *   - Verify mapped fallback (GI1, SR1) renders verified DMS_ZONING_DATABASE
 *     parameters and unmapped fallback (CO1, OS1, AG, TR1) fails closed with a
 *     Section 13 zoning certificate notice
 *   - Verify HTTP 401 / unauthenticated status displays sign-in error UI
 *     instead of fallback text
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for AIZoningPanel statutory grounding and lifecycle.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 harness for AIZoningPanel
 *   - Deferred promise mocks for geminiService.generateText
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../AIZoningPanel, @/services/geminiService, @/services/ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input: parcel props, mocked geminiService.generateText responses/signals
 *   Output: DOM assertions and pure helper contract checks
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created unit test suite for AIZoningPanel grounding,
 *     cancellation, fail-closed fallbacks, and 401 auth preservation.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AIZoningPanel,
  MAX_ZONING_PROMPT_CHARS,
  buildDeterministicDmsFallback,
  buildZoningSynthesisPrompt,
  parseOverlayZones,
} from '../AIZoningPanel';
import { geminiService } from '@/services/geminiService';
import { findExactDmsZoningParams } from '@/services/ZoningEnvelopeMassingService';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevNode = globalThis.Node;

  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
      (globalThis as unknown as Record<string, unknown>).document = prevDocument;
      (globalThis as unknown as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as unknown as Record<string, unknown>).Node = prevNode;
    },
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('findExactDmsZoningParams distinguishes mapped DMS codes from unmapped codes', () => {
  assert.equal(findExactDmsZoningParams('SR1')?.code, 'SR1');
  assert.equal(findExactDmsZoningParams('GI1')?.code, 'GI1');
  assert.equal(findExactDmsZoningParams('General Business 5 (GB5)')?.code, 'GB5');
  assert.equal(findExactDmsZoningParams('Single Residential 2')?.code, 'SR2');

  for (const unmapped of ['CO1', 'OS1', 'AG', 'TR1', 'N/A', 'Unknown', '']) {
    assert.equal(
      findExactDmsZoningParams(unmapped),
      null,
      `Unmapped code "${unmapped}" must return null instead of defaulting to SR1`,
    );
  }
});

test('buildZoningSynthesisPrompt injects DMS 2015 rules, DevelopmentRights metrics, and OPW_DESC overlays within 8000 chars', () => {
  const overlays = parseOverlayZones({
    zoningFeature: {
      properties: {
        OPW_DESC: 'Heritage Protection Overlay Zone (HPOZ); Scenic Drive Overlay; ',
      },
    },
  });
  assert.deepEqual(overlays, [
    'Heritage Protection Overlay Zone (HPOZ)',
    'Scenic Drive Overlay',
  ]);

  const prompt = buildZoningSynthesisPrompt({
    zoningCode: 'GI1',
    zoningCategory: 'General Industrial',
    municipality: 'Paarden Eiland',
    erfNumber: '12345',
    erfAreaSqm: 1200,
    overlays,
  });

  assert.ok(prompt.length <= 8000, 'Prompt must stay within the 8000-char proxy limit');
  assert.ok(prompt.includes('GI1 — General Industrial 1'), 'Prompt must cite resolved DMS base zone');
  assert.ok(prompt.includes('18.0 m'), 'Prompt must include GI1 max height');
  assert.ok(prompt.includes('5.0m'), 'Prompt must include GI1 street setback');
  assert.ok(prompt.includes('Heritage Protection Overlay Zone (HPOZ)'), 'Prompt must include HPOZ overlay');
  assert.ok(prompt.includes('Scenic Drive Overlay'), 'Prompt must include Scenic Drive overlay');

  // Extreme overlay length must still stay strictly under 8000 chars
  const hugePrompt = buildZoningSynthesisPrompt({
    zoningCode: 'SR1',
    zoningCategory: 'Single Residential',
    municipality: 'Newlands',
    erfNumber: '999',
    erfAreaSqm: 600,
    overlays: [Array.from({ length: 1200 }, () => 'LONG_OVERLAY_TOKEN').join(' ')],
  });
  assert.ok(
    hugePrompt.length <= MAX_ZONING_PROMPT_CHARS,
    `Oversized prompt must be truncated to <= ${MAX_ZONING_PROMPT_CHARS} chars`,
  );
});

test('buildDeterministicDmsFallback renders verified DMS rules for mapped GI1 and fails closed for CO1, OS1, AG, TR1', () => {
  const gi1Fallback = buildDeterministicDmsFallback({
    zoningCode: 'GI1',
    zoningCategory: 'General Industrial',
    municipality: 'Montague Gardens',
    erfNumber: '4401',
    erfAreaSqm: 2000,
    overlays: ['Koeberg Restriction Area Overlay'],
  });

  assert.ok(gi1Fallback.includes('GI1 — General Industrial 1: Manufacturing & Logistics'));
  assert.ok(gi1Fallback.includes('18.0 m'));
  assert.ok(gi1Fallback.includes('Floor Factor (Bulk)**: 1.5'));
  assert.ok(gi1Fallback.includes('Street Setback**: 5.0m'));
  assert.ok(gi1Fallback.includes('Factory'));
  assert.ok(gi1Fallback.includes('Koeberg Restriction Area Overlay'));
  assert.ok(!gi1Fallback.includes('18.0 m to 38.0 m'), 'Must not emit legacy inaccurate height range');

  for (const code of ['CO1', 'OS1', 'AG', 'TR1']) {
    const unmappedFallback = buildDeterministicDmsFallback({
      zoningCode: code,
      zoningCategory: 'Other',
      municipality: 'Cape Town',
      erfNumber: '500',
      erfAreaSqm: 800,
      overlays: [],
    });

    assert.ok(
      unmappedFallback.includes('Unmapped Zoning Designation'),
      `${code} fallback must fail closed with unmapped notice`,
    );
    assert.ok(
      unmappedFallback.includes('Section 13 zoning certificate'),
      `${code} fallback must direct user to City of Cape Town Section 13 zoning certificate`,
    );
    assert.ok(
      !unmappedFallback.includes('18.0 m to 38.0 m'),
      `${code} fallback must not emit hardcoded commercial height range`,
    );
    assert.ok(
      !unmappedFallback.includes('dedicated off-street bays per residential unit'),
      `${code} fallback must not emit residential parking guidance`,
    );
  }
});

test('AIZoningPanel aborts prior request on rapid parcel switch and ignores stale Parcel A response', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const originalGenerateText = geminiService.generateText;

  const calls: Array<{
    prompt: string;
    signal: AbortSignal | undefined;
    deferred: Deferred<string | null>;
  }> = [];

  geminiService.generateText = (prompt, _sys, signal) => {
    const deferred = createDeferred<string | null>();
    calls.push({ prompt, signal, deferred });
    return deferred.promise;
  };

  try {
    // Mount Parcel A (SR1 with HPOZ overlay)
    await act(async () => {
      root.render(
        React.createElement(AIZoningPanel, {
          zoningCode: 'SR1',
          zoningCategory: 'Single Residential',
          municipality: 'Newlands',
          parcelData: {
            id: 'parcel-A',
            erfNumber: '1001',
            properties: { SHAPE_Area: 650 },
            zoningFeature: { properties: { OPW_DESC: 'Heritage Protection Overlay Zone' } },
          },
        }),
      );
    });

    assert.equal(calls.length, 1, 'Expected initial fetch for Parcel A');
    assert.equal(calls[0].signal?.aborted, false, 'Parcel A signal should be active');
    assert.ok(calls[0].prompt.includes('Heritage Protection Overlay Zone'));

    // Rapidly switch to Parcel B (GB5) before Parcel A resolves
    await act(async () => {
      root.render(
        React.createElement(AIZoningPanel, {
          zoningCode: 'GB5',
          zoningCategory: 'General Business',
          municipality: 'Cape Town CBD',
          parcelData: {
            id: 'parcel-B',
            erfNumber: '2002',
            properties: { SHAPE_Area: 1400 },
            zoningFeature: { properties: { OPW_DESC: 'Urban Development Zone (UDZ)' } },
          },
        }),
      );
    });

    assert.equal(calls.length, 2, 'Expected second fetch for Parcel B');
    assert.equal(calls[0].signal?.aborted, true, 'Parcel A request must be aborted on parcel switch');
    assert.equal(calls[1].signal?.aborted, false, 'Parcel B request should remain active');
    assert.ok(calls[1].prompt.includes('Urban Development Zone (UDZ)'));

    // Resolve Parcel B first
    await act(async () => {
      calls[1].deferred.resolve('Verified GB5 synthesis for Erf 2002.');
      await calls[1].deferred.promise;
    });
    assert.ok(
      container.textContent?.includes('Verified GB5 synthesis for Erf 2002.'),
      'Parcel B synthesis should render',
    );

    // Now resolve stale Parcel A late — must NOT overwrite Parcel B
    await act(async () => {
      calls[0].deferred.resolve('STALE SR1 synthesis for Erf 1001.');
      await calls[0].deferred.promise;
    });
    assert.ok(
      container.textContent?.includes('Verified GB5 synthesis for Erf 2002.'),
      'Parcel B synthesis must remain intact',
    );
    assert.ok(
      !container.textContent?.includes('STALE SR1 synthesis for Erf 1001.'),
      'Stale Parcel A response must never overwrite Parcel B',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    geminiService.generateText = originalGenerateText;
    cleanup();
  }
});

test('AIZoningPanel preserves HTTP 401 sign-in error UI and renders fail-closed fallback on quota exhaustion', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  const originalGenerateText = geminiService.generateText;

  try {
    // 1. Unauthorized / 401 must show sign-in error UI, NOT fallback text
    geminiService.generateText = async (_prompt, _sys, _signal, options) => {
      options?.onErrorStatus?.('unauthorized', 401);
      return null;
    };

    await act(async () => {
      root.render(
        React.createElement(AIZoningPanel, {
          zoningCode: 'SR1',
          zoningCategory: 'Single Residential',
          municipality: 'Claremont',
          parcelData: { id: 'parcel-auth', erfNumber: '3003', properties: { SHAPE_Area: 500 } },
        }),
      );
    });

    assert.ok(
      container.textContent?.includes('Authentication required. Please sign in to use AI zoning analysis.'),
      '401/unauthorized must render sign-in prompt error UI',
    );
    assert.ok(
      !container.textContent?.includes('Cape Town Development Management Scheme (DMS 2015) Statutory Summary'),
      '401/unauthorized must not render fallback text',
    );

    // 2. Quota exhaustion on unmapped CO1 must render fail-closed Section 13 notice
    geminiService.generateText = async (_prompt, _sys, _signal, options) => {
      options?.onErrorStatus?.('quota', 429);
      return 'Quota exceeded';
    };

    await act(async () => {
      root.render(
        React.createElement(AIZoningPanel, {
          zoningCode: 'CO1',
          zoningCategory: 'Community',
          municipality: 'Rondebosch',
          parcelData: { id: 'parcel-co1', erfNumber: '4004', properties: { SHAPE_Area: 900 } },
        }),
      );
    });

    assert.ok(
      container.textContent?.includes('Unmapped Zoning Designation'),
      'Quota exhaustion on CO1 must render fail-closed unmapped notice',
    );
    assert.ok(
      container.textContent?.includes('Section 13 zoning certificate'),
      'CO1 fail-closed notice must cite Section 13 zoning certificate',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    geminiService.generateText = originalGenerateText;
    cleanup();
  }
});
