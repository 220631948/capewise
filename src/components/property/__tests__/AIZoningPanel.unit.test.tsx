/**
 * ============================================================
 * FILE: src/components/property/__tests__/AIZoningPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AIZoningPanel, resolveExactDmsZoningParams,
 *   findExactDmsZoningParams, buildAIZoningPrompt, and buildDeterministicDmsFallback.
 *
 * RESPONSIBILITIES:
 *   - Verify exact-match DMS resolver returns null for unmapped codes
 *   - Verify prompt injection of DMS 2015 rules, DevelopmentRightsService
 *     calculations, and OPW_DESC overlays within the 8000-char limit
 *   - Verify deterministic fallback renders verified DMS rules for mapped
 *     codes (SR1, GR2, GB1, MU1, GI1) and fails closed for unmapped codes
 *     (CO1, OS1, AG, TR1)
 *   - Verify rapid parcel switching aborts prior requests and never
 *     overwrites state with stale parcel responses
 *   - Verify HTTP 401 surfaces authentication error without fallback text
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  AIZoningPanel,
  AI_ZONING_AUTH_ERROR,
  AI_ZONING_MAX_PROMPT_CHARS,
  buildAIZoningPrompt,
  buildDeterministicDmsFallback,
  parseOverlayZones,
} from '../AIZoningPanel';
import { geminiService } from '@/services/geminiService';
import {
  findExactDmsZoningParams,
  resolveExactDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/parcel/erf-100',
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
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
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

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 15));
}

describe('resolveExactDmsZoningParams', () => {
  it('resolves codified DMS 2015 base zones accurately', () => {
    for (const code of ['SR1', 'GR2', 'GB1', 'MU1', 'GI1', 'GI2']) {
      const resolved = resolveExactDmsZoningParams(code);
      assert.ok(resolved, `expected ${code} to resolve`);
      assert.strictEqual(resolved.code, code);
      assert.strictEqual(findExactDmsZoningParams(code)?.code, code);
    }

    assert.strictEqual(resolveExactDmsZoningParams('General Industrial 1 (GI1)')?.code, 'GI1');
    assert.strictEqual(resolveExactDmsZoningParams('SR-1')?.code, 'SR1');
    assert.strictEqual(resolveExactDmsZoningParams('Single Residential 2')?.code, 'SR2');
  });

  it('returns null for unmapped zoning codes instead of defaulting to SR1', () => {
    for (const code of ['AG', 'TR1', 'RU', 'UT', 'N/A', '', 'Unknown']) {
      assert.strictEqual(
        resolveExactDmsZoningParams(code),
        null,
        `expected ${code || '(empty)'} to return null`,
      );
    }
    for (const mapped of ['CO1', 'CO2', 'OS1', 'OS2', 'OS3']) {
      assert.strictEqual(
        resolveExactDmsZoningParams(mapped)?.code,
        mapped,
        `expected ${mapped} to resolve from DMS_ZONING_DATABASE`,
      );
    }
  });
});

describe('buildAIZoningPrompt & parseOverlayZones', () => {
  it('parses semicolon-delimited OPW_DESC overlay zones and injects DMS 2015 rules', () => {
    const parcelData = {
      id: 'erf-501',
      erfNumber: '501',
      ownerName: 'Private Owner PII',
      properties: { SHAPE_Area: 800 },
      zoningFeature: {
        properties: {
          OPW_DESC: 'Heritage Protection Overlay (HPOZ); Scenic Drive Overlay; Heritage Protection Overlay (HPOZ); ',
        },
      },
    };

    const overlays = parseOverlayZones(parcelData);
    assert.deepStrictEqual(overlays, [
      'Heritage Protection Overlay (HPOZ)',
      'Scenic Drive Overlay',
    ]);

    const prompt = buildAIZoningPrompt({
      zoningCode: 'GI1',
      zoningCategory: 'General Industrial',
      municipality: 'Epping',
      parcelData,
    });

    assert.ok(prompt.length <= AI_ZONING_MAX_PROMPT_CHARS, 'prompt must stay under 8000-char server cap');
    assert.ok(prompt.includes('General Industrial 1: Manufacturing & Logistics (GI1)'));
    assert.ok(prompt.includes('Floor Factor**: 1.5'));
    assert.ok(prompt.includes('18 m wall plate'));
    assert.ok(prompt.includes('Heritage Protection Overlay (HPOZ); Scenic Drive Overlay'));
    assert.ok(!prompt.includes('Private Owner PII'), 'must not include PII ownerName');
  });

  it('caps oversized overlay lists under 8000 characters', () => {
    const hugeOverlay = Array.from({ length: 400 }, (_, i) => `Overlay-Zone-Descriptor-${i}`).join('; ');
    const prompt = buildAIZoningPrompt({
      zoningCode: 'SR1',
      zoningCategory: 'Single Residential',
      municipality: 'Claremont',
      parcelData: {
        erfNumber: '999',
        properties: { SHAPE_Area: 600 },
        zoningFeature: { properties: { OPW_DESC: hugeOverlay } },
      },
    });
    assert.ok(prompt.length <= AI_ZONING_MAX_PROMPT_CHARS);
    assert.ok(prompt.length < 8000);
  });
});

describe('buildDeterministicDmsFallback', () => {
  it('renders verified statutory DMS 2015 parameters for mapped codes including GI1', () => {
    const gi1Fallback = buildDeterministicDmsFallback({
      zoningCode: 'GI1',
      zoningCategory: 'General Industrial',
      municipality: 'Montague Gardens',
      parcelData: {
        erfNumber: '2040',
        properties: { SHAPE_Area: 1200 },
        zoningFeature: { properties: { OPW_DESC: 'Airport Noise Contour' } },
      },
    });

    assert.ok(gi1Fallback.includes('General Industrial 1: Manufacturing & Logistics (GI1)'));
    assert.ok(gi1Fallback.includes('18.0 m wall plate'));
    assert.ok(gi1Fallback.includes('**Floor Factor (Bulk)**: 1.5'));
    assert.ok(gi1Fallback.includes('Factory'));
    assert.ok(gi1Fallback.includes('Airport Noise Contour'));
    assert.ok(
      !gi1Fallback.includes('18.0 m to 38.0 m'),
      'must not use legacy hardcoded fallback range',
    );
    assert.ok(
      !gi1Fallback.includes('1 to 2 dedicated off-street bays per residential unit'),
      'must not emit residential parking guidance for GI1',
    );

    for (const code of ['SR1', 'GR2', 'GB1', 'MU1']) {
      const output = buildDeterministicDmsFallback({
        zoningCode: code,
        zoningCategory: 'Statutory',
        municipality: 'Cape Town',
        parcelData: { erfNumber: '100', properties: { SHAPE_Area: 500 } },
      });
      assert.ok(output.includes(`(${code})`), `fallback must reference mapped code ${code}`);
      assert.ok(!output.includes('Unmapped Zoning Code'));
      assert.ok(!output.includes('Section 13 Zoning Certificate'));
      assert.ok(!output.includes('Section 13 zoning certificate'));
      assert.ok(!output.includes('Secondary Dwelling (MPBL §35)'));
      assert.ok(!output.includes('Secondary Dwelling Right (MPBL §35)'));
      assert.ok(output.includes('MPBL Section 137 zoning certificates'));
      if (code === 'SR1') {
        assert.ok(
          output.includes('DMS Item 21(b) and Item 53'),
          'SR1 deterministic fallback must cite DMS Item 21(b) and Item 53 for secondary dwellings',
        );
      }
    }
  });

  it('fails closed with an explicit statutory verification notice for unmapped codes (AG, TR1, RU, UT)', () => {
    for (const code of ['AG', 'TR1', 'RU', 'UT']) {
      const output = buildDeterministicDmsFallback({
        zoningCode: code,
        zoningCategory: 'Special / Other',
        municipality: 'Cape Town',
        parcelData: { erfNumber: '300', properties: { SHAPE_Area: 2500 } },
      });
      assert.ok(
        output.includes('Statutory Verification Required — Unmapped Zoning Code'),
        `expected fail-closed heading for ${code}`,
      );
      assert.ok(output.includes('Section 137 Zoning Certificate'));
      assert.ok(!output.includes('Section 13 Zoning Certificate'));
      assert.ok(!output.includes('Section 13 zoning certificate'));
      assert.ok(!output.includes('Secondary Dwelling (MPBL §35)'));
      assert.ok(!output.includes('18.0 m to 38.0 m'), `must not fabricate height for ${code}`);
      assert.ok(!output.includes('Dwelling house'), `must not default ${code} to SR1`);
    }
  });

  it('cites DMS Item 21(b) and Item 53 for SR1 prompts and MPBL Section 137 for unmapped prompts', () => {
    const sr1Prompt = buildAIZoningPrompt({
      zoningCode: 'SR1',
      zoningCategory: 'Single Residential',
      municipality: 'Claremont',
      parcelData: { erfNumber: '101', properties: { SHAPE_Area: 600 } },
    });
    assert.ok(sr1Prompt.includes('Secondary Dwelling (DMS Item 21(b) and Item 53)'));
    assert.ok(!sr1Prompt.includes('Secondary Dwelling (MPBL §35)'));

    const unmappedPrompt = buildAIZoningPrompt({
      zoningCode: 'AG',
      zoningCategory: 'Agricultural',
      municipality: 'Cape Town',
      parcelData: { erfNumber: '301', properties: { SHAPE_Area: 5000 } },
    });
    assert.ok(unmappedPrompt.includes('MPBL Section 137 zoning certificate'));
    assert.ok(!unmappedPrompt.includes('Section 13 zoning certificate'));
  });
});

describe('AIZoningPanel component lifecycle', () => {
  it('aborts prior parcel request on rapid switch and never overwrites with stale response', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const originalGenerateText = geminiService.generateText;
    const signals: AbortSignal[] = [];
    const resolvers: Array<(val: string | null) => void> = [];

    geminiService.generateText = (async (_prompt, _sys, signal) => {
      if (signal) signals.push(signal);
      return await new Promise<string | null>((resolve) => {
        resolvers.push(resolve);
      });
    }) as typeof geminiService.generateText;

    try {
      await act(async () => {
        root.render(
          React.createElement(AIZoningPanel, {
            zoningCode: 'SR1',
            zoningCategory: 'Single Residential',
            municipality: 'Claremont',
            parcelData: { id: 'erf-A', erfNumber: '101', properties: { SHAPE_Area: 500 } },
          }),
        );
      });

      assert.strictEqual(signals.length, 1, 'should start fetch for parcel A');
      assert.strictEqual(signals[0].aborted, false);

      // Rapidly switch to parcel B before parcel A resolves
      await act(async () => {
        root.render(
          React.createElement(AIZoningPanel, {
            zoningCode: 'GI1',
            zoningCategory: 'General Industrial',
            municipality: 'Epping',
            parcelData: { id: 'erf-B', erfNumber: '202', properties: { SHAPE_Area: 1500 } },
          }),
        );
      });

      assert.strictEqual(signals.length, 2, 'should start fetch for parcel B');
      assert.strictEqual(signals[0].aborted, true, 'parcel A request must be aborted on switch');
      assert.strictEqual(signals[1].aborted, false);

      // Resolve parcel B first, then resolve stale parcel A afterwards
      await act(async () => {
        resolvers[1]('Live synthesis for Parcel B (GI1 Epping)');
        await flushMicrotasks();
      });
      assert.ok(env.container.textContent?.includes('Live synthesis for Parcel B (GI1 Epping)'));

      await act(async () => {
        resolvers[0]('STALE synthesis for Parcel A (SR1 Claremont)');
        await flushMicrotasks();
      });

      assert.ok(
        env.container.textContent?.includes('Live synthesis for Parcel B (GI1 Epping)'),
        'must retain parcel B text',
      );
      assert.ok(
        !env.container.textContent?.includes('STALE synthesis for Parcel A'),
        'stale parcel A response must never overwrite parcel B',
      );
    } finally {
      geminiService.generateText = originalGenerateText;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('preserves HTTP 401 sign-in error path without rendering fallback text', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const originalGenerateText = geminiService.generateText;
    geminiService.generateText = (async (_prompt, _sys, _signal, options) => {
      options?.onHttpStatus?.(401, { error: 'Unauthorized' });
      return null;
    }) as typeof geminiService.generateText;

    try {
      await act(async () => {
        root.render(
          React.createElement(AIZoningPanel, {
            zoningCode: 'SR1',
            zoningCategory: 'Single Residential',
            municipality: 'Claremont',
            parcelData: { id: 'erf-401', erfNumber: '401', properties: { SHAPE_Area: 600 } },
          }),
        );
        await flushMicrotasks();
      });

      const alert = env.container.querySelector('[role="alert"]');
      assert.ok(alert, 'must render error alert on HTTP 401');
      assert.ok(alert.textContent?.includes(AI_ZONING_AUTH_ERROR));
      assert.ok(
        !env.container.textContent?.includes('Deterministic Fallback'),
        'must not render fallback text to unauthenticated guests',
      );
    } finally {
      geminiService.generateText = originalGenerateText;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('renders deterministic DMS fallback on HTTP 429 quota exhaustion and fails closed for CO1', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const originalGenerateText = geminiService.generateText;
    geminiService.generateText = (async (_prompt, _sys, _signal, options) => {
      options?.onHttpStatus?.(429, { isQuotaExceeded: true, error: 'Quota exceeded' });
      return 'Quota exceeded';
    }) as typeof geminiService.generateText;

    try {
      await act(async () => {
        root.render(
          React.createElement(AIZoningPanel, {
            zoningCode: 'GI1',
            zoningCategory: 'General Industrial',
            municipality: 'Epping',
            parcelData: { id: 'erf-gi1', erfNumber: '777', properties: { SHAPE_Area: 1000 } },
          }),
        );
        await flushMicrotasks();
      });

      assert.ok(
        env.container.textContent?.includes('General Industrial 1: Manufacturing & Logistics (GI1)'),
        'must render GI1 statutory fallback on quota exhaustion',
      );

      await act(async () => {
        root.render(
          React.createElement(AIZoningPanel, {
            zoningCode: 'TR1',
            zoningCategory: 'Transport',
            municipality: 'Athlone',
            parcelData: { id: 'erf-tr1', erfNumber: '888', properties: { SHAPE_Area: 2000 } },
          }),
        );
        await flushMicrotasks();
      });

      assert.ok(
        env.container.textContent?.includes('Statutory Verification Required — Unmapped Zoning Code'),
        'must render fail-closed unmapped notice for TR1 on quota exhaustion',
      );
      assert.ok(
        env.container.querySelector('[data-testid="deterministic-fallback-indicator"]'),
        'must render explicit deterministic fallback indicator on quota exhaustion',
      );
    } finally {
      geminiService.generateText = originalGenerateText;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('passes structured ragContext and renders verified bylaw and workspace citation badges', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const originalGenerateText = geminiService.generateText;
    let capturedRagContext: Record<string, unknown> | undefined;

    geminiService.generateText = (async (_prompt, _sys, _signal, options) => {
      capturedRagContext = options?.ragContext as Record<string, unknown> | undefined;
      options?.onGroundingCitations?.([
        {
          type: 'bylaw',
          id: 'DMS-2015-SR1',
          source: 'DMS 2015 Item 21',
          title: 'Single Residential 1 Development Rules',
        },
        {
          type: 'workspace',
          id: 'note-101',
          source: 'workspace:property_note:erf-101',
          title: 'Setback inspection note',
        },
      ]);
      return 'Grounded SR1 synthesis referencing DMS 2015 Item 21.';
    }) as typeof geminiService.generateText;

    try {
      await act(async () => {
        root.render(
          React.createElement(AIZoningPanel, {
            zoningCode: 'SR1',
            zoningCategory: 'Single Residential',
            municipality: 'Claremont',
            parcelData: { id: 'erf-101', erfNumber: '101', properties: { SHAPE_Area: 600 } },
          }),
        );
        await flushMicrotasks();
      });

      assert.equal(capturedRagContext?.enabled, true);
      assert.equal(capturedRagContext?.erfNumber, '101');
      assert.equal(capturedRagContext?.currentZoning, 'SR1');
      assert.deepEqual(capturedRagContext?.zoningCodes, ['SR1']);
      assert.ok(env.container.textContent?.includes('DMS 2015 Item 21'));
      assert.ok(env.container.textContent?.includes('Property Note · Erf 101'));
      assert.equal(
        env.container.querySelector('[data-testid="deterministic-fallback-indicator"]'),
        null,
        'live AI response must not show deterministic fallback indicator',
      );
    } finally {
      geminiService.generateText = originalGenerateText;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
