/**
 * ============================================================
 * FILE: src/services/permitwise/PermitWiseScreeningOrchestrator.ts
 * PURPOSE:
 *   Unified PermitWise spatial screening orchestrator and typed
 *   ParcelEvidenceAdapter. Resolves cadastral parcel records with
 *   fail-closed provenance, invokes heritage and environmental
 *   sub-screeners with bounded timeouts when verified geometry is
 *   available, and emits an immutable AttestedSpatialEvidence payload
 *   consumed by both /api/permitwise/parcels/:sg26/blockers and
 *   /api/permitwise/parcels/:sg26/departure-eval.
 *
 * RESPONSIBILITIES:
 *   - Adapt parcel store records via ParcelEvidenceAdapter without coercing
 *     missing hazard attributes to false or spoofing SERVER_VERIFIED_SPATIAL
 *   - Tag CADASTRE_PARCELS_STORE fixtures as DEMO_FIXTURE_SPATIAL with
 *     undefined hazard fields
 *   - Invoke HeritageService and EnvironmentalHazardService sub-screeners
 *     only when verified parcel geometry/coordinates are available
 *   - Enforce bounded timeouts on sub-screener calls, degrading timed-out
 *     or UNKNOWN_COVERAGE layers to unverified (undefined)
 *   - Return an immutable (Object.freeze) AttestedSpatialEvidence payload
 *     with per-layer attestation status and provenance
 *   - Never upgrade DEMO_FIXTURE_SPATIAL or USER_SUPPLIED_UNVERIFIED inputs
 *     to SERVER_VERIFIED_SPATIAL
 *
 * ARCHITECTURE ROLE:
 *   Shared orchestration facade in src/services/permitwise/ consumed by
 *   server.ts, handleStatutoryBlockerRequest, and handleDepartureEvaluationRequest.
 *
 * KEY ELEMENTS:
 *   - LayerAttestationStatus, LayerAttestation, AttestedSpatialEvidence
 *   - AdaptedParcelRecord, ParcelEvidenceAdapter, StoreParcelEvidenceAdapter
 *   - createStoreParcelEvidenceAdapter()
 *   - PermitWiseScreeningOrchestrator
 *   - isAttestedSpatialEvidence()
 *
 * DEPENDENCIES:
 *   - ../../source_connectors/cctOpenDataClient (CADASTRE_PARCELS_STORE, CADASTRE_PARCELS_STORE_PROVENANCE)
 *   - ../planning/HeritageService (HeritageService, HeritageStatusResult, HeritageCheckOptions)
 *   - ../spatial/EnvironmentalHazardService (EnvironmentalHazardService)
 *   - ../../types/environmentalHazard (EnvironmentalHazardResult)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./permitwiseRouteHelpers (findParcelInStore, PermitwiseParcelMatchMode, PermitwiseParcelRecord)
 *   - ./StatutoryHardBlockerService (type-only imports)
 *
 * DATA FLOW:
 *   Input:  Validated SG26 key, optional userSpatialContext and matchMode
 *   Output: Immutable AttestedSpatialEvidence with per-layer attestation
 *           and SpatialBlockerContext ready for pure domain evaluators
 *
 * CHANGE NOTES:
 *   - Created to unify spatial context assembly across PermitWise screening
 *     routes and eliminate fixture provenance spoofing and hazard coercion.
 *   - Kept NHRA Section 34 structure age strictly request-local across ledger
 *     cache hits and decoupled WCLA Section 34(e) liquor screening from
 *     persisted core sub-screeners.
 *
 * AI AGENT NOTES:
 *   - Keep pure domain evaluators (StatutoryHardBlockerService.evaluate and
 *     DepartureDeltaService.evaluateDepartures) free of network I/O; live
 *     sub-screener orchestration belongs exclusively here.
 *   - Coordinate interchange is strictly EPSG:4326 [longitude, latitude]
 *     with Null Island [0, 0] rejection.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import {
  CADASTRE_PARCELS_STORE,
  CADASTRE_PARCELS_STORE_PROVENANCE,
} from '../../source_connectors/cctOpenDataClient';
import {
  HeritageService,
  type HeritageCheckOptions,
  type HeritageStatusResult,
} from '../planning/HeritageService';
import { EnvironmentalHazardService } from '../spatial/EnvironmentalHazardService';
import type { EnvironmentalHazardResult } from '../../types/environmentalHazard';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import {
  findParcelInStore,
  type PermitwiseParcelMatchMode,
  type PermitwiseParcelRecord,
} from './permitwiseRouteHelpers';
import type {
  BlockerEvidenceStatus,
  ProposalContext,
  SpatialBlockerContext,
  SubScreenerAdapters,
} from './StatutoryHardBlockerService';
import {
  DEFAULT_SPATIAL_EVIDENCE_TTL_MS,
  type PersistedEnvironmentalVerdict,
  type PersistedHeritageVerdict,
  type SpatialEvidenceLedgerRecord,
  type SpatialEvidenceSourceDatasets,
} from './SpatialEvidenceLedger';
import {
  GeotechnicalScreeningService,
  type GeotechnicalScreeningInput,
  type GeotechnicalScreeningResult,
} from './GeotechnicalScreeningService';

export type LayerAttestationStatus =
  | 'ATTESTED'
  | 'UNVERIFIED'
  | 'TIMED_OUT'
  | 'UNKNOWN_COVERAGE'
  | 'ERROR';

export type LayerAttestationKey =
  | 'heritage'
  | 'coastal'
  | 'flood'
  | 'geotechnical'
  | 'schools'
  | 'health'
  | 'suburbWards'
  | 'overpassSensitiveSites';

export interface LayerAttestation {
  readonly layer: LayerAttestationKey;
  readonly attested: boolean;
  readonly status: LayerAttestationStatus;
  readonly provenance: BlockerEvidenceStatus;
  readonly source?: string;
  readonly reason?: string;
}

export interface LiquorLayerAttestations {
  readonly schools: LayerAttestation;
  readonly health: LayerAttestation;
  readonly suburbWards: LayerAttestation;
  readonly overpassSensitiveSites: LayerAttestation;
}

export interface AttestedSpatialEvidence {
  readonly sg26: string;
  readonly zoningCode?: string;
  readonly areaSqm?: number;
  readonly evidenceProvenance: BlockerEvidenceStatus;
  readonly layers: {
    readonly heritage: LayerAttestation;
    readonly coastal: LayerAttestation;
    readonly flood: LayerAttestation;
    readonly geotechnical?: LayerAttestation;
    readonly schools?: LayerAttestation;
    readonly health?: LayerAttestation;
    readonly suburbWards?: LayerAttestation;
    readonly overpassSensitiveSites?: LayerAttestation;
  };
  readonly spatialContext: Readonly<SpatialBlockerContext>;
  readonly assembledAt: string;
}

export interface PersistedParcelSnapshot {
  readonly heritageVerdict?: PersistedHeritageVerdict;
  readonly environmentalVerdict?: PersistedEnvironmentalVerdict;
  readonly sourceDatasets: SpatialEvidenceSourceDatasets;
  readonly verifiedAt: string;
  readonly expiresAt: string;
}

export interface AdaptedParcelRecord {
  readonly sg26: string;
  readonly zoningCode?: string;
  readonly areaSqm?: number;
  readonly coordinates?: readonly [number, number];
  readonly geometry?: Feature<Polygon | MultiPolygon>;
  readonly provenance: BlockerEvidenceStatus;
  readonly spatialFlags: Readonly<Omit<SpatialBlockerContext, 'evidenceProvenance' | 'subScreeners'>>;
  readonly persistedSnapshot?: PersistedParcelSnapshot;
  readonly sourceDatasets?: SpatialEvidenceSourceDatasets;
}

export interface ParcelResolveOptions {
  matchMode?: PermitwiseParcelMatchMode;
  forceRefresh?: boolean;
}

export interface ParcelEvidenceAdapter {
  resolveParcel(
    sg26: string,
    options?: ParcelResolveOptions
  ): Promise<AdaptedParcelRecord | null> | AdaptedParcelRecord | null;
  persistSnapshot?(record: SpatialEvidenceLedgerRecord): Promise<void> | void;
  getTtlMs?(): number;
}

export interface StoreParcelEvidenceAdapterOptions {
  /** Default lookup strategy when resolveParcel() does not override matchMode. */
  defaultMatchMode?: PermitwiseParcelMatchMode;
  /** Explicit provenance tag for the store (e.g. CADASTRE_PARCELS_STORE_PROVENANCE). */
  storeProvenance?: string;
  /** Mark all records from this store as synthetic demo fixtures. */
  isDemoFixtureStore?: boolean;
}

export interface ScreenParcelOptions {
  /** Optional caller-supplied spatial context (treated as untrusted; never upgrades provenance). */
  userSpatialContext?: Record<string, unknown>;
  /** Optional proposal context (used for NHRA section 34 / screening hints). */
  proposal?: ProposalContext;
  /** Optional store match mode hint for adapters backed by parcel arrays. */
  matchMode?: PermitwiseParcelMatchMode;
  /** Optional NHRA section 34 heritage check options. */
  heritageOptions?: HeritageCheckOptions;
  /** Optional geotechnical & basement excavation inputs for geotechnical sub-screening. */
  geotechnicalOptions?: Omit<GeotechnicalScreeningInput, 'coordinates'>;
  /** When true, invokes the liquor sensitive-site sub-screener if configured. */
  includeLiquorSensitiveLayers?: boolean;
  /** Bypass any cached ledger snapshot and trigger live hydration/re-screening. */
  forceRefresh?: boolean;
}

export type GeotechnicalSubScreenerFn = (
  input: GeotechnicalScreeningInput
) => Promise<GeotechnicalScreeningResult> | GeotechnicalScreeningResult;

export type LiquorSensitiveSubScreenerFn = (
  coords: [number, number]
) => Promise<{ layers: LiquorLayerAttestations }> | { layers: LiquorLayerAttestations };

export type HeritageSubScreenerVerdict = NonNullable<
  NonNullable<SubScreenerAdapters['heritageScreener']>['verdict']
>;

export type HeritageSubScreenerResult = Omit<HeritageStatusResult, 'verdict'> & {
  verdict: HeritageSubScreenerVerdict;
};

export type HeritageSubScreenerFn = (
  coords: [number, number],
  options?: HeritageCheckOptions
) => Promise<HeritageSubScreenerResult> | HeritageSubScreenerResult;

export type EnvironmentalSubScreenerFn = (input: {
  coordinates?: [number, number];
  geometry?: Feature<Polygon | MultiPolygon>;
}) => Promise<EnvironmentalHazardResult> | EnvironmentalHazardResult;

export interface ScreeningOrchestratorDeps {
  adapter: ParcelEvidenceAdapter;
  screenHeritage?: HeritageSubScreenerFn;
  screenEnvironmental?: EnvironmentalSubScreenerFn;
  screenGeotechnical?: GeotechnicalSubScreenerFn;
  screenLiquorSensitiveSites?: LiquorSensitiveSubScreenerFn;
  subScreenerTimeoutMs?: number;
  now?: () => Date;
}

export const DEFAULT_SUBSCREENER_TIMEOUT_MS = 3_000;

const HERITAGE_ATTESTED_VERDICTS = new Set<string>([
  'TRIGGERED',
  'BUFFER_PROXIMITY',
  'OUTSIDE_MAPPED_HPOZ',
  'INSIDE_MAPPED_HPOZ',
  'WITHIN_50M_BUFFER',
  'OUTSIDE_MAPPED_EXTENT',
]);

const ENVIRONMENTAL_ATTESTED_VERDICTS = new Set<string>([
  'HAZARD_INTERSECTS',
  'BUFFER_PROXIMITY',
  'NO_MAPPED_INTERSECTION',
]);

function pickOptionalBoolean(...candidates: unknown[]): boolean | undefined {
  for (const val of candidates) {
    if (typeof val === 'boolean') return val;
  }
  return undefined;
}

function pickOptionalString(...candidates: unknown[]): string | undefined {
  for (const val of candidates) {
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed.length > 0) return trimmed;
    }
  }
  return undefined;
}

function pickOptionalFiniteNumber(...candidates: unknown[]): number | undefined {
  for (const val of candidates) {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim().length > 0) {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return undefined;
}

function isValidPolygonGeometry(geom: unknown): geom is Polygon | MultiPolygon {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: unknown; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const outerRing = g.coordinates[0];
    return Array.isArray(outerRing) && outerRing.length >= 4;
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const firstPoly = g.coordinates[0];
    return Array.isArray(firstPoly) && firstPoly.length > 0 && Array.isArray(firstPoly[0]) && firstPoly[0].length >= 4;
  }
  return false;
}

function extractGeometryFromRecord(record: Record<string, unknown>): Feature<Polygon | MultiPolygon> | undefined {
  if (isValidPolygonGeometry(record.geometry)) {
    return {
      type: 'Feature',
      properties: {},
      geometry: record.geometry,
    };
  }
  if (Array.isArray(record.coordinates) && record.coordinates.length > 0) {
    const firstRing = record.coordinates[0];
    if (Array.isArray(firstRing) && firstRing.length >= 4 && Array.isArray(firstRing[0])) {
      return {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: record.coordinates as Position[][],
        },
      };
    }
  }
  return undefined;
}

function extractCoordinatesFromRecord(
  record: Record<string, unknown>,
  props: Record<string, unknown>
): [number, number] | undefined {
  const candidates: unknown[] = [
    record.center,
    props.center,
    record.lngLat,
    props.lngLat,
    record.centroidLng !== undefined && record.centroidLat !== undefined
      ? [record.centroidLng, record.centroidLat]
      : undefined,
    props.centroidLng !== undefined && props.centroidLat !== undefined
      ? [props.centroidLng, props.centroidLat]
      : undefined,
  ];

  for (const candidate of candidates) {
    const valid = extractValidLngLat(
      candidate as [number, number] | { lat: number; lng: number } | null | undefined,
      NULL_ISLAND_EPSILON_1E4
    );
    if (valid) return valid;
  }

  // Fallback: compute simple vertex average from polygon outer ring if valid
  const geomFeature = extractGeometryFromRecord(record);
  if (geomFeature) {
    const ring: Position[] | undefined =
      geomFeature.geometry.type === 'Polygon'
        ? geomFeature.geometry.coordinates[0]
        : geomFeature.geometry.coordinates[0]?.[0];
    if (ring && ring.length >= 4) {
      let sumLng = 0;
      let sumLat = 0;
      let count = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        const pt = extractValidLngLat([ring[i][0], ring[i][1]], NULL_ISLAND_EPSILON_1E4);
        if (pt) {
          sumLng += pt[0];
          sumLat += pt[1];
          count++;
        }
      }
      if (count > 0) {
        const centroid = extractValidLngLat([sumLng / count, sumLat / count], NULL_ISLAND_EPSILON_1E4);
        if (centroid) return centroid;
      }
    }
  }

  return undefined;
}

/**
 * Type guard identifying an AttestedSpatialEvidence payload produced by
 * PermitWiseScreeningOrchestrator.
 */
export function isAttestedSpatialEvidence(value: unknown): value is AttestedSpatialEvidence {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.sg26 === 'string' &&
    typeof v.evidenceProvenance === 'string' &&
    typeof v.assembledAt === 'string' &&
    typeof v.layers === 'object' &&
    v.layers !== null &&
    typeof v.spatialContext === 'object' &&
    v.spatialContext !== null
  );
}

/**
 * Typed ParcelEvidenceAdapter backed by an in-memory parcel array.
 *
 * Fail-closed provenance rules:
 * - Any record from CADASTRE_PARCELS_STORE (or flagged DEMO_FIXTURE_CADASTRE /
 *   isAuthoritative === false) is tagged DEMO_FIXTURE_SPATIAL, with missing
 *   hazard attributes strictly preserved as undefined (never coerced to false).
 * - Only records explicitly attested with isAuthoritative === true receive
 *   SERVER_VERIFIED_SPATIAL provenance.
 * - All other records default to USER_SUPPLIED_UNVERIFIED.
 */
export type StoreParcelRecordInput = PermitwiseParcelRecord | object;

export class StoreParcelEvidenceAdapter implements ParcelEvidenceAdapter {
  private readonly parcelsStore: readonly PermitwiseParcelRecord[] | undefined;
  private readonly defaultMatchMode: PermitwiseParcelMatchMode;
  private readonly isDemoFixtureStore: boolean;

  constructor(
    parcelsStore?: readonly StoreParcelRecordInput[] | null,
    options?: StoreParcelEvidenceAdapterOptions
  ) {
    this.parcelsStore = parcelsStore
      ? (parcelsStore as readonly PermitwiseParcelRecord[])
      : undefined;
    this.defaultMatchMode = options?.defaultMatchMode ?? 'exactSpatial';
    this.isDemoFixtureStore = Boolean(
      options?.isDemoFixtureStore ||
        options?.storeProvenance === CADASTRE_PARCELS_STORE_PROVENANCE ||
        (parcelsStore !== undefined &&
          parcelsStore !== null &&
          (parcelsStore as unknown) === (CADASTRE_PARCELS_STORE as unknown))
    );
  }

  public resolveParcel(
    sg26: string,
    options?: ParcelResolveOptions
  ): AdaptedParcelRecord | null {
    const mode = options?.matchMode ?? this.defaultMatchMode;
    const found = findParcelInStore(this.parcelsStore, sg26, mode);
    if (!found) return null;

    const record = found as Record<string, unknown>;
    const props =
      record.properties && typeof record.properties === 'object'
        ? (record.properties as Record<string, unknown>)
        : record;

    const isDemoRecord =
      this.isDemoFixtureStore ||
      props.isAuthoritative === false ||
      record.isAuthoritative === false ||
      props.sourceProvenance === CADASTRE_PARCELS_STORE_PROVENANCE ||
      record.sourceProvenance === CADASTRE_PARCELS_STORE_PROVENANCE ||
      props.isDemoFixture === true ||
      record.isDemoFixture === true;

    const isAuthoritativeRecord =
      !isDemoRecord && (props.isAuthoritative === true || record.isAuthoritative === true);

    const provenance: BlockerEvidenceStatus = isDemoRecord
      ? 'DEMO_FIXTURE_SPATIAL'
      : isAuthoritativeRecord
        ? 'SERVER_VERIFIED_SPATIAL'
        : 'USER_SUPPLIED_UNVERIFIED';

    const zoningCode = pickOptionalString(
      props.zoningCode,
      props.zoning,
      props.zoningCategory,
      record.zoningCode,
      record.zoning,
      record.zoningCategory
    );

    const areaSqm = pickOptionalFiniteNumber(
      props.areaSqm,
      props.extentM2,
      record.areaSqm,
      record.extentM2
    );

    const geometry = extractGeometryFromRecord(record);
    const coordinates = extractCoordinatesFromRecord(record, props);

    const infrastructureTier = pickOptionalString(
      props.infrastructureTier,
      record.infrastructureTier
    );

    const moratoriumExplicit = pickOptionalBoolean(
      props.hasCriticalInfrastructureMoratorium,
      record.hasCriticalInfrastructureMoratorium
    );
    const hasCriticalInfrastructureMoratorium =
      moratoriumExplicit !== undefined
        ? moratoriumExplicit
        : infrastructureTier === 'CRITICAL_MORATORIUM'
          ? true
          : undefined;

    // Never coerce undefined hazard attributes to false.
    const spatialFlags: Omit<SpatialBlockerContext, 'evidenceProvenance' | 'subScreeners'> = {
      isHeritageGrade1Or2: pickOptionalBoolean(
        props.isHeritageGrade1Or2,
        record.isHeritageGrade1Or2
      ),
      isHeritageProtected: pickOptionalBoolean(
        props.isHeritageProtected,
        props.isHeritage,
        record.isHeritageProtected,
        record.isHeritage
      ),
      heritageGrade: pickOptionalString(props.heritageGrade, record.heritageGrade),
      isStructureAge60Plus: pickOptionalBoolean(
        props.isStructureAge60Plus,
        record.isStructureAge60Plus
      ),
      structureAgeYears: pickOptionalFiniteNumber(
        props.structureAgeYears,
        record.structureAgeYears
      ),
      isCoastalHazardZone: pickOptionalBoolean(
        props.isCoastalHazardZone,
        props.isCoastalSetback,
        record.isCoastalHazardZone,
        record.isCoastalSetback
      ),
      isCoastalSetbackZone: pickOptionalBoolean(
        props.isCoastalSetbackZone,
        record.isCoastalSetbackZone
      ),
      isFloodLineHazard: pickOptionalBoolean(
        props.isFloodLineHazard,
        props.isFloodline100Yr,
        props.is100YrFloodline,
        record.isFloodLineHazard,
        record.isFloodline100Yr,
        record.is100YrFloodline
      ),
      hasRoadReservation: pickOptionalBoolean(
        props.hasRoadReservation,
        props.isRoadWideningReserve,
        record.hasRoadReservation,
        record.isRoadWideningReserve
      ),
      hasCriticalInfrastructureMoratorium,
      infrastructureTier,
      slopePercentage: pickOptionalFiniteNumber(
        props.slopePercentage,
        record.slopePercentage
      ),
      retainingStructureHeightM: pickOptionalFiniteNumber(
        props.retainingStructureHeightM,
        record.retainingStructureHeightM
      ),
      plannedExcavationDepthM: pickOptionalFiniteNumber(
        props.plannedExcavationDepthM,
        record.plannedExcavationDepthM
      ),
      basementLevels: pickOptionalFiniteNumber(
        props.basementLevels,
        record.basementLevels
      ),
      nhbrcSiteClass: pickOptionalString(props.nhbrcSiteClass, record.nhbrcSiteClass),
      requiresDewatering: pickOptionalBoolean(
        props.requiresDewatering,
        record.requiresDewatering
      ),
      isProtectedNatureReserve: pickOptionalBoolean(
        props.isProtectedNatureReserve,
        record.isProtectedNatureReserve
      ),
    };

    return Object.freeze({
      sg26,
      zoningCode,
      areaSqm,
      coordinates: coordinates ? (Object.freeze([coordinates[0], coordinates[1]]) as readonly [number, number]) : undefined,
      geometry,
      provenance,
      spatialFlags: Object.freeze(spatialFlags),
    });
  }
}

export function createStoreParcelEvidenceAdapter(
  parcelsStore?: readonly StoreParcelRecordInput[] | null,
  options?: StoreParcelEvidenceAdapterOptions
): StoreParcelEvidenceAdapter {
  return new StoreParcelEvidenceAdapter(parcelsStore, options);
}

type TimedResult<T> =
  | { status: 'ok'; value: T }
  | { status: 'timed_out' }
  | { status: 'error'; reason: string };

async function runWithBoundedTimeout<T>(
  fn: () => Promise<T> | T,
  timeoutMs: number
): Promise<TimedResult<T>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const work = Promise.resolve().then(fn);
    const timeout = new Promise<'__TIMEOUT__'>((resolve) => {
      timer = setTimeout(() => resolve('__TIMEOUT__'), timeoutMs);
    });

    const raced = await Promise.race([work, timeout]);
    if (raced === '__TIMEOUT__') {
      // Suppress unhandled rejection if work rejects after timeout
      work.catch(() => {});
      return { status: 'timed_out' };
    }
    return { status: 'ok', value: raced };
  } catch (err: unknown) {
    const reason = err instanceof Error ? err.message : 'Sub-screener execution error';
    return { status: 'error', reason };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function extractUserSpatialContext(
  raw?: Record<string, unknown>
): Omit<SpatialBlockerContext, 'evidenceProvenance' | 'subScreeners'> {
  if (!raw || typeof raw !== 'object') return {};

  const infrastructureTier = pickOptionalString(raw.infrastructureTier);
  const moratoriumExplicit = pickOptionalBoolean(raw.hasCriticalInfrastructureMoratorium);

  // Deliberately ignore raw.evidenceProvenance and raw.subScreeners so untrusted
  // callers cannot spoof provenance or self-attest sub-screener verdicts.
  return {
    isHeritageGrade1Or2: pickOptionalBoolean(raw.isHeritageGrade1Or2),
    isHeritageProtected: pickOptionalBoolean(raw.isHeritageProtected, raw.isHeritage),
    heritageGrade: pickOptionalString(raw.heritageGrade),
    isStructureAge60Plus: pickOptionalBoolean(raw.isStructureAge60Plus),
    structureAgeYears: pickOptionalFiniteNumber(raw.structureAgeYears),
    isCoastalHazardZone: pickOptionalBoolean(raw.isCoastalHazardZone, raw.isCoastalSetback),
    isCoastalSetbackZone: pickOptionalBoolean(raw.isCoastalSetbackZone),
    isFloodLineHazard: pickOptionalBoolean(
      raw.isFloodLineHazard,
      raw.isFloodline100Yr,
      raw.is100YrFloodline
    ),
    hasRoadReservation: pickOptionalBoolean(raw.hasRoadReservation, raw.isRoadWideningReserve),
    hasCriticalInfrastructureMoratorium:
      moratoriumExplicit !== undefined
        ? moratoriumExplicit
        : infrastructureTier === 'CRITICAL_MORATORIUM'
          ? true
          : undefined,
    infrastructureTier,
    slopePercentage: pickOptionalFiniteNumber(raw.slopePercentage),
    retainingStructureHeightM: pickOptionalFiniteNumber(raw.retainingStructureHeightM),
    plannedExcavationDepthM: pickOptionalFiniteNumber(raw.plannedExcavationDepthM),
    basementLevels: pickOptionalFiniteNumber(raw.basementLevels),
    nhbrcSiteClass: pickOptionalString(raw.nhbrcSiteClass),
    requiresDewatering: pickOptionalBoolean(raw.requiresDewatering),
    isProtectedNatureReserve: pickOptionalBoolean(raw.isProtectedNatureReserve),
  };
}

function mapEnvironmentalHazardTypes(
  result: EnvironmentalHazardResult
): Array<'50YR_FLOOD' | '100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'> {
  const hazardTypes: Array<'50YR_FLOOD' | '100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'> = [];
  for (const h of result.allHazards ?? []) {
    if (h.hazardType === 'flood_1_50' && !hazardTypes.includes('50YR_FLOOD')) {
      hazardTypes.push('50YR_FLOOD');
    } else if (h.hazardType === 'flood_1_100' && !hazardTypes.includes('100YR_FLOOD')) {
      hazardTypes.push('100YR_FLOOD');
    } else if (h.hazardType === 'coastal_setback_25yr' && !hazardTypes.includes('COASTAL_HIGH_HAZARD')) {
      hazardTypes.push('COASTAL_HIGH_HAZARD');
    } else if (
      (h.hazardType === 'coastal_setback_100yr' || h.hazardType === 'hwm_buffer_100m') &&
      !hazardTypes.includes('COASTAL_CPZ')
    ) {
      hazardTypes.push('COASTAL_CPZ');
    }
  }
  return hazardTypes;
}

function deepFreezeSubScreeners(
  subScreeners?: SubScreenerAdapters
): Readonly<SubScreenerAdapters> | undefined {
  if (!subScreeners) return undefined;
  const copy: SubScreenerAdapters = {};
  if (subScreeners.heritageScreener) {
    copy.heritageScreener = Object.freeze({
      ...subScreeners.heritageScreener,
      section34: subScreeners.heritageScreener.section34
        ? Object.freeze({ ...subScreeners.heritageScreener.section34 })
        : undefined,
    });
  }
  if (subScreeners.environmentalScreener) {
    copy.environmentalScreener = Object.freeze({
      ...subScreeners.environmentalScreener,
      hazardTypes: subScreeners.environmentalScreener.hazardTypes
        ? Object.freeze([...subScreeners.environmentalScreener.hazardTypes]) as Array<
            '50YR_FLOOD' | '100YR_FLOOD' | 'COASTAL_HIGH_HAZARD' | 'COASTAL_CPZ'
          >
        : undefined,
    });
  }
  if (subScreeners.consentPrerequisiteEngine) {
    copy.consentPrerequisiteEngine = Object.freeze({ ...subScreeners.consentPrerequisiteEngine });
  }
  if (subScreeners.geotechnicalScreener) {
    copy.geotechnicalScreener = Object.freeze({ ...subScreeners.geotechnicalScreener });
  }
  return Object.freeze(copy);
}

/**
 * Unified PermitWise spatial screening orchestrator.
 *
 * Resolves parcel records via ParcelEvidenceAdapter, runs live heritage and
 * environmental sub-screeners with bounded timeouts when verified parcel
 * geometry is available, and returns an immutable AttestedSpatialEvidence
 * payload.
 */
export class PermitWiseScreeningOrchestrator {
  private readonly adapter: ParcelEvidenceAdapter;
  private readonly screenHeritage: HeritageSubScreenerFn;
  private readonly screenEnvironmental: EnvironmentalSubScreenerFn;
  private readonly screenGeotechnical: GeotechnicalSubScreenerFn;
  private readonly screenLiquorSensitiveSites?: LiquorSensitiveSubScreenerFn;
  private readonly subScreenerTimeoutMs: number;
  private readonly now: () => Date;

  constructor(deps: ScreeningOrchestratorDeps) {
    this.adapter = deps.adapter;
    this.subScreenerTimeoutMs =
      deps.subScreenerTimeoutMs !== undefined && deps.subScreenerTimeoutMs > 0
        ? deps.subScreenerTimeoutMs
        : DEFAULT_SUBSCREENER_TIMEOUT_MS;
    this.now = deps.now ?? (() => new Date());
    this.screenLiquorSensitiveSites = deps.screenLiquorSensitiveSites;

    this.screenHeritage =
      deps.screenHeritage ??
      ((coords, options) =>
        HeritageService.checkHeritageStatusLive(coords, options, {
          timeoutMs: this.subScreenerTimeoutMs,
        }));

    this.screenEnvironmental =
      deps.screenEnvironmental ??
      ((input) => {
        const envService = new EnvironmentalHazardService();
        if (input.geometry) {
          return envService.evaluateParcelGeometryAsync(input.geometry);
        }
        return envService.evaluateCoordinateAsync(input.coordinates ?? null);
      });

    this.screenGeotechnical =
      deps.screenGeotechnical ??
      ((input) => GeotechnicalScreeningService.screenParcel(input));
  }

  /**
   * Convenience factory backed by a parcel store array.
   */
  public static fromParcelStore(
    parcelsStore?: readonly StoreParcelRecordInput[] | null,
    options?: StoreParcelEvidenceAdapterOptions & Omit<ScreeningOrchestratorDeps, 'adapter'>
  ): PermitWiseScreeningOrchestrator {
    const adapter = createStoreParcelEvidenceAdapter(parcelsStore, options);
    return new PermitWiseScreeningOrchestrator({
      adapter,
      screenHeritage: options?.screenHeritage,
      screenEnvironmental: options?.screenEnvironmental,
      screenGeotechnical: options?.screenGeotechnical,
      screenLiquorSensitiveSites: options?.screenLiquorSensitiveSites,
      subScreenerTimeoutMs: options?.subScreenerTimeoutMs,
      now: options?.now,
    });
  }

  /**
   * Assembles immutable AttestedSpatialEvidence for a validated SG26 parcel.
   */
  public async screenParcel(
    sg26: string,
    options?: ScreenParcelOptions
  ): Promise<AttestedSpatialEvidence> {
    const nowDate = this.now();
    const assembledAt = nowDate.toISOString();
    const userCtx = extractUserSpatialContext(options?.userSpatialContext);
    const parcel = await this.adapter.resolveParcel(sg26, {
      matchMode: options?.matchMode,
      forceRefresh: options?.forceRefresh,
    });

    // Fail-closed provenance: never upgrade DEMO_FIXTURE_SPATIAL or USER_SUPPLIED_UNVERIFIED
    // to SERVER_VERIFIED_SPATIAL during orchestration.
    const evidenceProvenance: BlockerEvidenceStatus = parcel
      ? parcel.provenance
      : 'USER_SUPPLIED_UNVERIFIED';
    const isServerVerified = evidenceProvenance === 'SERVER_VERIFIED_SPATIAL';

    const parcelFlags = parcel?.spatialFlags ?? {};

    // Under SERVER_VERIFIED_SPATIAL, only server-verified parcel flags (or live
    // sub-screener results below) may attest core hazard booleans so untrusted
    // callers cannot self-attest clean layers. Under non-verified provenance,
    // caller-supplied flags are retained strictly for provisional scenario caps.
    let isHeritageGrade1Or2 = isServerVerified
      ? parcelFlags.isHeritageGrade1Or2
      : (parcelFlags.isHeritageGrade1Or2 ?? userCtx.isHeritageGrade1Or2);
    let isHeritageProtected = isServerVerified
      ? parcelFlags.isHeritageProtected
      : (parcelFlags.isHeritageProtected ?? userCtx.isHeritageProtected);
    let heritageGrade = isServerVerified
      ? parcelFlags.heritageGrade
      : (parcelFlags.heritageGrade ?? userCtx.heritageGrade);
    let isStructureAge60Plus = parcelFlags.isStructureAge60Plus ?? userCtx.isStructureAge60Plus;
    let structureAgeYears = parcelFlags.structureAgeYears ?? userCtx.structureAgeYears;
    let isCoastalHazardZone = isServerVerified
      ? parcelFlags.isCoastalHazardZone
      : (parcelFlags.isCoastalHazardZone ?? userCtx.isCoastalHazardZone);
    let isCoastalSetbackZone = isServerVerified
      ? parcelFlags.isCoastalSetbackZone
      : (parcelFlags.isCoastalSetbackZone ?? userCtx.isCoastalSetbackZone);
    let isFloodLineHazard = isServerVerified
      ? parcelFlags.isFloodLineHazard
      : (parcelFlags.isFloodLineHazard ?? userCtx.isFloodLineHazard);
    const hasRoadReservation = parcelFlags.hasRoadReservation ?? userCtx.hasRoadReservation;
    const hasCriticalInfrastructureMoratorium =
      parcelFlags.hasCriticalInfrastructureMoratorium ??
      userCtx.hasCriticalInfrastructureMoratorium;
    const infrastructureTier = parcelFlags.infrastructureTier ?? userCtx.infrastructureTier;
    const slopePercentage =
      parcelFlags.slopePercentage ??
      userCtx.slopePercentage ??
      options?.geotechnicalOptions?.slopePercentage ??
      undefined;
    const retainingStructureHeightM =
      parcelFlags.retainingStructureHeightM ??
      userCtx.retainingStructureHeightM ??
      options?.geotechnicalOptions?.retainingHeightM ??
      undefined;
    const plannedExcavationDepthM =
      parcelFlags.plannedExcavationDepthM ??
      userCtx.plannedExcavationDepthM ??
      options?.geotechnicalOptions?.excavationDepthM ??
      undefined;
    const basementLevels =
      parcelFlags.basementLevels ??
      userCtx.basementLevels ??
      options?.geotechnicalOptions?.basementLevels ??
      undefined;
    let nhbrcSiteClass = isServerVerified
      ? parcelFlags.nhbrcSiteClass
      : (parcelFlags.nhbrcSiteClass ?? userCtx.nhbrcSiteClass);
    let requiresDewatering = isServerVerified
      ? parcelFlags.requiresDewatering
      : (parcelFlags.requiresDewatering ?? userCtx.requiresDewatering);
    const isProtectedNatureReserve =
      parcelFlags.isProtectedNatureReserve ?? userCtx.isProtectedNatureReserve;

    // Never seed subScreeners from caller-supplied payloads.
    const mergedSubScreeners: SubScreenerAdapters = {};

    const heritageServerAttested =
      isServerVerified &&
      (parcelFlags.isHeritageProtected !== undefined ||
        parcelFlags.isHeritageGrade1Or2 !== undefined);
    const coastalServerAttested =
      isServerVerified && parcelFlags.isCoastalHazardZone !== undefined;
    const floodServerAttested =
      isServerVerified && parcelFlags.isFloodLineHazard !== undefined;

    let heritageLayer: LayerAttestation = {
      layer: 'heritage',
      attested: heritageServerAttested,
      status: heritageServerAttested ? 'ATTESTED' : 'UNVERIFIED',
      provenance: evidenceProvenance,
    };

    let coastalLayer: LayerAttestation = {
      layer: 'coastal',
      attested: coastalServerAttested,
      status: coastalServerAttested ? 'ATTESTED' : 'UNVERIFIED',
      provenance: evidenceProvenance,
    };

    let floodLayer: LayerAttestation = {
      layer: 'flood',
      attested: floodServerAttested,
      status: floodServerAttested ? 'ATTESTED' : 'UNVERIFIED',
      provenance: evidenceProvenance,
    };

    // Reuse fresh persisted ledger sub-screener verdicts when available without
    // repeating upstream ArcGIS / sub-screener queries.
    const snapshot = isServerVerified ? parcel?.persistedSnapshot : undefined;
    const snapshotHeritage = snapshot?.heritageVerdict;
    const snapshotEnv = snapshot?.environmentalVerdict;
    const hasFreshPersistedSubScreeners = Boolean(
      snapshot &&
        snapshotHeritage?.verdict &&
        HERITAGE_ATTESTED_VERDICTS.has(snapshotHeritage.verdict) &&
        snapshotEnv?.verdict &&
        ENVIRONMENTAL_ATTESTED_VERDICTS.has(snapshotEnv.verdict)
    );

    if (hasFreshPersistedSubScreeners && snapshotHeritage && snapshotEnv) {
      const hVerdict = snapshotHeritage.verdict!;
      const isInside = hVerdict === 'INSIDE_MAPPED_HPOZ' || hVerdict === 'TRIGGERED';
      const grade = snapshotHeritage.grade ?? heritageGrade;
      const isDeclaredGrade =
        grade === 'Grade 1' || grade === 'Grade 2' || grade === '1' || grade === '2';

      isHeritageProtected = isInside;
      isHeritageGrade1Or2 = isInside && isDeclaredGrade;
      heritageGrade = grade ?? undefined;

      // Evaluate NHRA Section 34 strictly from the active caller's request-local
      // inputs; never replay another tenant's structure age from the shared ledger.
      const localHeritageCheckOpts: HeritageCheckOptions | undefined =
        options?.heritageOptions ??
        (structureAgeYears !== undefined
          ? { structureAgeYears, source: 'user-entered' }
          : undefined);
      const localSection34 = HeritageService.evaluateSection34(localHeritageCheckOpts);
      if (localSection34.isStructureAge60Plus !== null) {
        isStructureAge60Plus = localSection34.isStructureAge60Plus;
      }
      if (localSection34.ageYears !== null) {
        structureAgeYears = localSection34.ageYears;
      }
      const resolvedAge60 =
        localSection34.isStructureAge60Plus ??
        (isStructureAge60Plus !== undefined ? isStructureAge60Plus : null);
      const resolvedSource =
        localSection34.source !== 'unverified'
          ? localSection34.source
          : isStructureAge60Plus !== undefined
            ? 'user-entered'
            : localSection34.source;

      mergedSubScreeners.heritageScreener = {
        verdict: hVerdict,
        ...(grade ? { grade } : {}),
        isStructureAge60Plus: resolvedAge60,
        structureAgeYears: localSection34.ageYears,
        source: resolvedSource,
        section34: {
          yearBuilt: localSection34.yearBuilt,
          ageYears: localSection34.ageYears,
          isStructureAge60Plus: resolvedAge60,
          source: resolvedSource,
        },
      };
      heritageLayer = {
        layer: 'heritage',
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: snapshotHeritage.dataSource ?? snapshotHeritage.datasetId,
      };

      const hazardTypes = snapshotEnv.hazardTypes ?? [];
      const intersects = snapshotEnv.verdict === 'HAZARD_INTERSECTS';
      isCoastalHazardZone = intersects && hazardTypes.includes('COASTAL_HIGH_HAZARD');
      isCoastalSetbackZone = intersects && hazardTypes.includes('COASTAL_CPZ');
      isFloodLineHazard = intersects && hazardTypes.includes('100YR_FLOOD');

      mergedSubScreeners.environmentalScreener = {
        verdict: snapshotEnv.verdict,
        hazardTypes: [...hazardTypes],
      };
      coastalLayer = {
        layer: 'coastal',
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: snapshotEnv.dataSource ?? 'coct-environmental-hazards',
      };
      floodLayer = {
        layer: 'flood',
        attested: true,
        status: 'ATTESTED',
        provenance: 'SERVER_VERIFIED_SPATIAL',
        source: snapshotEnv.dataSource ?? 'coct-environmental-hazards',
      };
    }

    // Invoke live heritage and environmental sub-screeners only when verified
    // parcel geometry/coordinates are available (SERVER_VERIFIED_SPATIAL) and
    // no fresh persisted sub-screener snapshot was served. Keep hasVerifiedGeometry
    // decoupled so liquor sensitive-site screening still runs on warm cache hits.
    const hasVerifiedGeometry =
      isServerVerified && Boolean(parcel?.coordinates || parcel?.geometry);
    const shouldRunLiveCoreSubScreeners =
      hasVerifiedGeometry && !hasFreshPersistedSubScreeners;

    if (shouldRunLiveCoreSubScreeners && parcel) {
      const coords: [number, number] | undefined = parcel.coordinates
        ? [parcel.coordinates[0], parcel.coordinates[1]]
        : undefined;

      const heritageCheckOpts: HeritageCheckOptions | undefined =
        options?.heritageOptions ??
        (structureAgeYears !== undefined
          ? { structureAgeYears, source: 'user-entered' }
          : undefined);

      const [heritageOutcome, envOutcome] = await Promise.all([
        coords
          ? runWithBoundedTimeout(
              () => this.screenHeritage(coords, heritageCheckOpts),
              this.subScreenerTimeoutMs
            )
          : Promise.resolve<TimedResult<HeritageSubScreenerResult>>({
              status: 'error',
              reason: 'Missing verified centroid coordinates for heritage screening',
            }),
        runWithBoundedTimeout(
          () =>
            this.screenEnvironmental({
              coordinates: coords,
              geometry: parcel.geometry,
            }),
          this.subScreenerTimeoutMs
        ),
      ]);

      let persistedHeritage: PersistedHeritageVerdict | undefined;
      let persistedEnvironmental: PersistedEnvironmentalVerdict | undefined;

      // Process heritage sub-screener result
      if (heritageOutcome.status === 'ok') {
        const res = heritageOutcome.value;
        const verdict = res.verdict;
        if (verdict && HERITAGE_ATTESTED_VERDICTS.has(verdict)) {
          const isInside = verdict === 'INSIDE_MAPPED_HPOZ' || verdict === 'TRIGGERED';
          const grade = res.grade ?? heritageGrade;
          const isDeclaredGrade =
            grade === 'Grade 1' || grade === 'Grade 2' || grade === '1' || grade === '2';

          isHeritageProtected = isInside;
          isHeritageGrade1Or2 = isInside && isDeclaredGrade;
          heritageGrade = grade ?? undefined;
          if (res.isStructureAge60Plus !== null && res.isStructureAge60Plus !== undefined) {
            isStructureAge60Plus = res.isStructureAge60Plus;
          }
          if (res.structureAgeYears !== null && res.structureAgeYears !== undefined) {
            structureAgeYears = res.structureAgeYears;
          }

          mergedSubScreeners.heritageScreener = {
            verdict,
            grade: grade ?? undefined,
            isStructureAge60Plus: res.isStructureAge60Plus,
            structureAgeYears: res.structureAgeYears,
            source: res.section34?.source,
            section34: res.section34
              ? {
                  yearBuilt: res.section34.yearBuilt,
                  ageYears: res.section34.ageYears,
                  isStructureAge60Plus: res.section34.isStructureAge60Plus,
                  source: res.section34.source,
                }
              : undefined,
          };

          persistedHeritage = {
            verdict,
            ...(grade ? { grade } : {}),
            ...(res.datasetId ? { datasetId: res.datasetId } : {}),
            ...(res.dataSource ? { dataSource: res.dataSource } : {}),
            retrievedAt: res.retrievedAt ?? assembledAt,
          };

          heritageLayer = {
            layer: 'heritage',
            attested: true,
            status: 'ATTESTED',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            source: res.dataSource ?? res.datasetId,
          };
        } else {
          // UNKNOWN_COVERAGE or REVIEW_REQUIRED -> degrade to unverified (undefined)
          isHeritageProtected = undefined;
          isHeritageGrade1Or2 = undefined;
          mergedSubScreeners.heritageScreener = {
            verdict: 'UNKNOWN_COVERAGE',
          };
          heritageLayer = {
            layer: 'heritage',
            attested: false,
            status: 'UNKNOWN_COVERAGE',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            source: res.dataSource ?? res.datasetId,
            reason: `Heritage sub-screener returned ${verdict ?? 'unknown verdict'}`,
          };
        }
      } else {
        // Timed out or errored -> degrade to unverified (undefined), never false
        isHeritageProtected = undefined;
        isHeritageGrade1Or2 = undefined;
        delete mergedSubScreeners.heritageScreener;
        heritageLayer = {
          layer: 'heritage',
          attested: false,
          status: heritageOutcome.status === 'timed_out' ? 'TIMED_OUT' : 'ERROR',
          provenance: 'SERVER_VERIFIED_SPATIAL',
          reason:
            heritageOutcome.status === 'timed_out'
              ? `Heritage sub-screener exceeded ${this.subScreenerTimeoutMs}ms timeout`
              : heritageOutcome.reason,
        };
      }

      // Process environmental (coastal + flood) sub-screener result
      if (envOutcome.status === 'ok') {
        const res = envOutcome.value;
        if (res.verdict && ENVIRONMENTAL_ATTESTED_VERDICTS.has(res.verdict)) {
          const hazardTypes = mapEnvironmentalHazardTypes(res);
          const intersects = res.verdict === 'HAZARD_INTERSECTS';

          isCoastalHazardZone = intersects && hazardTypes.includes('COASTAL_HIGH_HAZARD');
          isCoastalSetbackZone = intersects && hazardTypes.includes('COASTAL_CPZ');
          isFloodLineHazard =
            intersects &&
            (hazardTypes.includes('100YR_FLOOD') || hazardTypes.includes('50YR_FLOOD'));

          mergedSubScreeners.environmentalScreener = {
            verdict: res.verdict as
              | 'HAZARD_INTERSECTS'
              | 'BUFFER_PROXIMITY'
              | 'NO_MAPPED_INTERSECTION',
            hazardTypes,
          };

          persistedEnvironmental = {
            ...mergedSubScreeners.environmentalScreener,
            datasetId: 'coct-environmental-hazards',
            dataSource: 'coct-environmental-hazards',
            evaluatedAt: res.evaluatedAt ?? assembledAt,
          };

          coastalLayer = {
            layer: 'coastal',
            attested: true,
            status: 'ATTESTED',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            source: 'coct-environmental-hazards',
          };
          floodLayer = {
            layer: 'flood',
            attested: true,
            status: 'ATTESTED',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            source: 'coct-environmental-hazards',
          };
        } else {
          // UNKNOWN -> degrade coastal and flood to unverified (undefined)
          isCoastalHazardZone = undefined;
          isCoastalSetbackZone = undefined;
          isFloodLineHazard = undefined;
          mergedSubScreeners.environmentalScreener = {
            verdict: 'UNKNOWN_COVERAGE',
            hazardTypes: [],
          };
          coastalLayer = {
            layer: 'coastal',
            attested: false,
            status: 'UNKNOWN_COVERAGE',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            reason: `Environmental sub-screener returned ${res.verdict ?? 'UNKNOWN'}`,
          };
          floodLayer = {
            layer: 'flood',
            attested: false,
            status: 'UNKNOWN_COVERAGE',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            reason: `Environmental sub-screener returned ${res.verdict ?? 'UNKNOWN'}`,
          };
        }
      } else {
        // Timed out or errored -> degrade coastal and flood to unverified (undefined), never false
        isCoastalHazardZone = undefined;
        isCoastalSetbackZone = undefined;
        isFloodLineHazard = undefined;
        delete mergedSubScreeners.environmentalScreener;
        const failStatus: LayerAttestationStatus =
          envOutcome.status === 'timed_out' ? 'TIMED_OUT' : 'ERROR';
        const failReason =
          envOutcome.status === 'timed_out'
            ? `Environmental sub-screener exceeded ${this.subScreenerTimeoutMs}ms timeout`
            : envOutcome.reason;

        coastalLayer = {
          layer: 'coastal',
          attested: false,
          status: failStatus,
          provenance: 'SERVER_VERIFIED_SPATIAL',
          reason: failReason,
        };
        floodLayer = {
          layer: 'flood',
          attested: false,
          status: failStatus,
          provenance: 'SERVER_VERIFIED_SPATIAL',
          reason: failReason,
        };
      }

      // Persist fully attested SERVER_VERIFIED_SPATIAL snapshot to ledger when supported
      if (
        this.adapter.persistSnapshot &&
        heritageLayer.attested &&
        coastalLayer.attested &&
        floodLayer.attested &&
        persistedHeritage &&
        persistedEnvironmental
      ) {
        const ttlMs = this.adapter.getTtlMs
          ? this.adapter.getTtlMs()
          : DEFAULT_SPATIAL_EVIDENCE_TTL_MS;
        const expiresAt = new Date(nowDate.getTime() + ttlMs).toISOString();
        const ledgerRecord: SpatialEvidenceLedgerRecord = {
          sg26: parcel.sg26,
          ...(parcel.geometry ? { geometry: parcel.geometry } : {}),
          ...(parcel.coordinates ? { centroid: parcel.coordinates } : {}),
          ...(parcel.zoningCode ? { zoningCode: parcel.zoningCode } : {}),
          ...(parcel.areaSqm !== undefined ? { areaSqm: parcel.areaSqm } : {}),
          heritageVerdict: persistedHeritage,
          environmentalVerdict: persistedEnvironmental,
          sourceDatasets: {
            ...(parcel.sourceDatasets ?? {}),
            ...(persistedHeritage.datasetId || persistedHeritage.dataSource
              ? { heritage: persistedHeritage.datasetId ?? persistedHeritage.dataSource }
              : {}),
            ...(persistedEnvironmental.datasetId || persistedEnvironmental.dataSource
              ? {
                  environmental:
                    persistedEnvironmental.datasetId ?? persistedEnvironmental.dataSource,
                }
              : {}),
          },
          verifiedAt: assembledAt,
          expiresAt,
          ttlMs,
        };
        try {
          await this.adapter.persistSnapshot(ledgerRecord);
        } catch {
          // Ledger write failure must not abort an already-screened response
        }
      }
    }

    // Fail-closed geotechnical sub-screener attestation: runs only when verified
    // SERVER_VERIFIED_SPATIAL coordinates are available; degrades to UNKNOWN_COVERAGE
    // on timeout, error, unmapped parcels, or demo/unverified provenance.
    let geotechnicalLayer: LayerAttestation = {
      layer: 'geotechnical',
      attested: false,
      status: 'UNKNOWN_COVERAGE',
      provenance: evidenceProvenance,
      reason: isServerVerified
        ? 'Verified parcel coordinates unavailable for geotechnical screening'
        : 'Geotechnical layer requires SERVER_VERIFIED_SPATIAL parcel coordinates',
    };

    if (isServerVerified && parcel?.coordinates) {
      const validGeoCoords = extractValidLngLat(
        [parcel.coordinates[0], parcel.coordinates[1]],
        NULL_ISLAND_EPSILON_1E4
      );
      if (validGeoCoords) {
        const geotechOutcome = await runWithBoundedTimeout(
          () =>
            this.screenGeotechnical({
              coordinates: validGeoCoords,
              suburb: options?.geotechnicalOptions?.suburb,
              elevationM: options?.geotechnicalOptions?.elevationM,
              slopePercentage: slopePercentage ?? null,
              floodHazardArea: isFloodLineHazard ?? options?.geotechnicalOptions?.floodHazardArea ?? null,
              excavationDepthM: plannedExcavationDepthM ?? null,
              basementLevels: basementLevels ?? null,
              retainingHeightM: retainingStructureHeightM ?? null,
            }),
          this.subScreenerTimeoutMs
        );

        if (geotechOutcome.status === 'ok') {
          const geoRes = geotechOutcome.value;
          if (geoRes.status === 'MAPPED') {
            nhbrcSiteClass = geoRes.siteClass;
            requiresDewatering = geoRes.dewateringAlert.triggered;
            mergedSubScreeners.geotechnicalScreener = {
              status: 'MAPPED',
              geologicalUnit: geoRes.geologicalUnit?.code ?? null,
              siteClass: geoRes.siteClass,
              excavationDepthM: geoRes.excavationSummary.effectiveExcavationDepthM,
              retainingHeightM: geoRes.excavationSummary.retainingHeightM,
              dewateringTriggered: geoRes.dewateringAlert.triggered,
              isHighRiskFoundation: geoRes.isHighRiskFoundation,
              shoringMethod: geoRes.shoringAdvisory.method,
            };
            geotechnicalLayer = {
              layer: 'geotechnical',
              attested: true,
              status: 'ATTESTED',
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: geoRes.dataSource,
            };
          } else {
            mergedSubScreeners.geotechnicalScreener = {
              status: 'UNKNOWN_COVERAGE',
            };
            geotechnicalLayer = {
              layer: 'geotechnical',
              attested: false,
              status: 'UNKNOWN_COVERAGE',
              provenance: 'SERVER_VERIFIED_SPATIAL',
              source: geoRes.dataSource,
              reason: 'Parcel coordinates fall outside mapped Cape Town geological coverage',
            };
          }
        } else {
          mergedSubScreeners.geotechnicalScreener = {
            status: 'UNKNOWN_COVERAGE',
          };
          geotechnicalLayer = {
            layer: 'geotechnical',
            attested: false,
            status: 'UNKNOWN_COVERAGE',
            provenance: 'SERVER_VERIFIED_SPATIAL',
            reason:
              geotechOutcome.status === 'timed_out'
                ? `Geotechnical sub-screener exceeded ${this.subScreenerTimeoutMs}ms timeout`
                : geotechOutcome.reason,
          };
        }
      }
    }

    const hasSubScreeners = Object.keys(mergedSubScreeners).length > 0;
    const spatialContext: SpatialBlockerContext = {
      isHeritageGrade1Or2,
      heritageGrade,
      isHeritageProtected,
      isStructureAge60Plus,
      structureAgeYears,
      isCoastalHazardZone,
      isCoastalSetbackZone,
      isFloodLineHazard,
      hasRoadReservation,
      hasCriticalInfrastructureMoratorium,
      infrastructureTier,
      slopePercentage,
      retainingStructureHeightM,
      plannedExcavationDepthM,
      basementLevels,
      nhbrcSiteClass,
      requiresDewatering,
      isProtectedNatureReserve,
      evidenceProvenance,
      subScreeners: hasSubScreeners ? deepFreezeSubScreeners(mergedSubScreeners) : undefined,
    };

    let liquorLayers: LiquorLayerAttestations | undefined;
    if (options?.includeLiquorSensitiveLayers) {
      if (hasVerifiedGeometry && parcel?.coordinates && this.screenLiquorSensitiveSites) {
        const coords: [number, number] = [parcel.coordinates[0], parcel.coordinates[1]];
        const liquorOutcome = await runWithBoundedTimeout(
          () => this.screenLiquorSensitiveSites!(coords),
          this.subScreenerTimeoutMs
        );
        if (liquorOutcome.status === 'ok') {
          liquorLayers = {
            schools: Object.freeze(liquorOutcome.value.layers.schools),
            health: Object.freeze(liquorOutcome.value.layers.health),
            suburbWards: Object.freeze(liquorOutcome.value.layers.suburbWards),
            overpassSensitiveSites: Object.freeze(liquorOutcome.value.layers.overpassSensitiveSites),
          };
        } else {
          const failStatus: LayerAttestationStatus =
            liquorOutcome.status === 'timed_out' ? 'TIMED_OUT' : 'ERROR';
          const failReason =
            liquorOutcome.status === 'timed_out'
              ? `Liquor sensitive-site sub-screener exceeded ${this.subScreenerTimeoutMs}ms timeout`
              : liquorOutcome.reason;
          liquorLayers = {
            schools: Object.freeze({
              layer: 'schools',
              attested: false,
              status: failStatus,
              provenance: 'SERVER_VERIFIED_SPATIAL',
              reason: failReason,
            }),
            health: Object.freeze({
              layer: 'health',
              attested: false,
              status: failStatus,
              provenance: 'SERVER_VERIFIED_SPATIAL',
              reason: failReason,
            }),
            suburbWards: Object.freeze({
              layer: 'suburbWards',
              attested: false,
              status: failStatus,
              provenance: 'SERVER_VERIFIED_SPATIAL',
              reason: failReason,
            }),
            overpassSensitiveSites: Object.freeze({
              layer: 'overpassSensitiveSites',
              attested: false,
              status: failStatus,
              provenance: 'SERVER_VERIFIED_SPATIAL',
              reason: failReason,
            }),
          };
        }
      } else {
        const reason = !hasVerifiedGeometry
          ? 'Verified parcel coordinates unavailable for liquor sensitive-site screening'
          : 'Liquor sensitive-site sub-screener not configured';
        liquorLayers = {
          schools: Object.freeze({
            layer: 'schools',
            attested: false,
            status: 'UNVERIFIED',
            provenance: evidenceProvenance,
            reason,
          }),
          health: Object.freeze({
            layer: 'health',
            attested: false,
            status: 'UNVERIFIED',
            provenance: evidenceProvenance,
            reason,
          }),
          suburbWards: Object.freeze({
            layer: 'suburbWards',
            attested: false,
            status: 'UNVERIFIED',
            provenance: evidenceProvenance,
            reason,
          }),
          overpassSensitiveSites: Object.freeze({
            layer: 'overpassSensitiveSites',
            attested: false,
            status: 'UNVERIFIED',
            provenance: evidenceProvenance,
            reason,
          }),
        };
      }
    }

    const evidence: AttestedSpatialEvidence = {
      sg26,
      zoningCode: parcel?.zoningCode,
      areaSqm: parcel?.areaSqm,
      evidenceProvenance,
      layers: Object.freeze({
        heritage: Object.freeze(heritageLayer),
        coastal: Object.freeze(coastalLayer),
        flood: Object.freeze(floodLayer),
        geotechnical: Object.freeze(geotechnicalLayer),
        ...(liquorLayers ?? {}),
      }),
      spatialContext: Object.freeze(spatialContext),
      assembledAt,
    };

    return Object.freeze(evidence);
  }
}
