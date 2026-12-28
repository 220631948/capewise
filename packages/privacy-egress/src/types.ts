/**
 * ============================================================
 * FILE: packages/privacy-egress/src/types.ts
 * PURPOSE:
 *   Pure-TypeScript type definitions for the @capewise/privacy-egress
 *   allowlist egress gateway, DTO projectors, free-text PII redactor,
 *   and redacted server-side audit logging contracts.
 *
 * RESPONSIBILITIES:
 *   - Define structural GeoJSON types with zero external package dependencies
 *   - Define AuditRedactionEvent, PrivacyAuditLogger, and ProjectionOptions
 *   - Define allowlisted LLM prompt DTOs (PlannerPromptInput, GisAnalysisPromptInput)
 *   - Define allowlisted MCP tool response schemas for all 6 CapeWise MCP tools
 *
 * ARCHITECTURE ROLE:
 *   Canonical type contract layer inside @capewise/privacy-egress, consumed by
 *   src/agent-core/, src/mcp/, and functions/src/.
 *
 * KEY ELEMENTS:
 *   - AuditRedactionEvent, PrivacyAuditLogger, ProjectionOptions, ProjectionResult
 *   - GeoJsonGeometry, AllowedParcelFeature, AllowedParcelFeatureCollection
 *   - PlannerPromptInput, GisAnalysisPromptInput, LlmGenerateContentFn
 *   - McpToolName, AllowedPropertyDossier
 *
 * DEPENDENCIES:
 *   - none (pure TypeScript)
 *
 * DATA FLOW:
 *   Input:  Compile-time type graph only.
 *   Output: Strict allowlist DTO interfaces for projectors, gateways, and serializers.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial pure-TS contract definitions for fail-closed egress.
 *
 * AI AGENT NOTES:
 *   - Never import Express, Firebase, React, or any third-party framework here.
 *   - Keep every DTO strictly allowlisted; unknown properties are dropped by default.
 * ============================================================
 */

export interface AuditRedactionEvent {
  event: 'privacy_egress_fields_stripped';
  surface: string;
  schema: string;
  strippedFields: string[];
  traceId?: string;
  timestamp: string;
}

export type PrivacyAuditLogger = (event: AuditRedactionEvent) => void;

export interface ProjectionOptions {
  surface?: string;
  traceId?: string;
  auditLogger?: PrivacyAuditLogger;
}

export interface ProjectionResult<T> {
  data: T;
  strippedFields: string[];
}

export interface GeoJsonGeometry {
  type: string;
  coordinates?: unknown;
  geometries?: GeoJsonGeometry[];
  bbox?: number[];
}

export interface AllowedParcelFeature {
  type: 'Feature';
  id?: string | number;
  bbox?: number[];
  geometry: GeoJsonGeometry | null;
  properties: Record<string, unknown> | null;
}

export interface AllowedParcelFeatureCollection {
  type: 'FeatureCollection';
  bbox?: number[];
  features: AllowedParcelFeature[];
}

export interface PlannerPromptInput {
  query: string;
  center?: [number, number];
  radiusMeters?: number;
  erfNo?: string;
  suburb?: string;
}

export interface GisAnalysisPromptInput {
  query: string;
  phase?: string;
}

export type LlmGenerateContentFn<TOptions = unknown> = (
  prompt: string,
  options?: TOptions
) => Promise<string | undefined>;

export interface LlmEgressGatewayOptions {
  surface?: string;
  auditLogger?: PrivacyAuditLogger;
}

export interface LlmGatewayCallResult {
  text: string | undefined;
  sanitizedPrompt: string;
  strippedFields: string[];
  piiRedactions: string[];
}

export type McpToolName =
  | 'search_parcels'
  | 'get_property_dossier'
  | 'compute_zoning_envelope'
  | 'calculate_municipal_rates'
  | 'query_overpass_transit'
  | 'get_satellite_ndvi';

export interface AllowedAgentToolContentText {
  type: 'text';
  text: string;
}

export interface AllowedAgentToolContentJson {
  type: 'json';
  data: unknown;
}

export type AllowedAgentToolContent =
  | AllowedAgentToolContentText
  | AllowedAgentToolContentJson;

export interface AllowedAgentToolResult<TEvidence = unknown> {
  content: AllowedAgentToolContent[];
  evidence: TEvidence[];
  annotations?: Record<string, unknown>;
}
