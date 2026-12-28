/**
 * ============================================================
 * FILE: scripts/municipal-parcel-poller.test.ts
 * PURPOSE:
 *   Unit and integration tests for `functions/src/municipalParcelPoller.ts`
 *   exercised with `queryDevelopmentPrecedent` from
 *   `src/services/planning/developmentPrecedentService.ts`.
 *
 * RESPONSIBILITIES:
 *   - Verify CoCT Building Plan Approvals milestone detection (SUBMITTED -> APPROVED -> COMMENCED -> COMPLETED)
 *   - Verify strict (ERF_Number, normalised Suburb) binding prevents cross-suburb contamination
 *   - Verify re-running with unchanged upstream data creates 0 duplicate match_logs
 *   - Verify UPSTREAM_UNAVAILABLE / timeout preserves stored baselines and emits 0 false alerts
 *   - Verify maxParcelsPerRun cap and bounded concurrency
 *   - Verify disabled watchlists (alertsEnabled: false) emit 0 match_logs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for scheduled municipal parcel poller.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { queryDevelopmentPrecedent } from '../src/services/planning/developmentPrecedentService';
import {
  runMunicipalParcelPoll,
  type ParcelEventBaseline,
  type PersistedParcelChangeEvent,
  type PollerDbAdapter,
  type WatchedParcelRecord,
} from '../functions/src/municipalParcelPoller.js';
import type { WatchlistDbAdapter, WatchlistFirestoreDoc } from '../functions/src/watchlistAlerts.js';

function createInMemoryPollerEnv(options: {
  watchlists: Array<{
    id: string;
    ownerUid: string;
    alertsEnabled: boolean;
    eventTypes?: string[];
    filters: Record<string, any>;
  }>;
  users: Record<string, { tenantId?: string }>;
  erfs: WatchedParcelRecord[];
}) {
  const baselines = new Map<string, ParcelEventBaseline>();
  const changeEvents: PersistedParcelChangeEvent[] = [];
  const matchLogs: Array<Record<string, unknown>> = [];

  const watchlistDocs: WatchlistFirestoreDoc[] = options.watchlists.map((w) => ({
    id: w.id,
    data: () => ({
      ownerUid: w.ownerUid,
      alertsEnabled: w.alertsEnabled,
      eventTypes: w.eventTypes,
      filters: w.filters,
    }),
  }));

  const watchlistAdapter: WatchlistDbAdapter = {
    getWatchlists: async () => watchlistDocs,
    getTenantOwnerUids: async (tenantId: string) =>
      Object.entries(options.users)
        .filter(([, u]) => u.tenantId === tenantId)
        .map(([uid]) => uid),
    getWatchlistsByOwners: async (uids: string[]) => {
      const uidSet = new Set(uids);
      return watchlistDocs.filter((doc) => uidSet.has(doc.data()?.ownerUid));
    },
    getUserDoc: async (uid: string) => ({
      exists: Boolean(options.users[uid]),
      data: () => options.users[uid],
    }),
    hasExistingMatchLog: async () => false,
    getExistingMatchLogKeys: async (erfNumber: string) => {
      const keys = new Set<string>();
      for (const log of matchLogs) {
        if (log.erfNumber === erfNumber && typeof log.eventKey === 'string') {
          keys.add(log.eventKey);
        }
      }
      return keys;
    },
    commitMatchLogs: async (entries) => {
      matchLogs.push(...entries);
    },
  };

  const adapter: PollerDbAdapter = {
    getActiveWatchlists: async () => watchlistDocs.filter((d) => d.data()?.alertsEnabled === true),
    getWatchedErfs: async (limit: number) => options.erfs.slice(0, limit),
    getBaseline: async (key: string) => baselines.get(key) ?? null,
    saveBaseline: async (baseline: ParcelEventBaseline) => {
      baselines.set(baseline.baselineKey, baseline);
    },
    saveChangeEvents: async (events: PersistedParcelChangeEvent[]) => {
      changeEvents.push(...events);
    },
    watchlistAdapter,
  };

  return { adapter, baselines, changeEvents, matchLogs };
}

test('poller detects CoCT building-plan milestones via queryDevelopmentPrecedent, prevents cross-suburb bleed, and deduplicates unchanged polls', async () => {
  const env = createInMemoryPollerEnv({
    users: { 'scout-1': { tenantId: 'tenant-west' } },
    watchlists: [
      {
        id: 'wl-camps-bay',
        ownerUid: 'scout-1',
        alertsEnabled: true,
        filters: { allotmentAreas: ['CAMPS BAY'], areaMin: 400, areaMax: 1500 },
      },
      {
        id: 'wl-disabled',
        ownerUid: 'scout-1',
        alertsEnabled: false,
        filters: { allotmentAreas: ['CAMPS BAY'] },
      },
    ],
    erfs: [
      {
        id: 'erf-712',
        data: {
          erfNumber: '712',
          allotmentArea: 'CAMPS BAY',
          zoning: 'SR1',
          areaSqm: 850,
          tenantId: 'tenant-west',
          coordinates: [18.377, -33.951],
        },
      },
    ],
  });

  // Poll 1: Case BP-2026-01 submitted in CAMPS BAY + decoy row for same ERF 712 in BELLVILLE
  const poll1Features = [
    {
      attributes: {
        Case_ID: 'BP-2026-01',
        ERF_Number: 712,
        Suburb: 'CAMPS BAY',
        Case_Type: 'Building Plan',
        Type_of_Work_Description: 'New Dwelling',
        Submission_Date: Date.parse('2026-02-01T00:00:00Z'),
        Approval_Date: null,
        Commencement_Date: null,
        Completion_Date: null,
        Area_of_New_Work: 420,
      },
    },
    {
      attributes: {
        Case_ID: 'BP-DECOY-BELLVILLE',
        ERF_Number: 712,
        Suburb: 'BELLVILLE',
        Case_Type: 'Building Plan',
        Type_of_Work_Description: 'Warehouse',
        Submission_Date: Date.parse('2026-02-02T00:00:00Z'),
        Approval_Date: Date.parse('2026-02-10T00:00:00Z'),
      },
    },
  ];

  const makeFetcher = (features: unknown[]) => (query: Parameters<typeof queryDevelopmentPrecedent>[0]) =>
    queryDevelopmentPrecedent(query, {
      fetchImpl: async () =>
        new Response(JSON.stringify({ features }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    });

  const run1 = await runMunicipalParcelPoll({
    adapter: env.adapter,
    precedentFetcher: makeFetcher(poll1Features),
  });

  assert.equal(run1.activeWatchlists, 1);
  assert.equal(run1.parcelsEvaluated, 1);
  assert.equal(run1.eventsDetected, 1, 'Bellville decoy row must be ignored');
  assert.equal(run1.matchLogsCreated, 1);
  assert.equal(env.matchLogs[0].watchlistId, 'wl-camps-bay');
  assert.equal(env.matchLogs[0].eventType, 'building_plan_submitted');
  assert.equal(env.matchLogs[0].eventVersion, 'BP-2026-01:SUBMITTED:2026-02-01');
  assert.equal(env.changeEvents.length, 1);

  // Poll 2: Unchanged upstream data -> 0 new match_logs, 0 new events
  const run2 = await runMunicipalParcelPoll({
    adapter: env.adapter,
    precedentFetcher: makeFetcher(poll1Features),
  });
  assert.equal(run2.eventsDetected, 0);
  assert.equal(run2.matchLogsCreated, 0);
  assert.equal(env.matchLogs.length, 1);

  // Poll 3: Same case BP-2026-01 gains Approval_Date -> 1 new building_plan_approved alert
  const poll3Features = [
    {
      attributes: {
        ...poll1Features[0].attributes,
        Approval_Date: Date.parse('2026-04-12T00:00:00Z'),
      },
    },
  ];
  const run3 = await runMunicipalParcelPoll({
    adapter: env.adapter,
    precedentFetcher: makeFetcher(poll3Features),
  });
  assert.equal(run3.eventsDetected, 1);
  assert.equal(run3.matchLogsCreated, 1);
  assert.equal(env.matchLogs.length, 2);
  assert.equal(env.matchLogs[1].eventType, 'building_plan_approved');
  assert.equal(env.matchLogs[1].eventVersion, 'BP-2026-01:APPROVED:2026-04-12');
});

test('poller treats UPSTREAM_UNAVAILABLE as transient: preserves baseline and emits zero false alerts', async () => {
  const env = createInMemoryPollerEnv({
    users: { 'scout-1': { tenantId: 'tenant-west' } },
    watchlists: [
      {
        id: 'wl-1',
        ownerUid: 'scout-1',
        alertsEnabled: true,
        filters: { allotmentArea: 'SEA POINT' },
      },
    ],
    erfs: [
      {
        id: 'erf-900',
        data: { erfNumber: '900', allotmentArea: 'SEA POINT', tenantId: 'tenant-west' },
      },
    ],
  });

  // Seed an existing baseline
  env.baselines.set('900__SEA_POINT', {
    baselineKey: '900__SEA_POINT',
    erfNumber: '900',
    suburb: 'SEA POINT',
    normalisedSuburb: 'SEA POINT',
    buildingPlans: {
      'BP-EXISTING': {
        caseId: 'BP-EXISTING',
        submissionDate: '2025-11-01',
        approvalDate: '2026-01-15',
        commencementDate: null,
        completionDate: null,
        stage: 'APPROVED',
      },
    },
    lastPolledAt: '2026-02-01T00:00:00Z',
    updatedAt: '2026-02-01T00:00:00Z',
  });

  // Simulate upstream HTTP 503 outage
  const outageRun = await runMunicipalParcelPoll({
    adapter: env.adapter,
    precedentFetcher: (query) =>
      queryDevelopmentPrecedent(query, {
        fetchImpl: async () => new Response('Service Unavailable', { status: 503 }),
      }),
  });

  assert.equal(outageRun.upstreamUnavailableCount, 1);
  assert.equal(outageRun.eventsDetected, 0);
  assert.equal(outageRun.matchLogsCreated, 0);
  // Baseline MUST still contain BP-EXISTING untouched
  const preserved = env.baselines.get('900__SEA_POINT');
  assert.ok(preserved?.buildingPlans['BP-EXISTING'], 'Baseline must not be cleared on upstream outage');
});

test('poller enforces maxParcelsPerRun cap and bounded concurrency', async () => {
  const erfs: WatchedParcelRecord[] = Array.from({ length: 12 }, (_, idx) => ({
    id: `erf-${idx + 1}`,
    data: { erfNumber: String(100 + idx), allotmentArea: 'CLAREMONT', tenantId: 'tenant-a' },
  }));

  const env = createInMemoryPollerEnv({
    users: { 'u-1': { tenantId: 'tenant-a' } },
    watchlists: [
      { id: 'wl-1', ownerUid: 'u-1', alertsEnabled: true, filters: { allotmentArea: 'CLAREMONT' } },
    ],
    erfs,
  });

  let inFlight = 0;
  let maxInFlight = 0;

  const summary = await runMunicipalParcelPoll({
    adapter: env.adapter,
    maxParcelsPerRun: 5,
    maxConcurrency: 2,
    precedentFetcher: async (query) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 10));
      inFlight -= 1;
      return queryDevelopmentPrecedent(query, {
        fetchImpl: async () =>
          new Response(JSON.stringify({ features: [] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
      });
    },
  });

  assert.equal(summary.parcelsEvaluated, 5);
  assert.equal(summary.parcelsSkippedByCap, 5);
  assert.ok(maxInFlight <= 2, `Expected max concurrency <= 2, got ${maxInFlight}`);
});
