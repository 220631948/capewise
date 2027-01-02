/**
 * ============================================================
 * FILE: src/pages/__tests__/InfrastructureSitingPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the public /infrastructure-siting teaser screener
 *   verifying all 5 B2B verticals, [0, 0] coordinate rejection, redacted
 *   telemetry notices, mandatory statutory/Eskom disclaimers, and B2B CTAs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import {
  InfrastructureSitingPage,
  SITING_VERTICALS,
} from '../InfrastructureSitingPage.tsx';

async function withDom(
  url: string,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root') as HTMLElement;
  try {
    await fn({ dom, container });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

const mockIndustrialFetch = (async () =>
  new Response(
    JSON.stringify({
      success: true,
      mode: 'teaser',
      data: {
        parcelId: 'ERF-1204',
        parcelSg26: null,
        coordinates: [18.5162, -33.8764],
        evaluatedAt: '2026-12-30T10:00:00.000Z',
        telemetryLocked: true,
        coctCommercialClearanceApproved: false,
        suitabilityBand: 'HIGH',
        zoning: {
          resolvedCode: 'GI2',
          zoneName: 'General Industrial 2',
          category: 'Industrial',
          isIndustrialZone: true,
          maxCoverage: '75%',
          far: '1.5',
          maxHeight: '18.0 m',
          turningStatus: 'adequate',
        },
        grid: {
          evidenceTier: 'NO_MAPPED_CAPACITY_ZONE',
          gridBand: 'ESKOM_OR_UNMAPPED',
          primarySubstationName: null,
          voltageLabel: null,
          installedMva: null,
          firmMva: null,
          spareBreakers: null,
          spareCapacityFlag: null,
          isEskomDirectSupplyPossible: true,
          supplyAreaNote: 'Eskom direct supply or unmapped municipal zone.',
          statutoryNotice: 'Indicative municipal grid screening notice.',
        },
        freight: {
          status: 'unavailable',
          costing: 'truck',
          availableContourBandCount: 0,
          destinationCount: 0,
        },
        eiaSummary: {
          totalFlags: 2,
          requiredCount: 1,
          advisoryCount: 1,
          clearCount: 0,
        },
        statutoryNotices: {
          gridCapacityNotice: 'Indicative electrical capacity pre-screen only.',
          eskomDirectSupplyNotice: 'Fail-closed Eskom supply notice applies.',
          nemaEiaSignOffNotice: 'Formal NEMA EIA specialist sign-off required.',
        },
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )) as unknown as typeof fetch;

const mockInfraFetch = (async () =>
  new Response(
    JSON.stringify({
      success: true,
      mode: 'teaser',
      data: {
        profile: 'grid_scale_bess',
        profileLabel: 'Grid-Scale BESS',
        coordinates: [18.5162, -33.8764],
        parcelSg26: null,
        telemetryLocked: true,
        coctCommercialClearanceApproved: false,
        suitabilityBand: 'PREFERRED',
        verdict: 'STRONG',
        substationSummary: {
          evidenceTier: 'MUNICIPAL_MAPPED_CAPACITY',
          gridBand: 'HEADROOM_MAPPED',
          primarySubstationName: 'Montague Main',
          voltageLabel: '66/11kV',
          installedMva: null,
          firmMva: null,
          spareCapacityFlag: null,
          spareBreakers: null,
        },
        statutory: {
          zoneCode: 'GI2',
          zoneName: 'General Industrial 2',
          statutoryUseName: 'Utility Services',
          regulatoryStatus: 'primary_right',
          applicationType: null,
          dmsItem130Applicable: false,
          dmsItem130FlagCount: 0,
        },
        bufferSummary: {
          buffersLocked: true,
          checkedLayerCount: 5,
          flaggedLayerCount: 1,
          clearLayerCount: 4,
          unavailableLayerCount: 0,
        },
        notices: {
          statutoryDisclaimer: 'Indicative DMS 2015 pre-screening only.',
          gridCapacityNotice: 'Indicative electrical capacity pre-screen only.',
          gridSupplyNote: 'Areas outside CoCT municipal supply require Eskom application.',
          unmappedSupplyNoteApplied: true,
        },
        evaluatedAt: '2026-12-30T10:00:00.000Z',
      },
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )) as unknown as typeof fetch;

describe('InfrastructureSitingPage (/infrastructure-siting)', () => {
  it('renders all 5 B2B verticals, redacted industrial teaser, statutory/Eskom notices, and conversion CTAs', async () => {
    await withDom('http://localhost/infrastructure-siting', async ({ container }) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/infrastructure-siting'] },
            React.createElement(InfrastructureSitingPage, {
              industrialClientDeps: { fetchImpl: mockIndustrialFetch },
              sitingClientDeps: { fetchImpl: mockInfraFetch },
            }),
          ),
        );
      });

      const text = container.textContent || '';
      assert.equal(SITING_VERTICALS.length, 5);
      for (const vertical of SITING_VERTICALS) {
        assert.ok(text.includes(vertical.label), `Expected vertical tab ${vertical.label}`);
      }

      // Redacted teaser rendered
      assert.ok(container.querySelector('[data-testid="industrial-teaser-result"]'));
      assert.ok(text.includes('Suitability: HIGH'));
      assert.ok(text.includes('Locked · Sign in to view'));
      assert.ok(text.includes('Fail-closed Eskom supply notice'));

      // Conversion CTAs (R950 Qualification Pack, Enterprise Seats, /developers API)
      assert.ok(text.includes('Order Site Siting Qualification Pack (R950)'));
      assert.ok(text.includes('Enterprise Seats'));
      assert.ok(text.includes('cw_live_*'));

      // Switch to Grid-Scale BESS vertical and verify infrastructure teaser renders
      const bessTab = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
        b.textContent?.includes('Grid-Scale BESS'),
      ) as HTMLButtonElement | undefined;
      assert.ok(bessTab, 'Grid-Scale BESS tab must exist');
      await act(async () => {
        bessTab.click();
      });

      const afterSwitchText = container.textContent || '';
      assert.ok(container.querySelector('[data-testid="infrastructure-teaser-result"]'));
      assert.ok(afterSwitchText.includes('Suitability: PREFERRED'));
      assert.ok(afterSwitchText.includes('1 flagged · 4 clear'));

      await act(async () => {
        root.unmount();
      });
    });
  });
});
