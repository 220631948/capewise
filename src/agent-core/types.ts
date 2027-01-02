/**
 * ============================================================
 * FILE: src/agent-core/types.ts
 * PURPOSE:
 *   Canonical contracts for the CapeWise agent-core runtime: tools,
 *   evidence items, plans, execution results, and engine dependencies.
 *   These types are shared by the deterministic planner, tool registry,
 *   and execution loop so the whole subsystem speaks one vocabulary.
 *
 * RESPONSIBILITIES:
 *   - Define CapeWiseTool (name, schema, tier, cost, auth, handler).
 *   - Define ToolResult / EvidenceItem for evidence-grounded output
 *     (Tier 0 ephemeral, Tier 1 analysis objects, Tier 2 sealed).
 *   - Define AgentPlan / AgentPlanStep / AgentStepResult / AgentRunResult
 *     for the plan -> execute -> observe -> reflect loop.
 *   - Define AgentToolContext (tenancy, auth, budget, trace) and the
 *     AgentEngineDeps injection surface used to keep agent-core
 *     standalone-buildable without server-only imports.
 *
 * ARCHITECTURE ROLE:
 *   Consumed by every module under src/agent-core (tools, planner,
 *   loop, gateway) and by the Express /api/agent/run adapter in
 *   server.ts. Intentionally free of Firebase and Express imports so the
 *   package can be extracted for Cloud Run in Phase 4.
 *
 * KEY ELEMENTS:
 *   - LngLat, EvidenceItem, ToolResult, CapeWiseTool
 *   - AgentPlanStep, AgentPlan, AgentIntent, AgentStepResult, AgentRunResult
 *   - AgentToolContext, AgentEngineDeps, AgentBadge
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon, FeatureCollection, Position)
 *
 * DATA FLOW:
 *   Input:
 *     Nothing at runtime; import-time type graph only.
 *   Output:
 *     Structural types consumed by planner, tools, loop, and server wiring.
 *
 * CHANGE NOTES:
 *   - 2026-09-06: Initial agent-core contracts matching the architecture
 *     recorded in docs/agent/agent-architecture.md and the tool inventory
 *     in docs/agent/mcp-tool-inventory.md.
 *   - 2026-09-07: Added AgentStreamEvent contracts for SSE streaming and
 *     real-time lifecycle callbacks (run_start, step_start, step_complete,
 *     evidence_captured, reasoning_token, done, error).
 *   - 2026-09-14: Added tax_udz_inquiry to AgentIntent for SARS 13quad tax planning.
 *   - 2026-12-06: Added development_precedent, heritage_status, flood_risk_check,
 *     comparable_sales, and parcel_due_diligence intents plus RunRequest.suburb
 *     for Beyond Limits Cycle 2 GeoAI queries.
 *   - 2026-12-25: Added optional AbortSignal to AgentToolContext and structured
 *     session_status event variant to AgentStreamEvent for replay/cancel parity.
 *   - 2026-12-29: Added municipal_rates_estimate to AgentIntent for CoCT
 *     municipal property rates calculations.
 *   - 2026-12-30: Added valuation_estimate, site_assembly, and parcel_comparison
 *     underwriting intents and exported AGENT_INTENTS as the canonical list.
 *   - 2026-12-30: Added development_charges_estimate, permitwise_prescreen, and
 *     parcel_potential_score Tier-0 planning intents to AGENT_INTENTS.
 *   - 2026-12-31: Added corridor_screening intent, PlannerFallbackInfo on AgentPlan,
 *     and corridor geometry fields on RunRequest.
 *
 * AI AGENT NOTES:
 *   - EPSG:4326 [lng, lat] is the only portable coordinate convention here.
 *   - Evidence discipline (D14): an answer is either grounded in
 *     EvidenceItem[] or explicitly labeled general knowledge.
 *   - costEstimate is in ZAR cents so per-tenant budgets can be summed
 *     with integers, no float drift.
 *   - Keep this file import-light: never import server/firebase modules.
 * ============================================================
 */
import type {
  Feature,
  FeatureCollection,
  MultiPolygon,
  Polygon,
  Position,
} from 'geojson';

export type LngLat = [number, number];

export type PolygonGeometry = Feature<Polygon | MultiPolygon>;

export type AgentRole =
  | 'orchestrator'
  | 'analyst'
  | 'evidence-guardian';

export const AGENT_INTENTS = [
  'parcels_in_buffer',
  'zoning_at_point',
  'valuation_lookup',
  'municipal_rates_estimate',
  'tax_udz_inquiry',
  'development_precedent',
  'heritage_status',
  'flood_risk_check',
  'comparable_sales',
  'development_pipeline',
  'grid_capacity',
  'spectral_vegetation',
  'parcel_due_diligence',
  'bylaw_rag_inquiry',
  'valuation_estimate',
  'site_assembly',
  'parcel_comparison',
  'development_charges_estimate',
  'permitwise_prescreen',
  'parcel_potential_score',
  'corridor_screening',
  'unknown',
] as const;

export type AgentIntent = (typeof AGENT_INTENTS)[number];

export type AgentBadge =
  | 'budget-limited'
  | 'partial'
  | 'general-knowledge';

export interface EvidenceItem {
  id: string;
  source: string;
  sourceUrl: string;
  toolName: string;
  capturedAt: string;
  geometryType: 'point' | 'polygon' | 'multipolygon' | 'none';
  confidence: 'high' | 'medium' | 'low';
  tier: 0 | 1 | 2;
  assertions: string[];
}

export interface ToolResult {
  content: Array<
    | { type: 'text'; text: string }
    | { type: 'json'; data: unknown }
  >;
  evidence: EvidenceItem[];
  annotations?: Record<string, unknown>;
}

export interface AgentToolContext {
  userId: string;
  tenantId: string;
  sessionId: string;
  traceId: string;
  budgetRemainingCent: number;
  signal?: AbortSignal;
}

export interface CapeWiseTool<TSchema = Record<string, unknown>> {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  tier: 'spatial' | 'planning' | 'evidence' | 'analytics';
  costEstimateCent: number;
  requiresAuth: boolean;
  egress: string[];
  handler: (
    input: TSchema,
    ctx: AgentToolContext
  ) => Promise<ToolResult> | ToolResult;
}

export interface AgentPlanStep {
  stepId: string;
  toolName: string;
  input: Record<string, unknown>;
  rationale: string;
}

export type PlannerFallbackCode =
  | 'MISSING_API_KEY'
  | 'EMPTY_RESPONSE'
  | 'INVALID_JSON'
  | 'INVALID_STEP_INPUT_JSON'
  | 'DAG_VALIDATION_FAILED'
  | 'LLM_REQUEST_FAILED';

export interface PlannerFallbackInfo {
  code: PlannerFallbackCode;
  reason: string;
  httpStatus?: number;
}

export interface AgentPlan {
  intent: AgentIntent;
  query: string;
  steps: AgentPlanStep[];
  plannerFallback?: PlannerFallbackInfo;
}

export interface AgentStepResult {
  stepId: string;
  toolName: string;
  ok: boolean;
  error?: string;
  result?: ToolResult;
}

export interface AgentRunResult {
  traceId: string;
  plan: AgentPlan;
  stepResults: AgentStepResult[];
  answer: string;
  evidence: EvidenceItem[];
  totalCostCent: number;
  converged: boolean;
  badges: AgentBadge[];
}

export interface BylawRagSearchInput {
  query: string;
  zoningCodes?: string[];
  sectionRef?: string;
  erfNumber?: string;
  suburb?: string;
  center?: LngLat;
  radiusMeters?: number;
  includeBylaws?: boolean;
  includeWorkspaceNotes?: boolean;
  limit?: number;
}

export interface BylawRagClauseHit {
  clauseCode: string;
  instrument: string;
  sectionNumber: string;
  title: string;
  zoningTags: string[];
  excerpt: string;
  sourceUrl: string;
  effectiveDate?: string;
  amendmentSource?: string;
  verificationStatus?: 'verified' | 'unverified' | 'superseded';
  score: number;
}

export interface BylawRagWorkspaceHit {
  id: string;
  recordType: 'property_note' | 'field_observation' | 'field_inspection';
  propertyId: string;
  title: string;
  excerpt: string;
  riskRating?: string | null;
  observedLandUse?: string | null;
  buildingCondition?: string | null;
  lat?: number | null;
  lng?: number | null;
  distanceMeters?: number | null;
  score: number;
  createdAt?: string | null;
}

export interface BylawRagSearchResult {
  clauses: BylawRagClauseHit[];
  workspaceRecords: BylawRagWorkspaceHit[];
  backend: 'postgres' | 'firestore-fallback';
  latencyMs: number;
}

export interface ResolvedHostAddress {
  address: string;
  family: number;
}

export type HostResolver = (
  hostname: string
) => Promise<ResolvedHostAddress | ResolvedHostAddress[]>;

export type AgentGeocoderProviderKind = 'opencage' | 'nominatim';

export interface AgentGeocoderOsmMetadata {
  placeId?: number;
  osmType: string;
  osmId: number;
  category: string;
  type: string;
  importance?: number;
}

export interface AgentGeocoderRecord {
  address: string;
  lat: number;
  lng: number;
  source: AgentGeocoderProviderKind;
  confidence?: number;
  osm: AgentGeocoderOsmMetadata;
}

export interface AgentGeocoderResponse {
  results: AgentGeocoderRecord[];
  source: AgentGeocoderProviderKind;
  providerBaseUrl: string;
}

export interface AgentGeocoderForwardInput {
  query: string;
  limit?: number;
}

export interface AgentGeocoderReverseInput {
  lat: number;
  lng: number;
}

export interface AgentGeocoderAdapter {
  forward: (
    input: AgentGeocoderForwardInput,
    ctx: AgentToolContext
  ) => Promise<AgentGeocoderResponse>;
  reverse: (
    input: AgentGeocoderReverseInput,
    ctx: AgentToolContext
  ) => Promise<AgentGeocoderResponse>;
}

export interface AreaSummaryInput {
  center: LngLat;
  erfNumber?: string;
  parcelRef?: string;
  include?: string[];
}

export interface AreaSummaryEvidenceRow {
  claim: string;
  tier: 0 | 1 | 2;
  sourceId: string | null;
  tag: string;
}

export interface AreaSummaryResult {
  facts: string;
  interpretation: string;
  unavailable: string[];
  evidenceTable: AreaSummaryEvidenceRow[];
  evidenceHash: string | null;
  model?: string;
  generatedAt?: string;
  cache?: boolean;
  fallback?: boolean;
  quarantined?: boolean;
  warning?: string;
}

export interface AgentEngineDeps {
  fetch: typeof fetch;
  now: () => Date;
  newId: () => string;
  resolveHost?: HostResolver;
  parcelLookup?: (
    input: { erfNo?: string; lngLat?: LngLat },
    ctx: AgentToolContext
  ) => Promise<Feature | FeatureCollection | null>;
  bylawRagSearch?: (
    input: BylawRagSearchInput,
    ctx: AgentToolContext
  ) => Promise<BylawRagSearchResult>;
  areaSummary?: (
    input: AreaSummaryInput,
    ctx: AgentToolContext
  ) => Promise<AreaSummaryResult>;
  geocoder?: AgentGeocoderAdapter;
}

export interface RunRequest {
  query: string;
  center?: LngLat;
  radiusMeters?: number;
  erfNo?: string;
  suburb?: string;
  corridorCoordinates?: LngLat[];
  corridorLineString?: {
    type: 'LineString';
    coordinates: LngLat[];
  };
  corridorHalfWidthMeters?: number;
}

export type AgentStreamEvent =
  | {
      type: 'run_start';
      runId: string;
      traceId: string;
      plan: AgentPlan;
      timestamp: string;
    }
  | {
      type: 'step_start';
      runId: string;
      stepId: string;
      toolName: string;
      input: unknown;
      rationale: string;
      timestamp: string;
    }
  | {
      type: 'step_complete';
      runId: string;
      stepId: string;
      toolName: string;
      ok: boolean;
      durationMs: number;
      result?: ToolResult;
      error?: string;
      evidenceCount: number;
      timestamp: string;
    }
  | {
      type: 'evidence_captured';
      runId: string;
      stepId: string;
      evidence: EvidenceItem;
      timestamp: string;
    }
  | {
      type: 'reasoning_token';
      runId: string;
      token: string;
      timestamp: string;
    }
  | {
      type: 'done';
      runId: string;
      result: AgentRunResult;
      timestamp: string;
    }
  | {
      type: 'error';
      runId: string;
      message: string;
      code?: string;
      timestamp: string;
    }
  | {
      type: 'session_status';
      runId: string;
      status: 'completed' | 'canceled' | 'errored' | 'not_found';
      replayedCount: number;
      totalEvents: number;
      message: string;
      code?: string;
      timestamp: string;
    };

export type AgentStreamCallback = (
  event: AgentStreamEvent
) => void | Promise<void>;

export type { Feature, FeatureCollection, MultiPolygon, Polygon, Position };