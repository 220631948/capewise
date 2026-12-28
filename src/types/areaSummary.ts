/**
 * ============================================================
 * FILE: src/types/areaSummary.ts
 * PURPOSE:
 *   Phase 3 Gemini Area Summary domain contracts: the refs-only
 *   request, the server-assembled evidence packet fed to the AI
 *   summary endpoint, the Facts-vs-Interpretation result envelope,
 *   source-line evidence rows, and the typed marker that OSM
 *   verbatim strings are untrusted. Split out of environmental.ts so
 *   AI summary contracts evolve independently of the solar/air-quality
 *   models.
 *
 * RESPONSIBILITIES:
 *   - UntrustedOsmText typing for verbatim OSM snippets
 *   - AreaSummaryRequest refs-only request contract
 *   - AreaSummaryEvidencePacket (parcel/zoning/spatial/osm/env/
 *     valuation/demographics + evidence + hash)
 *   - EvidenceRow claim-to-source mapping with Tier badges
 *   - AreaSummaryResult Facts/Interpretation/Unavailable envelope
 *   - AreaSummaryCacheDoc cache shape + citation validation union
 *
 * ARCHITECTURE ROLE:
 *   Shared by the server-side EvidencePack assembler, the
 *   POST /api/gemini areaSummary route, and the Area Summary UI
 *   panel. Imports solar/air/valuation contracts from ./environmental
 *   and ./spatial; never re-declares them.
 *
 * KEY ELEMENTS:
 *   - UntrustedOsmText, DemographicsWardRecord
 *   - AreaSummaryRequest, AreaSummaryEvidencePacket
 *   - EvidenceRow, AreaSummaryResult
 *   - AreaSummaryCacheDoc, ValidatedSummary, CitationValidationError,
 *     CitationValidationResult
 *
 * DEPENDENCIES:
 *   - ./environmental (EvidenceTier, SolarPotentialResult,
 *     SolarUnavailable, AirQualityResult)
 *   - ./spatial (ValuationMatrixResult, Wgs84Coord)
 *   - No runtime deps (pure types)
 *
 * DATA FLOW:
 *   Input:
 *     Server-assembled dossier keyed by parcelId/center: parcel,
 *     zoning, spatial analysis, OSM, env results, valuation matrix,
 *     demographics ward.
 *   Output:
 *     Typed packet + hash feeding deterministically pinned AI
 *     responses with an evidence table and batch-unavailable list.
 *
 * CHANGE NOTES:
 *   - evidenceHash is server-owned (Q3); clients never craft it
 *   - OSM verbatim strings stay typed untrusted, sanitised at
 *     prompt construction
 *   - Facts vs Interpretation split enforced by the result shape
 *   - demographics is summary fuel only (StatsSA Census)
 *   - Area Summary contracts split out of ./environmental (types split)
 *
 * AI AGENT NOTES:
 *   - Import required types here; do not duplicate them in components
 *   - Never hardcode CoCT rates; reference ValuationMatrixResult
 *   - Keep the Tier vocabulary (0/1/2) aligned with the AGENTS.md
 *     evidence ladder
 * ============================================================
 */
import type {
  AirQualityResult,
  EvidenceTier,
  SolarPotentialResult,
  SolarUnavailable,
} from './environmental';
import type { ValuationMatrixResult, Wgs84Coord } from './spatial';

export interface UntrustedOsmText {
  value: string;
  untrusted: true;
}

/**
 * Demographics ward record from StatsSA Census (Tier-1).
 * Provenance explicitly distinguishes verified ward matches
 * ('stats-sa-census-ward') from metropolitan benchmark fallbacks
 * ('stats-sa-census-metro-fallback').
 * Only summary fuel — no dedicated UI section this phase.
 */
export type DemographicsProvenanceSource =
  | 'stats-sa-census-ward'
  | 'stats-sa-census-metro-fallback';

export type DemographicsMatchStatus = 'verified-ward' | 'metro-fallback';

export type DemographicsMatchMethod = 'point-in-polygon' | 'ward-name' | 'metro-fallback';

export type WardGeometrySource = 'postgresql-postgis' | 'azure-blob' | 'local-ward-dataset';

export interface DemographicsWardRecord {
  wardCode: string;
  wardName: string;
  population: number;
  populationDensityPerKm2: number;
  averageHouseholdSize: number;
  medianAge?: number;
  employmentRate?: number;
  censusYear: number;
  attribution: string;        // 'StatsSA Census 2022'
  role: 'summary-fuel';
  matchStatus?: DemographicsMatchStatus;
  matchMethod?: DemographicsMatchMethod;
  provenanceSource?: DemographicsProvenanceSource;
  geometrySource?: WardGeometrySource;
  degradedProvenance?: boolean;
  degradedReason?: string;
  unavailable?: string;       // set when ward data unavailable
}

/**
 * Server-derive evidence pack request (client sends references, server builds pack).
 * Eliminates client-authored evidence laundering surface.
 */
export interface AreaSummaryRequest {
  center: Wgs84Coord;                    // parcel/geometry centroid [lon,lat] EPSG:4326
  erfNumber?: string;                    // optional CoCT erf identifier
  parcelRef?: string;                    // alternative parcel identifier
  include?: ('parcel' | 'zoning' | 'osm' | 'environmental' | 'valuation' | 'demographics')[];
}

export interface AreaSummaryEvidencePacket {
  parcel: Record<string, unknown>;
  zoning: Record<string, unknown>;
  spatialAnalysis: Record<string, unknown>;
  osm: { amenities: unknown[]; notes: UntrustedOsmText[] };
  environmental: {
    solar: SolarPotentialResult | SolarUnavailable | null;
    airQuality: AirQualityResult | null;
  };
  valuation: ValuationMatrixResult;
  demographics: DemographicsWardRecord | null;
  evidence: Array<{ id: string; tier: EvidenceTier; source: string }>;
  evidenceHash: string;
}

export interface EvidenceRow {
  claim: string;
  tier: EvidenceTier;
  sourceId: string | null;
  tag: string;
}

/**
 * Firestore cache document shape (tenant-scoped per (tenantId, parcelRef)).
 */
export interface AreaSummaryCacheDoc {
  tenantId: string;
  parcelRef: string;
  evidenceHash: string;              // SHA-256 of canonical pack
  evidencePacket: AreaSummaryEvidencePacket;
  summary: AreaSummaryResult;
  createdAt: string;                 // ISO 8601
  classFreshness: Record<string, string>; // per-class ISO timestamps
  accessCount: number;
}

/**
 * Citation validator result: either valid or rejected with quarantine details.
 */
export interface ValidatedSummary {
  valid: true;
  facts: string;
  interpretation: string;
  unavailable: string[];
  evidenceTable: EvidenceRow[];
}

export interface CitationValidationError {
  valid: false;
  error: 'unknown-evidence-id' | 'malformed-evidence-table' | 'schema-violation';
  offendingRow?: EvidenceRow;
  message: string;
  retryPrompt?: string;              // one corrective retry prompt for Gemini
}

export type CitationValidationResult = ValidatedSummary | CitationValidationError;

export interface AreaSummaryResult {
  facts: string;
  interpretation: string;
  unavailable: string[];
  evidenceTable: EvidenceRow[];
  evidenceHash: string;
  model: string;
  generatedAt: string;
  badges: Array<'partial' | 'budget-limited' | 'general-knowledge'>;
}