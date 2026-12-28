/**
 * ============================================================
 * FILE: src/components/planning/__tests__/PlanningWorkflowAndDrawer.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the 4-pillar planning workflow navigation,
 *   pillar-to-tab mapping, inline Gated/Preview availability badges,
 *   PlanningBriefingDrawer open/progress/error/report/close flows,
 *   and PlanningPage deep-linking and inline briefing integration.
 *
 * RESPONSIBILITIES:
 *   - Verify 4 workflow pillars cover all 11 studios with deterministic mapping
 *   - Verify getStudioAvailabilityBadge returns Gated/Preview/null accurately
 *   - Verify PlanningBriefingDrawer renders role="dialog", aria-modal="true",
 *     progress + Cancel, error + Retry, compiled report + PDF export,
 *     Automated Reports studio handoff, and Escape key dismissal
 *   - Verify PlanningPage renders 4 pillars, secondary studio pills with Gated
 *     badges before clicking, ?suburb=Retreat&tab=tax_udz deep-linking, and
 *     opens PlanningBriefingDrawer from Observatory without leaving Observatory
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit regression suite for /app/planning workflow pillars
 *   and inline briefing drawer.
 *
 * KEY ELEMENTS:
 *   - Pure mapping/badge assertions on planningWorkflow.ts
 *   - JSDOM + React 19 tests for PlanningBriefingDrawer and PlanningPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../planningWorkflow, ../PlanningBriefingDrawer, @/pages/app/PlanningPage
 *
 * DATA FLOW:
 *   Input: PlanningWorkspaceResponse and AutomatedPlanningReport test records
 *   Output: Assertions on pillar mapping, badge text, ARIA attributes, and drawer flows
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for workflow pillars and inline briefing drawer.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  PLANNING_WORKFLOW_PILLARS,
  getDefaultStudioForPillar,
  getPillarForStudio,
  getStudioAvailabilityBadge,
  isValidStudioTab,
  type StudioTab,
} from '../planningWorkflow';
import type { PlanningBriefingDrawerProps } from '../PlanningBriefingDrawer';
import type { AutomatedPlanningReport, PlanningWorkspaceResponse } from '@/types/planning';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore not initialized or already terminated
  }
});

function makeWorkspaceRecord(overrides?: {
  suburb?: string;
  accessibilityAvailability?: 'live' | 'derived' | 'gated';
  climateAvailability?: 'live' | 'gated';
  hotspotsAvailability?: 'live' | 'empty' | 'gated';
}): PlanningWorkspaceResponse {
  const suburb = overrides?.suburb ?? 'Cape Town';
  const baseProv = {
    source: 'CoCT Open Data',
    custodian: 'City of Cape Town',
    lastUpdated: '2026-12-28',
    version: '1.0',
    availability: 'live' as const,
  };
  return {
    success: true,
    suburb,
    suburbStats: null,
    center: [18.4241, -33.9249],
    activeParcel: null,
    commercialClearanceApproved: false,
    generatedAt: '2026-12-28T10:00:00.000Z',
    tenantId: 'tenant-test',
    studios: {
      observatory: {
        metrics: [
          {
            id: 'm1',
            indicatorKey: 'median_val',
            title: 'Median Municipal Valuation',
            category: 'housing',
            currentValue: 1850000,
            unit: 'ZAR',
            historicalTrendPct: 4.2,
            geographyLevel: 'suburb',
            geographyName: suburb,
            lastUpdated: '2026-12-28',
            confidenceRating: 'Authoritative',
            sourceCustodian: 'CoCT GV2022',
          },
        ],
        provenance: baseProv,
      },
      housing: { scores: [], provenance: { ...baseProv, availability: 'derived' } },
      infrastructure: {
        result: {
          id: 'sc-1',
          input: {
            scenarioName: 'Baseline',
            targetSuburbOrDistrict: suburb,
            projectedNewUnits: 120,
            projectedNewPopulation: 372,
            targetDensityUnitsPerHa: 45,
            implementationYear: 2028,
          },
          baseline: {
            existingPopulation: 12000,
            existingUnits: 4000,
            existingWaterKlDay: 1800,
            existingPowerMva: 14,
          },
          projected: {
            waterDailyDemandKilolitres: 56,
            waterBaselineComparisonDeltaPct: 3.1,
            sanitationDailyEffluentKilolitres: 45,
            sanitationBaselineDeltaPct: 3.1,
            peakElectricityDemandMva: 0.42,
            solidWasteWeeklyTonnes: 1.8,
            requiredSchoolClassrooms: 2,
            requiredPrimaryHealthCareHoursWeekly: 18,
            bottlenecksIdentified: [],
          },
          differenceSummary: 'Baseline scenario.',
          confidenceScore: 78,
          generatedAt: '2026-12-28T10:00:00.000Z',
          tenantId: 'tenant-test',
        },
        provenance: { ...baseProv, availability: 'derived' },
      },
      accessibility: {
        profile: null,
        provenance: {
          ...baseProv,
          availability: overrides?.accessibilityAvailability ?? 'gated',
          note: 'BigQuery OSM summary unavailable.',
        },
      },
      change: { observations: [], provenance: { ...baseProv, availability: 'empty' } },
      hotspots: {
        clusters: [],
        provenance: {
          ...baseProv,
          availability: overrides?.hotspotsAvailability ?? 'gated',
          note: 'C3 feed gated pending clearance.',
        },
      },
      climate: {
        profile: null,
        provenance: {
          ...baseProv,
          availability: overrides?.climateAvailability ?? 'gated',
          note: 'Floodline overlays gated pending clearance.',
        },
      },
      community: { submissions: [], provenance: { ...baseProv, availability: 'empty' } },
      screening: { assessment: null, provenance: { ...baseProv, availability: 'empty' } },
      reports: { provenance: baseProv },
      taxUdz: { provenance: baseProv },
    },
    agentActivities: [],
  };
}

const SAMPLE_REPORT: AutomatedPlanningReport = {
  id: 'rep-2026-01',
  reportType: 'suburb_resilience_audit',
  title: 'Retreat Suburb Advisory Resilience Audit',
  targetGeography: 'Retreat',
  generatedByUserId: 'planner-1',
  tenantId: 'tenant-test',
  createdAt: '2026-12-28T10:05:00.000Z',
  executiveSummary: 'Retreat exhibits strong transit corridor potential with moderate stormwater constraints.',
  keyIndicators: [],
  spatialFindings: [
    'Public transit corridor within 800m of primary mixed-use nodes.',
    'Bulk water capacity supports +120 infill units without immediate upgrade.',
  ],
  statutoryRuleSummary: 'CoCT MPBL 2015 General Residential parameters apply; pre-screening only.',
  mitigationMatrix: [],
  evidenceCitations: [
    {
      sourceName: 'CoCT General Valuation Roll 2022',
      custodian: 'City of Cape Town',
      date: '2026-12-28',
      license: 'Open Municipal Data',
    },
  ],
  status: 'ready',
};

function setupDom(url = 'http://localhost/app/planning') {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'KeyboardEvent',
    'MouseEvent',
    'PointerEvent',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLButtonElement',
    'HTMLInputElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'ResizeObserver',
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
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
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

test('PLANNING_WORKFLOW_PILLARS groups all 11 studios into 4 workflow pillars accurately', () => {
  assert.equal(PLANNING_WORKFLOW_PILLARS.length, 4);
  assert.deepEqual(
    PLANNING_WORKFLOW_PILLARS.map((p) => p.label),
    [
      'Overview & Briefings',
      'Site & Zoning',
      'Field & Community',
      'Spatial Layers & Resilience',
    ],
  );

  const allStudios = PLANNING_WORKFLOW_PILLARS.flatMap((p) => p.studios.map((s) => s.id));
  assert.equal(allStudios.length, 11);
  assert.equal(new Set(allStudios).size, 11);

  assert.equal(getPillarForStudio('observatory'), 'overview');
  assert.equal(getPillarForStudio('reports'), 'overview');
  assert.equal(getPillarForStudio('housing'), 'site_zoning');
  assert.equal(getPillarForStudio('infrastructure'), 'site_zoning');
  assert.equal(getPillarForStudio('screening'), 'site_zoning');
  assert.equal(getPillarForStudio('tax_udz'), 'site_zoning');
  assert.equal(getPillarForStudio('change'), 'field_community');
  assert.equal(getPillarForStudio('community'), 'field_community');
  assert.equal(getPillarForStudio('accessibility'), 'spatial_resilience');
  assert.equal(getPillarForStudio('climate'), 'spatial_resilience');
  assert.equal(getPillarForStudio('hotspots'), 'spatial_resilience');

  assert.equal(getDefaultStudioForPillar('overview'), 'observatory');
  assert.equal(getDefaultStudioForPillar('site_zoning'), 'housing');
  assert.equal(getDefaultStudioForPillar('field_community'), 'change');
  assert.equal(getDefaultStudioForPillar('spatial_resilience'), 'accessibility');

  assert.equal(isValidStudioTab('tax_udz'), true);
  assert.equal(isValidStudioTab('unknown'), false);
  assert.equal(isValidStudioTab(null), false);
});

test('getStudioAvailabilityBadge derives Gated and Preview badges from workspace provenance', () => {
  const gatedWorkspace = makeWorkspaceRecord({
    accessibilityAvailability: 'gated',
    climateAvailability: 'gated',
    hotspotsAvailability: 'gated',
  });

  assert.equal(getStudioAvailabilityBadge('accessibility', gatedWorkspace), 'Gated');
  assert.equal(getStudioAvailabilityBadge('climate', gatedWorkspace), 'Gated');
  assert.equal(getStudioAvailabilityBadge('hotspots', gatedWorkspace), 'Gated');
  assert.equal(getStudioAvailabilityBadge('observatory', gatedWorkspace), null);
  assert.equal(getStudioAvailabilityBadge('tax_udz', gatedWorkspace), null);

  // When hotspots is cleared (not gated) but still has no live C3 feed, show Preview
  const clearedEmptyHotspots = makeWorkspaceRecord({
    accessibilityAvailability: 'derived',
    climateAvailability: 'live',
    hotspotsAvailability: 'empty',
  });
  assert.equal(getStudioAvailabilityBadge('accessibility', clearedEmptyHotspots), null);
  assert.equal(getStudioAvailabilityBadge('climate', clearedEmptyHotspots), null);
  assert.equal(getStudioAvailabilityBadge('hotspots', clearedEmptyHotspots), 'Preview');

  // When workspace is not loaded yet, no badge is fabricated
  assert.equal(getStudioAvailabilityBadge('climate', null), null);
});

test('PlanningBriefingDrawer renders compilation progress, Cancel, error + Retry, report + PDF export, and Escape close', async () => {
  const dom = setupDom();
  let root!: Root;
  try {
    const [{ createRoot }, { PlanningBriefingDrawer }] = await Promise.all([
      import('react-dom/client'),
      import('../PlanningBriefingDrawer'),
    ]);

    let closedCount = 0;
    let cancelCount = 0;
    let retryCount = 0;
    let exportCount = 0;
    let openStudioCount = 0;

    const renderDrawer = async (props: Partial<PlanningBriefingDrawerProps>) => {
      await act(async () => {
        root.render(
          React.createElement(PlanningBriefingDrawer, {
            isOpen: true,
            onClose: () => {
              closedCount += 1;
            },
            suburb: 'Retreat',
            erfNumber: '1029',
            report: null,
            isGenerating: false,
            progressPct: 0,
            error: null,
            isExportingPdf: false,
            pdfError: null,
            onCancel: () => {
              cancelCount += 1;
            },
            onRetry: () => {
              retryCount += 1;
            },
            onExportPdf: () => {
              exportCount += 1;
            },
            onOpenFullStudio: () => {
              openStudioCount += 1;
            },
            ...props,
          }),
        );
      });
    };

    root = createRoot(dom.container);

    // 1. Compiling state
    await renderDrawer({ isGenerating: true, progressPct: 45 });
    const dialog = dom.dom.window.document.querySelector('[role="dialog"]');
    assert(dialog, 'Drawer must render role="dialog"');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    assert(dialog.textContent?.includes('45%'), 'Progress percentage must be visible');
    const getButtons = (rootEl: ParentNode): HTMLButtonElement[] =>
      Array.from(rootEl.querySelectorAll('button')) as HTMLButtonElement[];

    const cancelBtn = getButtons(dialog).find((b) =>
      b.textContent?.includes('Cancel'),
    );
    assert(cancelBtn, 'Cancel button must render while generating');
    await act(async () => {
      cancelBtn.click();
    });
    assert.equal(cancelCount, 1);

    // 2. Error state with Retry
    await renderDrawer({ isGenerating: false, error: 'Upstream report compiler timed out.' });
    const alertBox = dialog.querySelector('[role="alert"]');
    assert(alertBox?.textContent?.includes('Upstream report compiler timed out.'));
    const retryBtn = getButtons(dialog).find((b) =>
      b.textContent?.includes('Retry compilation'),
    );
    assert(retryBtn, 'Retry button must render on error');
    await act(async () => {
      retryBtn.click();
    });
    assert.equal(retryCount, 1);

    // 3. Compiled report state with PDF export + Open Automated Reports Studio
    await renderDrawer({ isGenerating: false, error: null, report: SAMPLE_REPORT });
    assert(dialog.textContent?.includes(SAMPLE_REPORT.title));
    assert(dialog.textContent?.includes(SAMPLE_REPORT.executiveSummary));
    assert(dialog.textContent?.includes(SAMPLE_REPORT.spatialFindings[0]));
    assert(dialog.textContent?.includes('CoCT General Valuation Roll 2022'));

    const pdfBtn = getButtons(dialog).find((b) =>
      b.textContent?.includes('Print / Export PDF'),
    );
    assert(pdfBtn, 'PDF export button must render when report is ready');
    await act(async () => {
      pdfBtn.click();
    });
    assert.equal(exportCount, 1);

    const openStudioBtn = getButtons(dialog).find((b) =>
      b.textContent?.includes('Open Automated Reports Studio'),
    );
    assert(openStudioBtn, 'Link to open full Automated Reports studio must render');
    await act(async () => {
      openStudioBtn.click();
    });
    assert.equal(openStudioCount, 1);

    // 4. Escape key dismissal
    await act(async () => {
      dialog.dispatchEvent(
        new dom.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });
    assert.equal(closedCount, 1, 'Pressing Escape must invoke onClose');

    await act(async () => {
      root.unmount();
    });
  } finally {
    dom.cleanup();
  }
});

test('PlanningPage renders 4 pillars, Gated badges, ?suburb=Retreat&tab=tax_udz deep-link, and inline briefing drawer', async () => {
  const dom = setupDom('http://localhost/app/planning?suburb=Retreat&tab=tax_udz');
  const originalFetch = globalThis.fetch;
  let root!: Root;
  try {
    const workspaceData = makeWorkspaceRecord({ suburb: 'Retreat' });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/planning/workspace/report')) {
        return new Response(JSON.stringify({ report: SAMPLE_REPORT }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/planning/workspace')) {
        return new Response(JSON.stringify(workspaceData), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/suburbs')) {
        return new Response(JSON.stringify({ suburbs: [{ suburb: 'Retreat' }, { suburb: 'Cape Town' }], total: 2 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const [{ createRoot }, { AuthContext }, { PlanningPage }] = await Promise.all([
      import('react-dom/client'),
      import('@/contexts/AuthContext'),
      import('@/pages/app/PlanningPage'),
    ]);

    const authValue = {
      user: { uid: 'planner-1', email: 'planner@capewise.test', getIdToken: async () => 'token-1' },
      profile: { uid: 'planner-1', email: 'planner@capewise.test', role: 'standard_user', tenantId: 'tenant-test' },
      tenant: { id: 'tenant-test', name: 'CapeWise Test' },
      loading: false,
      isGuest: false,
      signIn: async () => {},
      signUp: async () => {},
      signOut: async () => {},
      enterGuestMode: () => {},
      refreshProfile: async () => {},
    } as unknown as React.ContextType<typeof AuthContext>;

    root = createRoot(dom.container);
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: authValue },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/planning?suburb=Retreat&tab=tax_udz'] },
            React.createElement(PlanningPage),
          ),
        ),
      );
    });

    // Wait a tick for async workspace fetch
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const doc = dom.dom.window.document;

    // 1. Top-level navigation has 4 pillars (not 11 flat tabs)
    const pillarList = doc.querySelector('[role="tablist"][aria-label="Planning workflow pillars"]');
    assert(pillarList, 'Workflow pillars tablist must exist');
    const pillarTabs = Array.from(pillarList.querySelectorAll('[role="tab"]'));
    assert.equal(pillarTabs.length, 4, 'Must render exactly 4 top-level workflow pillars');

    // 2. Deep-link ?suburb=Retreat&tab=tax_udz activates Site & Zoning and SARS UDZ Tax Studio
    const siteZoningTab = doc.getElementById('pillar-tab-site_zoning');
    assert.equal(siteZoningTab?.getAttribute('aria-selected'), 'true');
    const taxTab = doc.getElementById('studio-tab-tax_udz');
    assert.equal(taxTab?.getAttribute('aria-selected'), 'true');
    assert(doc.getElementById('studio-panel-tax_udz'), 'SARS UDZ Tax Studio panel must be active');

    // 3. Keyboard navigation across pillars (ArrowRight from Site & Zoning -> Field & Community -> Spatial Layers & Resilience)
    await act(async () => {
      siteZoningTab?.dispatchEvent(
        new dom.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });
    assert.equal(doc.getElementById('pillar-tab-field_community')?.getAttribute('aria-selected'), 'true');
    assert.equal(doc.getElementById('studio-tab-change')?.getAttribute('aria-selected'), 'true');

    // Switch to Spatial Layers & Resilience and verify Gated badges appear before clicking
    const spatialTab = doc.getElementById('pillar-tab-spatial_resilience');
    assert(spatialTab);
    await act(async () => {
      spatialTab.click();
    });
    const studioList = doc.getElementById('planning-studio-selector');
    assert(studioList);
    const spatialStudios = Array.from(studioList.querySelectorAll('[role="tab"]'));
    assert.equal(spatialStudios.length, 3);
    const expectedGated: StudioTab[] = ['accessibility', 'climate', 'hotspots'];
    for (const studioId of expectedGated) {
      const btn = doc.getElementById(`studio-tab-${studioId}`);
      assert(btn?.textContent?.includes('Gated'), `Expected Gated badge on ${studioId}`);
    }

    // 4. Switch to Overview & Briefings -> Observatory, click Generate Advisory Planning Brief, verify drawer opens inline
    const overviewTab = doc.getElementById('pillar-tab-overview');
    assert(overviewTab);
    await act(async () => {
      overviewTab.click();
    });
    assert(doc.getElementById('studio-panel-observatory'), 'Observatory panel must be active');

    const generateBtn = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      b.textContent?.includes('Generate Advisory Planning Brief'),
    );
    assert(generateBtn, 'Generate Advisory Planning Brief button must exist on Observatory');

    await act(async () => {
      generateBtn.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 30));
    });

    const drawer = doc.querySelector('[role="dialog"]');
    assert(drawer, 'Clicking Generate Advisory Planning Brief must open PlanningBriefingDrawer');
    assert.equal(drawer.getAttribute('aria-modal'), 'true');
    assert(drawer.textContent?.includes(SAMPLE_REPORT.title), 'Compiled report title must appear in drawer');
    assert(drawer.textContent?.includes(SAMPLE_REPORT.executiveSummary), 'Executive summary must appear in drawer');
    assert(
      doc.getElementById('studio-panel-observatory'),
      'User must remain on Observatory while viewing the inline briefing drawer',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = originalFetch;
    dom.cleanup();
  }
});
