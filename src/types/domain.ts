/**
 * ============================================================
 * FILE: src/types/domain.ts
 * PURPOSE:
 *   Canonical domain seam for CapeWise GIS. Unifies fragmented
 *   parcel, deal, layer, and map-state contracts into one
 *   import surface that re-exports spatial/valuation/LayerCapabilities
 *   primitives without duplicating them. Establishes branded IDs,
 *   EPSG:4326 guards, 10-stage pipeline, and map persistence shapes.
 *
 * RESPONSIBILITIES:
 *   - Re-export spatial/valuation/property/LayerCapabilities primitives.
 *   - Define branded ParcelId/ErfId, GeoPoint, EPSG-guarded LngLatTuple helpers.
 *   - Unify ParcelRecord (ParcelData + ErfRecord + WCGP trigger shape).
 *   - Define strict DealStage union and DealRecord (10-stage pipeline).
 *   - Define LayerDefinition (capabilities + rendering metadata).
 *   - Define MapViewState per AGENTS.md §4 and FeatureSelection/BufferState.
 *
 * ARCHITECTURE ROLE:
 *   Single canonical import for domain code: hooks, services, stores,
 *   and components. Sits above src/types/spatial.ts, valuation.ts,
 *   LayerCapabilities.ts, and property.ts; downstream files import
 *   through this seam rather than duplicating inline interfaces.
 *
 * KEY ELEMENTS:
 *   - ParcelId, ErfId, GeoPoint, LngLatTuple re-export + guards
 *   - ParcelRecord, ParcelRecordProvenance
 *   - formatSg26Code: canonical 26-character Surveyor-General key generator
 *   - DealStage (10-stage), DealRecord, DealPriority, StageTransition,
 *     DEAL_STAGE_LABELS, DEAL_STAGE_NEXT_ACTIONS, nextActionForStage
 *   - DealEvidenceDossier, StatutoryUnderwritingSnapshot, ZoningEnvelopeSnapshot,
 *     SpatialFindingSnapshot, UnderwritingChecklistItem (Evidence-to-Decision Pipeline)
 *   - LayerDefinition, LayerCategory, GeometryType, SourceType
 *   - MapViewState, MapViewViewport, FeatureSelection, BufferState
 *   - UnifiedBaseStyle re-export, helpers isValidLngLat/isNullIsland/assertValidLngLat
 *
 * DEPENDENCIES:
 *   - ./spatial (LngLatTuple, ProjectedXY, LatLng, ParcelProperties, ParcelData,
 *     MunicipalValuationBand, ValuationMatrixResult, etc. — re-exported)
 *   - ./valuation (ValuationResult, ComparableSale, ConfidenceCategory)
 *   - ./LayerCapabilities (LayerCapabilities)
 *   - ./property (PropertyData)
 *   - ./spatial UnifiedBaseStyle (re-exported)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore docs, CCT/WCGP GeoJSON features, user map interactions,
 *     deal CRUD payloads. Consumers call guard helpers before Turf/buffer math.
 *   Output:
 *     Typed records consumed by useErfSearch, useDeals, SpatialComputationService,
 *     MapPage persistence (userPreferences/{uid}), and layer registry.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Centralized DEAL_STAGE_NEXT_ACTIONS and nextActionForStage
 *     alongside DEAL_STAGE_LABELS for DealsPage, ParcelNextActionPanel, and KanbanCard.
 *   - 2026-09-11 (Boost P0): Added optional sg26Code to ParcelRecord and formatSyntheticSg26
 *     helper ensuring strict 26-character SG code compliance.
 *   - ParcelRecord is a superset; every ErfRecord/ParcelData field is optional
 *     except the five core identifiers (id, erfNumber, allotmentArea, center).
 *   - DealStage is a strict lowercase snake_case union — not string, not enum.
 *     Legacy PascalCase DealStage enum lives in ./capewise.ts and is deprecated.
 *   - MapViewState mirrors Firestore userPreferences/{uid} per AGENTS.md §4:
 *     nested viewState + mapTheme/baseMap/defaultViews/opacities.
 *   - UnifiedBaseStyle lives in ./spatial.ts; domain re-exports it for convenience.
 *
 * AI AGENT NOTES:
 *   - Do NOT duplicate types defined in spatial/valuation/LayerCapabilities —
 *     import and re-export them here and import from here downstream.
 *   - Every LngLatTuple is EPSG:4326 [lng, lat]; call assertValidLngLat before
 *     buffer/Turf ops to enforce Null-Island and [-180,180]/[-90,90] guards.
 *   - Preserve ParcelRecord backward-compat: ErfRecord is an alias, not a fork.
 *   - Keep DealRecord.ownerUid required (security/tenancy); tenantId optional.
 * ============================================================
 */

import type {
  LngLatTuple as SpatialLngLatTuple,
  ProjectedXY,
  LatLng,
  ParcelProperties,
  ParcelData,
  MunicipalValuationBand,
  ValuationMatrixResult,
  ValuationBand,
  ValuationMatrix,
  ComparablePropertySale,
  ComparableMatch,
  SpatialValidationResult,
  UnifiedBaseStyle,
} from './spatial';
import type { LayerCapabilities } from './LayerCapabilities';
import type { ValuationResult, ComparableSale, ConfidenceCategory } from './valuation';
import type { PropertyData } from './property';
import {
  NULL_ISLAND_EPSILON_EXACT,
  isNullIsland as isNullIslandGuard,
  isValidLngLat as isValidLngLatGuard,
  assertValidLngLat as assertValidLngLatGuard,
} from '../utils/coordinateGuards';

// ============================================================
// Re-exports — canonical surface without duplication
// ============================================================
export type {
  SpatialLngLatTuple,
  ProjectedXY,
  LatLng,
  ParcelProperties,
  ParcelData,
  MunicipalValuationBand,
  ValuationMatrixResult,
  ValuationBand,
  ValuationMatrix,
  ComparablePropertySale,
  ComparableMatch,
  SpatialValidationResult,
  UnifiedBaseStyle,
  LayerCapabilities,
  ValuationResult,
  ComparableSale,
  ConfidenceCategory,
  PropertyData,
};

// Canonical aliases that enforce seam usage
/** EPSG:4326 WGS84 coordinate — [longitude, latitude]. See guards below. */
export type LngLatTuple = SpatialLngLatTuple;

// ============================================================
// Branded identifiers
// ============================================================

/**
 * Firestore / WCGP parcel document identifier.
 * Example: "wcgp-1029", "cct-12345", "erf-direct-1029".
 * Branded as string for assignment safety; cast via as ParcelId when needed.
 */
export type ParcelId = string;

/**
 * Erf number as issued by the Surveyor-General / Deeds Office.
 * Usually numeric string e.g. "1029", "2045". Branded alias of string.
 */
export type ErfId = string;

// ============================================================
// Spatial primitives — EPSG:4326 invariants (AGENTS.md §2)
// ============================================================

/**
 * Lightweight geographic point in { lat, lng } form.
 * Storage/transport MUST still use LngLatTuple [lng, lat] (EPSG:4326).
 * Use toGeoPoint/fromLngLat helpers to convert without flipping.
 */
export interface GeoPoint {
  lat: number;
  lng: number;
}

/**
 * EPSG:4326 guards — call before any Turf.js / buffer / Firestore write.
 * @example assertValidLngLat([18.4241, -33.9249])
 */

/** True when [lng, lat] is exactly Null Island [0, 0] (rejected per AGENTS.md). */
export function isNullIsland(coords: LngLatTuple): boolean {
  return isNullIslandGuard(coords[0], coords[1], NULL_ISLAND_EPSILON_EXACT);
}

/** Range + Null-Island + NaN check. */
export function isValidLngLat(coords: LngLatTuple): boolean {
  return isValidLngLatGuard(coords[0], coords[1], NULL_ISLAND_EPSILON_EXACT);
}

/**
 * Throws structured error when coordinate violates AGENTS.md §2 guardrails.
 * Use in SpatialComputationService.calculateBuffer and cctOpenDataClient entry points.
 */
export function assertValidLngLat(coords: LngLatTuple, context = 'coordinate'): asserts coords is LngLatTuple {
  assertValidLngLatGuard(coords, {
    tolerance: NULL_ISLAND_EPSILON_EXACT,
    messages: {
      nonFinite: (lng, lat) =>
        Number.isNaN(lng) || Number.isNaN(lat)
          ? `[EPSG:4326] ${context} [${lng}, ${lat}] contains NaN — rejected.`
          : `[EPSG:4326] ${context} [${lng}, ${lat}] violates range lng[-180,180] lat[-90,90].`,
      outOfBounds: (lng, lat) =>
        `[EPSG:4326] ${context} [${lng}, ${lat}] violates range lng[-180,180] lat[-90,90].`,
      nullIsland: () =>
        `[EPSG:4326] ${context} is Null Island [0, 0] — spatial calculation rejected.`,
    },
  });
}

/** Convert LngLatTuple [lng, lat] -> GeoPoint { lat, lng }. */
export function toGeoPoint(coords: LngLatTuple): GeoPoint {
  return { lng: coords[0], lat: coords[1] };
}

/** Convert GeoPoint { lat, lng } -> LngLatTuple [lng, lat]. */
export function fromGeoPoint(point: GeoPoint): LngLatTuple {
  return [point.lng, point.lat];
}

// ============================================================
// Parcel domain — unifies ParcelData + ErfRecord + backend trigger
// ============================================================

import { DataConfidenceTier } from './confidence';

export interface ParcelRecordProvenance {
  sourceId: string;
  sourceName: string;
  recordId: string;
  geometryType: string;
  fetchedAt: string;
  verifiedAt: string | null;
  verificationStatus: string;
  displayMode: string;
  confidenceTier?: DataConfidenceTier;
}

/**
 * Canonical cadastral parcel record — superset of:
 *  - spatial.ts ParcelData (GeoJSON Feature shape),
 *  - hooks/useErfSearch.ts ErfRecord (enriched search/AVM shape),
 *  - source_connectors/cctOpenDataClient CadastreParcelRecord / live trigger shape.
 *
 * Invariants:
 *  - center and LngLatTuple geometry are EPSG:4326.
 *  - id is ParcelId; erfNumber is ErfId (string numeric).
 *  - geometry/parcelFeature may be null when record is synthetic/area-code.
 */
export interface ParcelRecord {
  // Core identity — required
  id: ParcelId;
  erfNumber: string;
  /** Alias of erfNumber branded as ErfId for seam consumers. */
  erfId?: ErfId;
  allotmentArea: string;
  center: GeoPoint;

  // Cadastre / administrative — optional for synthetic results
  objectId?: number;
  suburb?: string;
  sg26Code?: string;
  portion?: string;
  subZone?: string;
  zoning?: string;
  zoningCategory?: string;
  address?: string | null;
  municipality?: string;
  propertyType?: string;

  // Extent / valuation — nullable because open-data may omit them
  extentSqm?: number | null;
  areaSqm?: number | null;
  extentM2?: number | null;
  lastValuation?: number;
  valuationZar?: number | null;
  marketValuation?: number | null;

  // Geometry — nullable because open-data may omit it for synthetic/area-code results
  geometry?: GeoJSON.Geometry | null;
  parcelFeature?: GeoJSON.Feature | unknown;
  zoningFeature?: unknown;
  /** Raw open-data properties bag (ParcelProperties when available). */
  properties?: ParcelProperties & Record<string, unknown>;
  provenance?: ParcelRecordProvenance;

  // Ownership / deed
  ownerName?: string;
  ownerType?: string | null;
  ownershipCategory?: string | null;
  lastOwnershipChangeDate?: string | null;

  // Pricing & AVM enrichment (optional — may be null when unavailable)
  askingPrice?: number | null;
  lastSalePrice?: number | null;
  lastSaleDate?: string | null;
  saleStatus?: string | null;
  valuationSource?: string | null;
  valuationYear?: string | number | null;
  landValue?: number | null;
  improvementValue?: number | null;
  estimatedValueAvm?: number | null;
  avmConfidenceScore?: number | 'High' | 'Medium' | 'Low' | null;
  pricePerSqm?: number | null;

  // History / risk enrichments
  transactionHistory?: { date: string; price: number; type: string }[];
  valuationHistory?: { year: string; value: number; source: string }[];
  floodHazardArea?: boolean;
  distanceToCoast?: number | null;
  zoningCompliance?: boolean | null;
  planningRestrictions?: string[];
  bedrooms?: number;
  googlePlaceId?: string;

  // Lifecycle / tenancy
  status?: string;
  tenantId?: string;
  updatedAt?: unknown;

  // Allow extension for connectors not yet typed
  [key: string]: unknown;
}

/**
 * Synthesizes a valid 26-character Surveyor-General (SG26) cadastre key for Cape Town.
 * Standard South African cadastre layout:
 * - Division (4): C016 (Cape Town registration division)
 * - Allotment (4): 4-digit allotment area code (defaults to '0000')
 * - Erf (8): 8-digit zero-padded erf number
 * - Portion (5): 5-digit zero-padded portion number (defaults to '00000')
 * - Remainder (5): 5-character holding/remainder code (defaults to '00000')
 * Total length: 4 + 4 + 8 + 5 + 5 = 26 characters.
 */
export function formatSg26Code(
  erfNumber: string | number,
  allotment = '0000',
  portion = '00000',
  remainder = '00000'
): string {
  const cleanErf = String(erfNumber).replace(/\D+/g, '') || '0';
  const cleanAllot = String(allotment).replace(/\D+/g, '').padStart(4, '0').slice(0, 4);
  const cleanPortion = String(portion).replace(/\D+/g, '').padStart(5, '0').slice(0, 5);
  const cleanRemainder = String(remainder).replace(/\s+/g, '').padStart(5, '0').slice(0, 5);
  return `C016${cleanAllot}${cleanErf.padStart(8, '0').slice(0, 8)}${cleanPortion}${cleanRemainder}`;
}

// ============================================================
// Deal domain — strict 10-stage pipeline (Standard CRM)
// ============================================================

/**
 * Canonical 10-stage acquisition pipeline.
 * Strict lowercase snake_case union — never string.
 * Order is the progression order; 'lost' is terminal (competing with 'closed').
 */
export type DealStage =
  | 'lead'
  | 'qualified'
  | 'site_analysis'
  | 'due_diligence'
  | 'valuation'
  | 'negotiation'
  | 'offer'
  | 'under_contract'
  | 'closed'
  | 'lost';

export type DealPriority = 'High' | 'Medium' | 'Low';

export const DEAL_STAGES_ORDERED: readonly DealStage[] = [
  'lead',
  'qualified',
  'site_analysis',
  'due_diligence',
  'valuation',
  'negotiation',
  'offer',
  'under_contract',
  'closed',
  'lost',
] as const;

export const DEAL_STAGE_LABELS: Record<DealStage, string> = {
  lead: 'Lead',
  qualified: 'Qualified',
  site_analysis: 'Site Analysis',
  due_diligence: 'Due Diligence',
  valuation: 'Valuation',
  negotiation: 'Negotiation',
  offer: 'Offer',
  under_contract: 'Under Contract',
  closed: 'Closed',
  lost: 'Lost',
};

export const DEAL_STAGE_NEXT_ACTIONS: Record<DealStage, string> = {
  lead: 'Qualify & assign — confirm owner & mandate',
  qualified: 'Run site & zoning feasibility (DMS 2015)',
  site_analysis: 'Complete due diligence checklist & OSINT',
  due_diligence: 'Order valuation & GV2025 rates audit',
  valuation: 'Prepare offer terms & negotiation deck',
  negotiation: 'Issue LOI / offer and track acceptance',
  offer: 'Move to conveyancing — conditions precedent',
  under_contract: 'Lodge transfer & monitor registration',
  closed: 'Archive & hand over — no action',
  lost: 'Post-mortem & archive — no action',
};

/** Type-guard for runtime stage validation (e.g. Firestore reads). */
export function isDealStage(value: unknown): value is DealStage {
  return typeof value === 'string' && (DEAL_STAGES_ORDERED as readonly string[]).includes(value);
}

/** Return stage-specific next-action guidance with a safe runtime fallback. */
export function nextActionForStage(stage: DealStage): string {
  return isDealStage(stage) ? DEAL_STAGE_NEXT_ACTIONS[stage] : 'Update stage';
}

// ============================================================
// Evidence-to-Decision Pipeline Dossier & Underwriting Contracts
// ============================================================

export interface UnderwritingChecklistItem {
  id: string;
  title: string;
  category: 'legal' | 'cadastral' | 'statutory' | 'environmental' | 'financial';
  status: 'pending' | 'verified' | 'waived';
  notes?: string;
  verifiedAt?: string;
  requiredForStage?: DealStage;
}

export interface StatutoryUnderwritingSnapshot {
  valuationZar: number;
  valuationTier: DataConfidenceTier;
  rateFactor: number;
  taxableValuationZar: number;
  rebateDeductionZar: number;
  monthlyRatesZar: number;
  fixedWaterTariffZar: number;
  fixedElectricityServiceZar: number;
  fixedRefuseChargeZar: number;
  totalMonthlyMunicipalCostZar: number;
  targetNetYieldPercent?: number | null;
  formulaReference: string;
  fiscalYear: string;
}

export interface ZoningEnvelopeSnapshot {
  zoningCode: string;
  description?: string;
  category?: string;
  floorFactor?: number;
  maxHeightMeters?: number;
  maxCoveragePercent?: number;
  primaryPermittedUses?: string[];
  riskTier?: DataConfidenceTier;
}

export interface SpatialFindingSnapshot {
  id: string;
  title: string;
  tier: DataConfidenceTier;
  source: string;
  details: string;
  timestamp: string;
}

export interface DealEvidenceDossier {
  snapshotVersion: string;
  capturedAt: string;
  capturedByUid: string;
  changeSummary?: string;
  coordinates?: LngLatTuple;
  erfNumber?: string;
  parcelId: string;
  address?: string;
  areaSqm?: number;
  areaTier?: DataConfidenceTier;
  statutoryUnderwriting: StatutoryUnderwritingSnapshot;
  zoningEnvelope?: ZoningEnvelopeSnapshot;
  spatialFindings: SpatialFindingSnapshot[];
  dueDiligenceChecklist: UnderwritingChecklistItem[];
}

/**
 * Canonical deal / CRM pipeline record.
 * Backwards-compatible with hooks/useDeals.ts Deal (6-stage) and
 * types/capewise.ts Deal (PascalCase enum) via mapping helpers.
 */
export interface DealRecord {
  id: string;
  parcelId: ParcelId;
  erfNumber?: string;
  projectName?: string;
  address?: string;
  zoningCode?: string;
  coordinates?: LngLatTuple;
  stage: DealStage;
  priority?: DealPriority;
  value: number;
  estimatedValue?: number;
  offerAmount?: number;
  capRate?: number | null;
  notes?: string;
  tags?: string[];
  assignedTo?: string[];
  ownerUid: string;
  tenantId?: string;
  createdAt: string | Date | unknown;
  updatedAt: string | Date | unknown;
  expectedCloseDate?: string | null;
  closedAt?: string | null;
  archivedAt?: string | null;
  archivedByUid?: string | null;
  evidenceDossier?: DealEvidenceDossier;
  dossierHistory?: DealEvidenceDossier[];
  stageHistory?: Array<{
    stage: DealStage;
    enteredAt: string;
    exitedAt?: string;
    duration?: number;
  }>;
  lastActivity?: string;
  activityCount?: number;
  attachments?: Array<{
    id: string;
    name: string;
    url: string;
    type: string;
    uploadedAt: string;
  }>;
  [key: string]: unknown;
}

/** Ordered pipeline helpers */
export function nextDealStage(stage: DealStage): DealStage | null {
  const idx = DEAL_STAGES_ORDERED.indexOf(stage);
  if (idx === -1 || idx >= DEAL_STAGES_ORDERED.length - 1) return null;
  // 'lost' is terminal; never auto-advance from it
  if (stage === 'lost' || stage === 'closed') return null;
  return DEAL_STAGES_ORDERED[idx + 1] ?? null;
}

export function prevDealStage(stage: DealStage): DealStage | null {
  const idx = DEAL_STAGES_ORDERED.indexOf(stage);
  if (idx <= 0) return null;
  if (stage === 'lost') return null;
  return DEAL_STAGES_ORDERED[idx - 1] ?? null;
}

// Legacy stage mapping — keep import sites compiling during migration
const LEGACY_STAGE_MAP: Record<string, DealStage> = {
  prospect: 'lead',
  contacted: 'qualified',
  valuation: 'valuation',
  zoning: 'site_analysis',
  offer: 'offer',
  closed: 'closed',
  // Capewise PascalCase
  Lead: 'lead',
  Qualified: 'qualified',
  SiteAnalysis: 'site_analysis',
  DueDiligence: 'due_diligence',
  Valuation: 'valuation',
  Negotiation: 'negotiation',
  Offer: 'offer',
  UnderContract: 'under_contract',
  Closed: 'closed',
  Lost: 'lost',
};

/** Map any legacy stage string to canonical DealStage (fallback 'lead'). */
export function normalizeDealStage(raw: string): DealStage {
  if (isDealStage(raw)) return raw;
  return LEGACY_STAGE_MAP[raw] ?? 'lead';
}

// ============================================================
// Layer domain — LayerDefinition wraps capabilities + render state
// ============================================================

export type LayerCategory =
  | 'cadastre'
  | 'zoning'
  | 'environment'
  | 'infrastructure'
  | 'imagery'
  | 'analysis'
  | 'community'
  | 'custom'
  | 'risk'
  | 'landuse'
  | 'transport';

export type GeometryType = LayerCapabilities['geometryType'];
export type SourceType = LayerCapabilities['sourceType'] | 'tiles';

/**
 * Canonical layer definition — extension of LayerCapabilities with
 * UI/rendering metadata. Replaces ad-hoc flags-only usage.
 */
export interface LayerDefinition {
  id: string;
  name: string;
  category: LayerCategory;
  sourceType: SourceType;
  geometryType: GeometryType;
  /** Flag bag re-used from LayerCapabilities (no duplication). */
  capabilities: LayerCapabilities;
  opacity: number; // 0..1
  visible: boolean;
  tileUrl?: string;
  sourceId?: string;
  minZoom?: number;
  maxZoom?: number;
  style?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  attribution?: string;
}

// ============================================================
// Map view state — AGENTS.md §4 persistence contract
// ============================================================

export interface MapViewViewport {
  latitude: number;
  longitude: number;
  zoom: number;
  pitch?: number;
  bearing?: number;
}

/**
 * Firestore userPreferences/{uid} map persistence shape (AGENTS.md §4).
 * viewState uses { latitude, longitude, zoom, pitch?, bearing? } (not LngLatTuple)
 * to match the persisted contract; convert via toLngLatTuple when feeding Turf/MapLibre.
 */
export interface MapViewState {
  viewState: MapViewViewport;
  mapTheme: string;
  baseMap: UnifiedBaseStyle;
  defaultViews: string[];
  opacities: Record<string, number>;
}

/** Flat convenience — viewport fields lifted for component props. */
export interface FlatMapViewState extends MapViewViewport {
  mapTheme: string;
  baseMap: UnifiedBaseStyle;
  defaultViews: string[];
  opacities: Record<string, number>;
}

export function toFlatMapViewState(state: MapViewState): FlatMapViewState {
  return {
    ...state.viewState,
    mapTheme: state.mapTheme,
    baseMap: state.baseMap,
    defaultViews: state.defaultViews,
    opacities: state.opacities,
  };
}

export function fromFlatMapViewState(flat: FlatMapViewState): MapViewState {
  const { latitude, longitude, zoom, pitch, bearing, mapTheme, baseMap, defaultViews, opacities } = flat;
  return {
    viewState: { latitude, longitude, zoom, pitch, bearing },
    mapTheme,
    baseMap,
    defaultViews,
    opacities,
  };
}

// ============================================================
// Feature selection & buffer state
// ============================================================

export type SelectionSource = 'click' | 'search' | 'buffer' | 'manual' | 'box' | 'lasso' | 'radius' | 'attribute' | 'intersection';

/**
 * Canonical feature/selection state — replaces fragmented
 * SpatialSelection / ad-hoc { parcelId, feature } objects.
 */
export interface FeatureSelection {
  parcelId: ParcelId | null;
  erfId: ErfId | null;
  feature: ParcelRecord | null;
  geometry?: GeoJSON.Geometry | null;
  source: SelectionSource;
  selectedAt: string;
  bounds?: [number, number, number, number] | null;
  // Convenience — populated when selection derives from map click
  lngLat?: LngLatTuple | null;
}

/**
 * Buffer computation state — guarded wrapper around SpatialComputationService.calculateBuffer.
 * Center is EPSG:4326 LngLatTuple; consumers must pass isValidLngLat before compute.
 */
export interface BufferState {
  center: LngLatTuple;
  radiusKm: number;
  unit: 'meters' | 'kilometers';
  geometry: GeoJSON.Geometry | null;
  isValid: boolean;
  error?: string | null;
  computedAt?: string;
}

export function createBufferState(center: LngLatTuple, radiusKm: number): BufferState {
  if (!isValidLngLat(center)) {
    const reason = isNullIsland(center)
      ? 'Null Island [0,0] rejected: not a valid coordinate.'
      : `Center [${center[0]}, ${center[1]}] violates lng[-180,180] lat[-90,90].`;
    return { center, radiusKm, unit: 'kilometers', geometry: null, isValid: false, error: reason, computedAt: new Date().toISOString() };
  }
  if (radiusKm <= 0) {
    return { center, radiusKm, unit: 'kilometers', geometry: null, isValid: false, error: 'Radius must be > 0.', computedAt: new Date().toISOString() };
  }
  return { center, radiusKm, unit: 'kilometers', geometry: null, isValid: true, error: null, computedAt: new Date().toISOString() };
}
