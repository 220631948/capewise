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

export type AgentIntent =
  | 'parcels_in_buffer'
  | 'zoning_at_point'
  | 'valuation_lookup'
  | 'tax_udz_inquiry'
  | 'development_precedent'
  | 'heritage_status'
  | 'flood_risk_check'
  | 'comparable_sales'
  | 'parcel_due_diligence'
  | 'unknown';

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

export interface AgentPlan {
  intent: AgentIntent;
  query: string;
  steps: AgentPlanStep[];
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

export interface AgentPlaceRecord {
  id: string;
  name: string;
  category: string;
  primaryType?: string;
  types?: string[];
  formattedAddress?: string;
  location: LngLat;
  straightLineDistanceMeters: number;
  routeDistanceMeters: number | null;
  routeDurationMinutes: number | null;
  routeUnavailableReason?: string;
  rating?: number;
  userRatingCount?: number;
  websiteUri?: string;
  regularOpeningHours?: {
    openNow?: boolean;
    weekdayDescriptions?: string[];
  };
  source: 'google-places' | 'osm' | 'fixture';
  tier: 'provider' | 1;
  fetchedAt: string;
}

export interface AgentPlacesLookupInput {
  center: LngLat;
  radiusMeters: number;
  parcelId?: string;
  categories?: string[];
  maxResultCount?: number;
}

export interface AgentPlacesLookupResult {
  status: 'available' | 'unavailable';
  places: AgentPlaceRecord[];
  provider?: 'google-places' | 'osm' | 'hybrid' | 'fixture';
  cached?: boolean;
  fetchedAt?: string;
  reason?: string;
  error?: string;
}

export interface AgentAirQualityLookupInput {
  center: LngLat;
}

export interface AgentAirQualityLookupResult {
  status: 'available' | 'unavailable';
  center: LngLat;
  current?: {
    timestamp?: string;
    usAqi?: number | null;
    pm25?: number | null;
    pm10?: number | null;
    no2?: number | null;
    o3?: number | null;
    so2?: number | null;
    co?: number | null;
    dominantPollutant?: string | null;
    role?: string;
    attribution?: string;
  } | null;
  measured?: {
    stationId?: string | number;
    stationName?: string;
    distanceKm?: number;
    coordinates?: LngLat;
    measuredAt?: string;
    parameters?: Record<string, number | undefined>;
    unit?: string;
    attribution?: string;
    role?: string;
  } | null;
  historicalStations?: unknown[];
  historicalNote?: string;
  evidenceBadge?: {
    tier: 0 | 1 | 2;
    label: string;
    source: string;
  };
  retrievedAt?: string;
  warnings?: string[];
  reason?: string;
  provider?: string;
  message?: string;
}

export interface AgentSolarLookupInput {
  center: LngLat;
  radiusMeters?: number;
}

export interface AgentSolarLookupResult {
  status: 'available' | 'unavailable';
  center: LngLat;
  provider?: string;
  reason?: string;
  message?: string;
  retrievedAt?: string;
  solarPotential?: {
    maxArrayPanelsCount?: number;
    maxArrayAreaMeters2?: number;
    maxSunshineHoursPerYear?: number;
    carbonOffsetFactorKgPerMwh?: number;
    [key: string]: unknown;
  };
  payload?: Record<string, unknown>;
}

export interface AgentAreaSummaryLookupInput {
  center: LngLat;
  erfNumber?: string;
  parcelRef?: string;
  include?: string[];
}

export interface AgentAreaSummaryLookupResult {
  status: 'available' | 'unavailable';
  fallback?: boolean;
  quarantined?: boolean;
  warning?: string;
  facts?: string;
  interpretation?: string;
  unavailable?: string[];
  evidenceTable?: Array<{
    claim: string;
    tier: 0 | 1 | 2;
    sourceId: string | null;
    tag: string;
  }>;
  evidenceHash?: string | null;
  model?: string;
  generatedAt?: string;
  cache?: boolean;
  reason?: string;
  error?: string;
}

export interface AgentEngineDeps {
  fetch: typeof fetch;
  now: () => Date;
  newId: () => string;
  parcelLookup?: (
    input: { erfNo?: string; lngLat?: LngLat },
    ctx: AgentToolContext
  ) => Promise<Feature | FeatureCollection | null>;
  placesLookup?: (
    input: AgentPlacesLookupInput,
    ctx: AgentToolContext
  ) => Promise<AgentPlacesLookupResult>;
  airQualityLookup?: (
    input: AgentAirQualityLookupInput,
    ctx: AgentToolContext
  ) => Promise<AgentAirQualityLookupResult>;
  solarLookup?: (
    input: AgentSolarLookupInput,
    ctx: AgentToolContext
  ) => Promise<AgentSolarLookupResult>;
  areaSummaryLookup?: (
    input: AgentAreaSummaryLookupInput,
    ctx: AgentToolContext
  ) => Promise<AgentAreaSummaryLookupResult>;
}

export interface RunRequest {
  query: string;
  center?: LngLat;
  radiusMeters?: number;
  erfNo?: string;
  suburb?: string;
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