/**
 * ============================================================
 * FILE: functions/src/municipalParcelPoller.ts
 * PURPOSE:
 *   Scheduled Cloud Function (`onSchedule`) and testable polling engine that
 *   batches active watched Cape Town parcels, queries the official CoCT
 *   Building Plan Approvals register, diffs building-plan milestones and
 *   parcel attributes against stored baselines, persists canonical change
 *   events, and emits versioned `match_logs` alerts.
 *
 * RESPONSIBILITIES:
 *   - Select only active watchlists (`alertsEnabled === true`), never querying
 *     `watchlists` by `tenantId`
 *   - Bound per-run parcel counts (`maxParcelsPerRun`) and upstream concurrency
 *     (`maxConcurrency`) to stay within CoCT ArcGIS rate limits and Cloud
 *     Functions execution budgets
 *   - Deduplicate upstream queries by normalised `(erfNumber, suburb)`
 *   - Treat upstream outages (`UPSTREAM_UNAVAILABLE` / timeout) as transient:
 *     never clear stored baselines and never emit false alerts
 *   - Detect building-plan milestones (submission, approval, commencement,
 *     completion) as well as zoning, HPOZ, and valuation shifts
 *   - Persist updated baselines (`parcel_event_baselines`) and canonical
 *     change events (`parcel_change_events`) for `/api/planning/changes`
 *   - Emit event-typed `match_logs` entries deduplicated by
 *     `(watchlistId, erfNumber, eventType, eventVersion)`
 *
 * ARCHITECTURE ROLE:
 *   Scheduled municipal monitoring worker in `functions/src/`, re-exported
 *   from `functions/src/index.ts`.
 *
 * KEY ELEMENTS:
 *   - pollMunicipalParcelEvents (onSchedule Cloud Function)
 *   - runMunicipalParcelPoll (testable core orchestrator)
 *   - diffBuildingPlanRecords / diffParcelAttributes
 *   - createPollerFirestoreAdapter
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/scheduler (onSchedule)
 *   - firebase-admin/firestore (Firestore)
 *   - ./admin (getAdminDb)
 *   - ./coctBuildingPlanClient
 *   - ./watchlistAlerts
 *
 * DATA FLOW:
 *   Input:  Active watchlists, erfs, stored baselines, CoCT ArcGIS register
 *   Output: Updated baselines, parcel_change_events, versioned match_logs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial release for scheduled municipal parcel-event polling.
 *
 * AI AGENT NOTES:
 *   - Never query `watchlists` by `tenantId`; resolve tenant scope via `/users`.
 *   - Never overwrite or clear a stored baseline when `evidenceTier === 'UPSTREAM_UNAVAILABLE'`.
 * ============================================================
 */

import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';
import {
  normaliseErfNumber,
  normaliseSuburbLabel,
  queryCoctBuildingPlans,
  type CoctPrecedentQuery,
  type CoctPrecedentRecord,
  type CoctPrecedentResult,
} from './coctBuildingPlanClient';
import {
  checkWatchlists,
  createFirestoreAdapter,
  extractHpozStatus,
  extractPropertyValuation,
  matchesPropertyFilters,
  type MatchEventContext,
  type MatchEventProvenance,
  type WatchlistDbAdapter,
  type WatchlistEventType,
  type WatchlistFirestoreDoc,
} from './watchlistAlerts';

export const DEFAULT_MAX_PARCELS_PER_RUN = 100;
export const DEFAULT_POLL_CONCURRENCY = 4;

export interface BuildingPlanBaselineEntry {
  caseId: string;
  submissionDate: string | null;
  approvalDate: string | null;
  commencementDate: string | null;
  completionDate: string | null;
  stage: string;
  typeOfWorkDescription?: string | null;
  areaOfNewWorkM2?: number | null;
  buildingWorkValueZar?: number | null;
}

export interface ParcelEventBaseline {
  baselineKey: string;
  erfNumber: string;
  suburb: string;
  normalisedSuburb: string;
  zoning?: string | null;
  hpozStatus?: string | null;
  valuationZar?: number | null;
  buildingPlans: Record<string, BuildingPlanBaselineEntry>;
  lastPolledAt: string;
  updatedAt: string;
}

export interface WatchedParcelRecord {
  id: string;
  data: Record<string, unknown>;
}

export interface PersistedParcelChangeEvent {
  id: string;
  erfNumber: string;
  suburb: string;
  normalisedSuburb: string;
  tenantId?: string;
  coordinates?: [number, number];
  eventType: WatchlistEventType;
  eventVersion: string;
  changeCategory:
    | 'new_structure'
    | 'increased_density'
    | 'settlement_expansion'
    | 'land_clearing'
    | 'infrastructure_corridor'
    | 'uncertain_artefact';
  changeSummary: string;
  previousValue?: string | number | boolean | null;
  currentValue?: string | number | boolean | null;
  areaChangeM2: number;
  baselineDate: string;
  observationDate: string;
  confidence: number;
  verificationStatus: 'unverified' | 'confirmed_by_planner' | 'false_positive' | 'flagged_for_fieldwork';
  evidenceId: string;
  sourceProvenance: MatchEventProvenance;
  createdAt: string;
}

export type PrecedentFetcher = (query: CoctPrecedentQuery) => Promise<CoctPrecedentResult>;

export interface PollerDbAdapter {
  getActiveWatchlists: () => Promise<WatchlistFirestoreDoc[]>;
  getWatchedErfs: (limit: number) => Promise<WatchedParcelRecord[]>;
  getBaseline: (baselineKey: string) => Promise<ParcelEventBaseline | null>;
  saveBaseline: (baseline: ParcelEventBaseline) => Promise<void>;
  saveChangeEvents: (events: PersistedParcelChangeEvent[]) => Promise<void>;
  watchlistAdapter: WatchlistDbAdapter;
}

export interface MunicipalPollSummary {
  activeWatchlists: number;
  parcelsEvaluated: number;
  parcelsSkippedByCap: number;
  upstreamUnavailableCount: number;
  eventsDetected: number;
  matchLogsCreated: number;
}

export function buildParcelBaselineKey(erfNumber: string, suburb: string): string {
  const normErf = normaliseErfNumber(erfNumber) ?? String(erfNumber).trim();
  const normSuburb = normaliseSuburbLabel(suburb) || 'UNKNOWN';
  return `${normErf}__${normSuburb.replace(/[^A-Z0-9]+/g, '_')}`;
}

async function mapWithBoundedConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const count = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: count }, () => runWorker()));
  return results;
}

function toBaselineEntry(record: CoctPrecedentRecord): BuildingPlanBaselineEntry {
  return {
    caseId: record.caseId,
    submissionDate: record.submissionDate,
    approvalDate: record.approvalDate,
    commencementDate: record.commencementDate,
    completionDate: record.completionDate,
    stage: record.stage,
    typeOfWorkDescription: record.typeOfWorkDescription,
    areaOfNewWorkM2: record.areaOfNewWorkM2,
    buildingWorkValueZar: record.buildingWorkValueZar,
  };
}

export function diffBuildingPlanRecords(
  baseline: ParcelEventBaseline | null,
  records: CoctPrecedentRecord[],
  provenance: MatchEventProvenance
): Array<MatchEventContext & { areaChangeM2: number; observationDate: string; baselineDate: string }> {
  const prevMap = baseline?.buildingPlans ?? {};
  const baselineDate = baseline?.lastPolledAt?.slice(0, 10) ?? provenance.retrievedAt.slice(0, 10);
  const events: Array<MatchEventContext & { areaChangeM2: number; observationDate: string; baselineDate: string }> = [];

  for (const record of records) {
    const prev = prevMap[record.caseId];
    const workDesc = record.typeOfWorkDescription || record.caseType || 'Building plan';
    const areaM2 = record.areaOfNewWorkM2 ?? 0;

    if (record.submissionDate && prev?.submissionDate !== record.submissionDate) {
      events.push({
        eventType: 'building_plan_submitted',
        eventVersion: `${record.caseId}:SUBMITTED:${record.submissionDate}`,
        changeSummary: `Building plan ${record.caseId} (${workDesc}) submitted on ${record.submissionDate}.`,
        previousValue: prev?.stage ?? null,
        currentValue: 'SUBMITTED',
        sourceProvenance: provenance,
        areaChangeM2: areaM2,
        baselineDate,
        observationDate: record.submissionDate,
      });
    }

    if (record.approvalDate && prev?.approvalDate !== record.approvalDate) {
      events.push({
        eventType: 'building_plan_approved',
        eventVersion: `${record.caseId}:APPROVED:${record.approvalDate}`,
        changeSummary: `Building plan ${record.caseId} (${workDesc}) approved on ${record.approvalDate}${areaM2 > 0 ? ` (${areaM2} m²)` : ''}.`,
        previousValue: prev?.stage ?? (record.submissionDate ? 'SUBMITTED' : null),
        currentValue: 'APPROVED',
        sourceProvenance: provenance,
        areaChangeM2: areaM2,
        baselineDate,
        observationDate: record.approvalDate,
      });
    }

    if (record.commencementDate && prev?.commencementDate !== record.commencementDate) {
      events.push({
        eventType: 'building_plan_commenced',
        eventVersion: `${record.caseId}:COMMENCED:${record.commencementDate}`,
        changeSummary: `Building work for case ${record.caseId} (${workDesc}) commenced on ${record.commencementDate}.`,
        previousValue: prev?.stage ?? 'APPROVED',
        currentValue: 'COMMENCED',
        sourceProvenance: provenance,
        areaChangeM2: areaM2,
        baselineDate,
        observationDate: record.commencementDate,
      });
    }

    if (record.completionDate && prev?.completionDate !== record.completionDate) {
      events.push({
        eventType: 'building_plan_completed',
        eventVersion: `${record.caseId}:COMPLETED:${record.completionDate}`,
        changeSummary: `Building work for case ${record.caseId} (${workDesc}) completed on ${record.completionDate}.`,
        previousValue: prev?.stage ?? 'COMMENCED',
        currentValue: 'COMPLETED',
        sourceProvenance: provenance,
        areaChangeM2: areaM2,
        baselineDate,
        observationDate: record.completionDate,
      });
    }
  }

  return events;
}

export function diffParcelAttributes(
  baseline: ParcelEventBaseline | null,
  property: Record<string, unknown>,
  nowIso: string
): Array<MatchEventContext & { areaChangeM2: number; observationDate: string; baselineDate: string }> {
  if (!baseline) {
    return [];
  }

  const provenance: MatchEventProvenance = {
    provider: 'City of Cape Town',
    dataset: 'Municipal Parcel & Valuation Baseline Monitor',
    retrievedAt: nowIso,
  };
  const baselineDate = baseline.lastPolledAt.slice(0, 10);
  const observationDate = nowIso.slice(0, 10);
  const events: Array<MatchEventContext & { areaChangeM2: number; observationDate: string; baselineDate: string }> = [];

  const prevZoning = baseline.zoning ?? null;
  const nextZoning = typeof property.zoning === 'string' && property.zoning.trim() ? property.zoning.trim() : null;
  if (prevZoning !== nextZoning && nextZoning !== null) {
    events.push({
      eventType: 'zoning_changed',
      eventVersion: `zoning:${prevZoning ?? 'none'}->${nextZoning}`,
      changeSummary: `Zoning changed from ${prevZoning ?? 'Unspecified'} to ${nextZoning}.`,
      previousValue: prevZoning,
      currentValue: nextZoning,
      sourceProvenance: provenance,
      areaChangeM2: 0,
      baselineDate,
      observationDate,
    });
  }

  const prevHpoz = baseline.hpozStatus ?? null;
  const nextHpoz = extractHpozStatus(property);
  if (prevHpoz !== nextHpoz && nextHpoz !== null) {
    events.push({
      eventType: 'hpoz_changed',
      eventVersion: `hpoz:${prevHpoz ?? 'none'}->${nextHpoz}`,
      changeSummary: `HPOZ status changed from ${prevHpoz ?? 'None'} to ${nextHpoz}.`,
      previousValue: prevHpoz,
      currentValue: nextHpoz,
      sourceProvenance: provenance,
      areaChangeM2: 0,
      baselineDate,
      observationDate,
    });
  }

  const prevValuation = baseline.valuationZar ?? null;
  const nextValuation = extractPropertyValuation(property);
  if (prevValuation !== nextValuation && nextValuation !== null) {
    events.push({
      eventType: 'valuation_changed',
      eventVersion: `valuation:${prevValuation ?? 'none'}->${nextValuation}`,
      changeSummary:
        prevValuation !== null
          ? `Municipal valuation shifted from R ${prevValuation.toLocaleString('en-ZA')} to R ${nextValuation.toLocaleString('en-ZA')}.`
          : `Municipal valuation recorded at R ${nextValuation.toLocaleString('en-ZA')}.`,
      previousValue: prevValuation,
      currentValue: nextValuation,
      sourceProvenance: provenance,
      areaChangeM2: 0,
      baselineDate,
      observationDate,
    });
  }

  return events;
}

function mapEventTypeToChangeCategory(
  eventType: WatchlistEventType
): PersistedParcelChangeEvent['changeCategory'] {
  switch (eventType) {
    case 'building_plan_submitted':
    case 'building_plan_approved':
    case 'building_plan_commenced':
    case 'building_plan_completed':
      return 'new_structure';
    case 'zoning_changed':
      return 'increased_density';
    case 'hpoz_changed':
    case 'valuation_changed':
    default:
      return 'settlement_expansion';
  }
}

function extractCoordinates(property: Record<string, unknown>): [number, number] | undefined {
  if (
    Array.isArray(property.coordinates) &&
    property.coordinates.length === 2 &&
    Number.isFinite(Number(property.coordinates[0])) &&
    Number.isFinite(Number(property.coordinates[1]))
  ) {
    const lon = Number(property.coordinates[0]);
    const lat = Number(property.coordinates[1]);
    if (!(lon === 0 && lat === 0) && lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90) {
      return [lon, lat];
    }
  }
  const lon = Number(property.longitude ?? property.lng);
  const lat = Number(property.latitude ?? property.lat);
  if (Number.isFinite(lon) && Number.isFinite(lat) && !(lon === 0 && lat === 0)) {
    return [lon, lat];
  }
  return undefined;
}

export function createPollerFirestoreAdapter(db: Firestore): PollerDbAdapter {
  return {
    getActiveWatchlists: async () => {
      // Never filter watchlists by tenantId; only filter by alertsEnabled == true.
      const snap = await db
        .collection('watchlists')
        .where('alertsEnabled', '==', true)
        .get();
      return snap.docs as WatchlistFirestoreDoc[];
    },
    getWatchedErfs: async (limit: number) => {
      const snap = await db.collection('erfs').limit(Math.max(1, limit)).get();
      return snap.docs.map((doc) => ({
        id: doc.id,
        data: (doc.data() || {}) as Record<string, unknown>,
      }));
    },
    getBaseline: async (baselineKey: string) => {
      const snap = await db.collection('parcel_event_baselines').doc(baselineKey).get();
      if (!snap.exists) return null;
      return snap.data() as ParcelEventBaseline;
    },
    saveBaseline: async (baseline: ParcelEventBaseline) => {
      await db
        .collection('parcel_event_baselines')
        .doc(baseline.baselineKey)
        .set(baseline, { merge: true });
    },
    saveChangeEvents: async (events: PersistedParcelChangeEvent[]) => {
      if (events.length === 0) return;
      const batch = db.batch();
      for (const evt of events) {
        const ref = db.collection('parcel_change_events').doc(evt.id);
        batch.set(ref, evt, { merge: true });
      }
      await batch.commit();
    },
    watchlistAdapter: createFirestoreAdapter(db),
  };
}

export interface RunMunicipalPollOptions {
  adapter?: PollerDbAdapter;
  precedentFetcher?: PrecedentFetcher;
  maxParcelsPerRun?: number;
  maxConcurrency?: number;
  now?: () => Date;
}

export async function runMunicipalParcelPoll(
  options: RunMunicipalPollOptions = {}
): Promise<MunicipalPollSummary> {
  const adapter = options.adapter ?? createPollerFirestoreAdapter(getAdminDb());
  const precedentFetcher = options.precedentFetcher ?? queryCoctBuildingPlans;
  const maxParcelsPerRun = Math.max(1, options.maxParcelsPerRun ?? DEFAULT_MAX_PARCELS_PER_RUN);
  const maxConcurrency = Math.max(1, options.maxConcurrency ?? DEFAULT_POLL_CONCURRENCY);
  const now = options.now ?? (() => new Date());

  const rawWatchlists = await adapter.getActiveWatchlists();
  const activeWatchlists = rawWatchlists.filter((doc) => doc.data()?.alertsEnabled === true);
  if (activeWatchlists.length === 0) {
    return {
      activeWatchlists: 0,
      parcelsEvaluated: 0,
      parcelsSkippedByCap: 0,
      upstreamUnavailableCount: 0,
      eventsDetected: 0,
      matchLogsCreated: 0,
    };
  }

  const erfs = await adapter.getWatchedErfs(maxParcelsPerRun * 2);

  // Select parcels that match at least one active watchlist and deduplicate by (erfNumber, normalisedSuburb).
  const candidateParcelsByKey = new Map<string, WatchedParcelRecord>();
  for (const erf of erfs) {
    const rawErfNum =
      typeof erf.data.erfNumber === 'string' || typeof erf.data.erfNumber === 'number'
        ? erf.data.erfNumber
        : erf.id;
    const erfNum = normaliseErfNumber(rawErfNum);
    const suburb = typeof erf.data.allotmentArea === 'string'
      ? erf.data.allotmentArea.trim()
      : typeof erf.data.suburb === 'string'
        ? erf.data.suburb.trim()
        : '';
    if (!erfNum || !suburb) {
      continue;
    }

    const matchesAnyActiveWatchlist = activeWatchlists.some((doc) => {
      const list = doc.data() || {};
      return matchesPropertyFilters(list.filters as Record<string, unknown> | undefined, erf.data);
    });
    if (!matchesAnyActiveWatchlist) {
      continue;
    }

    const baselineKey = buildParcelBaselineKey(erfNum, suburb);
    if (!candidateParcelsByKey.has(baselineKey)) {
      candidateParcelsByKey.set(baselineKey, erf);
    }
  }

  const allCandidates = Array.from(candidateParcelsByKey.entries());
  const boundedCandidates = allCandidates.slice(0, maxParcelsPerRun);
  const parcelsSkippedByCap = Math.max(0, allCandidates.length - boundedCandidates.length);

  let upstreamUnavailableCount = 0;
  let eventsDetected = 0;
  let matchLogsCreated = 0;

  await mapWithBoundedConcurrency(
    boundedCandidates,
    maxConcurrency,
    async ([baselineKey, parcel]) => {
      const rawParcelErf =
        typeof parcel.data.erfNumber === 'string' || typeof parcel.data.erfNumber === 'number'
          ? parcel.data.erfNumber
          : parcel.id;
      const erfNumber = normaliseErfNumber(rawParcelErf);
      const suburb = String(parcel.data.allotmentArea || parcel.data.suburb || '').trim();
      if (!erfNumber || !suburb) return;

      const baseline = await adapter.getBaseline(baselineKey);
      const result = await precedentFetcher({
        parcelSg26: typeof parcel.data.sg26 === 'string' ? parcel.data.sg26 : null,
        erfNumber,
        suburb,
      });

      // Fail closed on upstream outage: preserve baseline untouched and emit zero false alerts.
      if (result.evidenceTier === 'UPSTREAM_UNAVAILABLE') {
        upstreamUnavailableCount += 1;
        return;
      }

      const nowIso = now().toISOString();
      const provenance: MatchEventProvenance = {
        provider: result.provenance.provider,
        dataset: result.provenance.dataset,
        datasetItemId: result.provenance.datasetItemId,
        retrievedAt: result.provenance.retrievedAt || nowIso,
      };

      const planEvents = diffBuildingPlanRecords(baseline, result.records, provenance);
      const attrEvents = diffParcelAttributes(baseline, parcel.data, nowIso);
      const allEvents = [...planEvents, ...attrEvents];

      const nextPlansMap: Record<string, BuildingPlanBaselineEntry> = {};
      for (const rec of result.records) {
        nextPlansMap[rec.caseId] = toBaselineEntry(rec);
      }

      const nextBaseline: ParcelEventBaseline = {
        baselineKey,
        erfNumber,
        suburb,
        normalisedSuburb: normaliseSuburbLabel(suburb),
        zoning: typeof parcel.data.zoning === 'string' && parcel.data.zoning.trim() ? parcel.data.zoning.trim() : null,
        hpozStatus: extractHpozStatus(parcel.data),
        valuationZar: extractPropertyValuation(parcel.data),
        buildingPlans: nextPlansMap,
        lastPolledAt: nowIso,
        updatedAt: nowIso,
      };

      await adapter.saveBaseline(nextBaseline);

      if (allEvents.length === 0) {
        return;
      }

      eventsDetected += allEvents.length;

      const persistedEvents: PersistedParcelChangeEvent[] = allEvents.map((evt) => {
        const sanitizedVersion = evt.eventVersion.replace(/[^a-zA-Z0-9._-]+/g, '_');
        const id = `${baselineKey}__${evt.eventType}__${sanitizedVersion}`;
        const coords = extractCoordinates(parcel.data);
        const record: PersistedParcelChangeEvent = {
          id,
          erfNumber,
          suburb,
          normalisedSuburb: normaliseSuburbLabel(suburb),
          eventType: evt.eventType,
          eventVersion: evt.eventVersion,
          changeCategory: mapEventTypeToChangeCategory(evt.eventType),
          changeSummary: evt.changeSummary || `${evt.eventType} detected on ERF ${erfNumber}`,
          previousValue: evt.previousValue ?? null,
          currentValue: evt.currentValue ?? null,
          areaChangeM2: evt.areaChangeM2,
          baselineDate: evt.baselineDate,
          observationDate: evt.observationDate,
          confidence: 1.0,
          verificationStatus: 'unverified',
          evidenceId: `${provenance.datasetItemId ?? 'coct_register'}:${evt.eventVersion}`,
          sourceProvenance: evt.sourceProvenance ?? provenance,
          createdAt: nowIso,
        };
        if (typeof parcel.data.tenantId === 'string' && parcel.data.tenantId.trim()) {
          record.tenantId = parcel.data.tenantId.trim();
        }
        if (coords) {
          record.coordinates = coords;
        }
        return record;
      });

      await adapter.saveChangeEvents(persistedEvents);

      for (const evt of allEvents) {
        const created = await checkWatchlists(
          parcel.data,
          parcel.id,
          adapter.watchlistAdapter,
          {
            eventType: evt.eventType,
            eventVersion: evt.eventVersion,
            changeSummary: evt.changeSummary,
            previousValue: evt.previousValue,
            currentValue: evt.currentValue,
            sourceProvenance: evt.sourceProvenance,
          }
        );
        matchLogsCreated += created.length;
      }
    }
  );

  return {
    activeWatchlists: activeWatchlists.length,
    parcelsEvaluated: boundedCandidates.length,
    parcelsSkippedByCap,
    upstreamUnavailableCount,
    eventsDetected,
    matchLogsCreated,
  };
}

export const pollMunicipalParcelEvents = onSchedule(
  {
    schedule: 'every 6 hours',
    timeZone: 'Africa/Johannesburg',
    memory: '512MiB',
    timeoutSeconds: 300,
  },
  async () => {
    await runMunicipalParcelPoll();
  }
);
