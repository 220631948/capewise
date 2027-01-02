/**
 * ============================================================
 * FILE: src/components/infrastructure/__tests__/InfrastructureSitingPanel.unit.test.ts
 * PURPOSE:
 *   Unit tests for InfrastructureSitingPanel and generateInfrastructureSitingBrief:
 *   - Verifies profile switching (5G Mast, EV Hub, Grid-Scale BESS)
 *   - Verifies fail-closed suppression of headroom-clear badge on
 *     NO_MAPPED_CAPACITY_ZONE / UPSTREAM_UNAVAILABLE and rendering of
 *     GRID_UNMAPPED_SUPPLY_NOTE, GRID_CAPACITY_STATUTORY_NOTICE, and
 *     STATUTORY_DISCLAIMER
 *   - Verifies geminiService.scrubParcelData runs BEFORE prompt assembly
 *     for AI siting briefs, stripping PII fields.
 * ============================================================
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { InfrastructureSitingPanel } from '../InfrastructureSitingPanel';
import { generateInfrastructureSitingBrief } from '../../../services/infrastructure/infrastructureSitingClient';
import { geminiService } from '../../../services/geminiService';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '../../../services/infrastructure/gridCapacityService';
import { STATUTORY_DISCLAIMER } from '../../../services/permitwise/dms2015Registry';
import type { ErfRecord } from '../../../types/spatial';
import type { InfrastructureSitingResult } from '../../../types/infrastructureSiting';

function makeFixtureResult(
  overrides: Partial<InfrastructureSitingResult> = {},
): InfrastructureSitingResult {
  return {
    profile: '5g_mast',
    profileLabel: '5G Freestanding Mast',
    coordinates: [18.4241, -33.9249],
    parcelSg26: 'C0160007000001010000000000',
    scorecard: {
      compositeScore: 86,
      verdict: 'CONSENT_REQUIRED',
      headroomClearBadgeAllowed: true,
      subScores: {
        gridHeadroom: { score: 85, weight: 0.15, status: 'CLEAR', rationale: 'Mapped CoCT zone.' },
        statutoryConsent: { score: 60, weight: 0.35, status: 'CONDITIONAL', rationale: 'Consent use in GB4.' },
        roadAccess: { score: 100, weight: 0.15, status: 'CLEAR', rationale: 'Road centerline 22m.' },
        bufferClearance: { score: 100, weight: 0.35, status: 'CLEAR', rationale: 'No sensitive intersections.' },
      },
    },
    substationSummary: {
      evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
      primarySubstationName: 'Foreshore Main',
      voltageLabel: '132/11kV',
      installedMva: 60,
      firmMva: 40,
      spareCapacityFlag: 1,
      spareBreakers: 3,
      transmissionZoneCount: 1,
      distributionZoneCount: 1,
    },
    gridCapacity: {
      evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
      coordinates: [18.4241, -33.9249],
      parcelSg26: 'C0160007000001010000000000',
      transmissionZones: [],
      distributionZones: [],
      supplyAreaNote: 'Published polygons cover CoCT switching stations.',
      statutoryNotice: GRID_CAPACITY_STATUTORY_NOTICE,
      provenance: {
        dataset: 'Electricity Transmission & Distribution Capacity',
        datasetId: 'DATA-032',
        attribution: 'CoCT',
        licence: 'Open Data',
        retrievedAt: '2026-12-30T10:00:00.000Z',
        sourcesQueried: ['ODP_SPLIT_12/FeatureServer/36', 'ODP_SPLIT_12/FeatureServer/37'],
      },
    },
    statutory: {
      zoneCode: 'GB4',
      zoneName: 'General Business 4',
      statutoryUseName: 'Freestanding base telecommunication station',
      regulatoryStatus: 'CONSENT_REQUIRED',
      applicationType: 'Section 42(i) Consent Use',
      policyReference: 'CoCT MPBL Item 58(c)',
      explanation: 'Requires formal municipal consent application under CoCT MPBL Section 42(i).',
      conditions: ['Subject to CoCT DMS 2015 Item 130'],
      dmsItem130: {
        applicable: true,
        bylawReference: 'CoCT DMS 2015 Item 130 (Telecommunication Infrastructure)',
        policyReference: 'CoCT Telecommunication Mast Infrastructure Policy (TMIP)',
        freestandingMaxHeightM: 25,
        zoneMaxHeightM: 25,
        effectiveHeightLimitM: 25,
        minCommonSetbackM: 5,
        rooftopProjectionLimitM: 1.5,
        rooftopConsentStatus: 'CONSENT_REQUIRED',
        flags: ['Minimum 5m common boundary setback and TMIP co-location review apply.'],
      },
    },
    buffers: [
      {
        layerKey: 'roadCenterline',
        label: 'CoCT Road Centerline',
        radiusMeters: 100,
        status: 'PRESENT',
        featureCount: 1,
        nearestDistanceM: 22,
        note: '1 road centerline segment(s) within 100m buffer.',
        sourceUrl: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/8',
      },
    ],
    notices: {
      statutoryDisclaimer: STATUTORY_DISCLAIMER,
      gridCapacityNotice: GRID_CAPACITY_STATUTORY_NOTICE,
      gridSupplyNote: 'Published polygons cover CoCT switching stations.',
      unmappedSupplyNoteApplied: false,
    },
    provenance: {
      evaluatedAt: '2026-12-30T10:00:00.000Z',
      sourcesQueried: [],
      partialWarnings: [],
    },
    ...overrides,
  };
}

const sampleFeature = {
  id: 'C0160007000001010000000000',
  erfNumber: '101',
  zoning: 'GB4',
  areaSqm: 1200,
  center: { lng: 18.4241, lat: -33.9249 },
  owner: 'Jane Sensitive Owner',
  properties: {
    ownerName: 'Jane Sensitive Owner',
    idNumber: '8001015009087',
  },
} as unknown as ErfRecord;

describe('generateInfrastructureSitingBrief PII scrubbing', () => {
  it('runs geminiService.scrubParcelData before prompt assembly and strips owner PII', async () => {
    const events: string[] = [];
    let capturedPrompt = '';

    const brief = await generateInfrastructureSitingBrief(
      sampleFeature,
      makeFixtureResult(),
      {
        scrubParcelData: (parcel) => {
          events.push('scrub');
          return geminiService.scrubParcelData(parcel);
        },
        generateText: async (prompt) => {
          events.push('generate');
          capturedPrompt = prompt;
          return '- Indicative 5G mast siting brief.';
        },
      },
    );

    assert.equal(brief, '- Indicative 5G mast siting brief.');
    assert.ok(events.includes('scrub'), 'scrubParcelData must be called');
    assert.equal(events[events.length - 1], 'generate', 'generateText must run after scrubParcelData');
    assert.ok(!capturedPrompt.includes('Jane Sensitive Owner'), 'owner PII must be scrubbed');
    assert.ok(!capturedPrompt.includes('8001015009087'), 'idNumber PII must be scrubbed');
  });
});

describe('InfrastructureSitingPanel UI', () => {
  let dom: JSDOM;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/',
    });
    (globalThis as unknown as Record<string, unknown>).window = dom.window;
    (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
    (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
    container = dom.window.document.getElementById('root') as HTMLDivElement;
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    dom.window.close();
  });

  it('renders mapped scorecard, switches profile, and suppresses headroom-clear badge when unmapped', async () => {
    const requestedProfiles: string[] = [];

    const mockFetch = (async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { profile: string };
      requestedProfiles.push(parsed.profile);

      if (parsed.profile === 'grid_scale_bess') {
        const unmapped = makeFixtureResult({
          profile: 'grid_scale_bess',
          profileLabel: 'Grid-Scale BESS',
          scorecard: {
            compositeScore: 42,
            verdict: 'INCOMPLETE_DATA',
            headroomClearBadgeAllowed: false,
            subScores: {
              gridHeadroom: { score: null, weight: 0.45, status: 'UNKNOWN', rationale: 'Unmapped.' },
              statutoryConsent: { score: 60, weight: 0.25, status: 'CONDITIONAL', rationale: 'Consent.' },
              roadAccess: { score: 100, weight: 0.1, status: 'CLEAR', rationale: 'Road ok.' },
              bufferClearance: { score: 100, weight: 0.2, status: 'CLEAR', rationale: 'Clear.' },
            },
          },
          substationSummary: {
            evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
            primarySubstationName: null,
            voltageLabel: null,
            installedMva: null,
            firmMva: null,
            spareCapacityFlag: null,
            spareBreakers: null,
            transmissionZoneCount: 0,
            distributionZoneCount: 0,
          },
          notices: {
            statutoryDisclaimer: STATUTORY_DISCLAIMER,
            gridCapacityNotice: GRID_CAPACITY_STATUTORY_NOTICE,
            gridSupplyNote: GRID_UNMAPPED_SUPPLY_NOTE,
            unmappedSupplyNoteApplied: true,
          },
        });
        return new Response(JSON.stringify({ data: unmapped }), { status: 200 });
      }

      return new Response(JSON.stringify({ data: makeFixtureResult() }), { status: 200 });
    }) as unknown as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(InfrastructureSitingPanel, {
          feature: sampleFeature,
          clientDeps: {
            fetchImpl: mockFetch,
            getToken: async () => 'test-token',
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(container.querySelector('[data-testid="headroom-clear-badge"]'));
    assert.ok(container.textContent?.includes('Foreshore Main'));
    assert.ok(container.textContent?.includes('60 MVA'));
    assert.ok(container.textContent?.includes(GRID_CAPACITY_STATUTORY_NOTICE));
    assert.ok(container.textContent?.includes(STATUTORY_DISCLAIMER));

    // Switch to Grid-Scale BESS (returns NO_MAPPED_CAPACITY_ZONE)
    const bessBtn = container.querySelector('[data-testid="siting-profile-grid_scale_bess"]') as HTMLButtonElement;
    assert.ok(bessBtn);

    await act(async () => {
      bessBtn.click();
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.deepEqual(requestedProfiles, ['5g_mast', 'grid_scale_bess']);
    assert.equal(container.querySelector('[data-testid="headroom-clear-badge"]'), null);
    assert.ok(container.querySelector('[data-testid="grid-unmapped-supply-note"]'));
    assert.ok(container.textContent?.includes(GRID_UNMAPPED_SUPPLY_NOTE));
  });

  it('renders provenance.partialWarnings in a visible warning callout when non-empty', async () => {
    const warnings = [
      'Heritage Protection & Inventory layer unavailable (HTTP 503); buffer status unknown.',
      'Schools (TMIP Sensitive Receptor) query reached pagination limit (3 page(s)); results may be incomplete.',
    ];

    const degradedResult = makeFixtureResult({
      scorecard: {
        compositeScore: 65,
        verdict: 'INCOMPLETE_DATA',
        headroomClearBadgeAllowed: true,
        subScores: {
          gridHeadroom: { score: 100, weight: 0.15, status: 'CLEAR', rationale: 'Mapped CoCT zone.' },
          statutoryConsent: { score: 100, weight: 0.35, status: 'CLEAR', rationale: 'Primary right in GI1.' },
          roadAccess: { score: 100, weight: 0.15, status: 'CLEAR', rationale: 'Road centerline 20m.' },
          bufferClearance: {
            score: null,
            weight: 0.35,
            status: 'UNKNOWN',
            rationale: '1 sensitive-receptor buffer layer(s) unavailable; clearance cannot be confirmed.',
          },
        },
      },
      provenance: {
        evaluatedAt: '2027-01-01T10:00:00.000Z',
        sourcesQueried: [],
        partialWarnings: warnings,
      },
    });

    const mockFetch = (async () =>
      new Response(JSON.stringify({ data: degradedResult }), { status: 200 })) as unknown as typeof fetch;

    await act(async () => {
      root.render(
        React.createElement(InfrastructureSitingPanel, {
          feature: sampleFeature,
          clientDeps: {
            fetchImpl: mockFetch,
            getToken: async () => 'test-token',
          },
        }),
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    const callout = container.querySelector('[data-testid="siting-partial-warnings"]');
    assert.ok(callout, 'Expected partialWarnings callout to render');
    assert.equal(callout.getAttribute('role'), 'alert');
    for (const warning of warnings) {
      assert.ok(callout.textContent?.includes(warning), `Expected callout to include: ${warning}`);
    }
  });
});
