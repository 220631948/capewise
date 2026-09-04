/**
 * ============================================================
 * FILE: src/types/evidence-model.ts
 * PURPOSE:
 *   Standardised evidence model for all spatial calculations,
 *   valuation computations, zoning determinations, and policy
 *   decisions across CapeWise. Every numeric result (rate, buffer
 *   distance, suitability score, risk index) is traced back to a
 *   canonical Evidence record stored in Firestore under
 *   `evidence/{evidenceId}`. The evidence model enforces provenance,
 *   versioning, and auditability so that any result can be
 *   independently verified — critical for municipal compliance and
 *   tenant-data isolation.
 *
 * RESPONSIBILITIES:
 *   -Define the canonical Evidence schema (id, query, inputs,
 *     outputs, provenance, version, tenantId, timestamps)
 *   -Enumerate EvidenceOrigin enum (spatialService, valuationService,
 *     zoningService, admin, user, api) so every traceable fact
 *     carries an origin tag
 *   -Provide typed helper functions to create, retrieve, and
 *     update evidence records
 *   -Enforce tenantId isolation: evidence records are scoped to the
 *     tenantId that generated them; super_admin can cross-tenant;
 *     tenant_admin and standard_user are confined to their own
 *     tenantId
 *   -Enable searchable facets: origin, propertyId, calculationDate,
 *     resultType for the data observatory (Feature 10)
 *
 * ARCHITECTURE ROLE:
 *   Imported by all service-layer modules (SpatialComputationService,
 *   ValuationService, ZoningService) after every calculation. The
 *   resulting evidence record is written to Firestore alongside the
 *   property record it concerns. The data observatory (Feature 10)
 *   queries this collection for faceted browsing and audit trails.
 *
 * KEY ELEMENTS:
 *   - EvidenceOrigin enum: spatialService | valuationService |
     zoningService | admin | user | api
 *   - EvidenceResultType enum: rate | buffer | suitability | risk |
     zoning | classification
 *   - Evidence schema interface with id, query, inputs, outputs,
 *     provenance, version, tenantId, timestamps
 *   - createEvidence() factory function
 *   - tenant-scope guard in Firestore security rules (refer to
 *     AGENTS.md §3)
 *
 * DEPENDENCIES:
 *   - src/types/spatial (Wgs84Coord, ZoningCode, MunicipalValuationBand)
 *   - src/types/dataset-registry (DatasetMetadata)
 *
 * DATA FLOW:
 *   Input:
 *     Calculation inputs (coordinates, valuation band, zoning code,
 *     buffer distance, etc.) from service logic
   Output:
     Evidence record written to Firestore `evidence/{id}` collection,
     indexed for faceted search by origin, propertyId, resultType,
     calculationDate. Read path: evidence collection queries with
     tenantId filter per AGENTS.md §3.
 *
 * CHANGE NOTES:
 *   - 2026-08-27: Initial evidence model extraction from existing
 *     spatial service and valuation service output logs.
 *   - 2026-08-27: Origin enum and resultType enum added for
 *     universal traceability.
 *   - 2026-08-27: TenantId field added per AGENTS.md §3 tenancy
 *     invariant — every evidence record must carry the generating
 *     user's tenantId.
 *   - 2026-08-27: Version field added for schema evolution; default
 *     "1.0.0" — increment on interface changes.
 *
 * AI AGENT NOTES:
 *   - After every spatial, valuation, or zoning computation in a
 *     service, call `createEvidence()` to persist the trace record.
 *   - The `tenantId` field MUST match the authenticated user's
 *     tenantId from Firebase custom claims (AGENTS.md §3). Do NOT
 *     omit or hard-code this field.
 *   - `origin` should reflect the actual service/module that produced
 *     the result — e.g. `EvidenceOrigin.spatialService` for buffer
 *     distances, `EvidenceOrigin.valuationService` for rate
 *     calculations.
 *   - `resultType` should use the enum values: "rate", "buffer",
 *     "suitability", "risk", "zoning", "classification". Do not
 *     invent new resultType strings.
 *   - `inputs` and `outputs` are free-form records but must include
 *     at minimum the propertyId and the primary numeric result value
 *     under a `resultValue` key so that the observatory can index
 *     them.
 *   - Evidence records are never deleted — they are only ever
 *     superseded (a new evidence record with a higher `version` may
 *     replace an older one for the same propertyId + resultType
 *     combination, with the old one retained bi-temporally).
 * ============================================================
 */

export enum EvidenceOrigin {
  SpatialService = "spatialService",
  ValuationService = "valuationService",
  ZoningService = "zoningService",
  Admin = "admin",
  User = "user",
  Api = "api",
}

export enum EvidenceResultType {
  Rate = "rate",
  Buffer = "buffer",
  Suitability = "suitability",
  Risk = "risk",
  Zoning = "zoning",
  Classification = "classification",
}

export interface EvidenceInput {
  propertyId: string;
  // Additional free-form keys for calculation-specific inputs.
  [key: string]: unknown;
}

export interface EvidenceOutput {
  propertyId: string;
  resultValue: number;
  // Additional free-form keys for result-specific metadata.
  [key: string]: unknown;
}

export interface Evidence {
  id: string;
  query: string; // Human-readable description of what was calculated
  inputs: EvidenceInput;
  outputs: EvidenceOutput;
  origin: EvidenceOrigin;
  resultType: EvidenceResultType;
  provenance: "firestore" | "postgres" | "turf" | "google-geocode" | "coct-api" | "custom";
  version: string; // "1.0.0" — increment on schema change
  tenantId: string; // Firebase custom claim — enforces AGENTS.md §3 isolation
  createdAt: string; // ISO 8601 timestamp
  updatedAt: string; // ISO 8601 timestamp (same as createdAt on insert)
}

export const createEvidence = (
  params: {
    query: string;
    inputs: EvidenceInput;
    outputs: EvidenceOutput;
    origin: EvidenceOrigin;
    resultType: EvidenceResultType;
    provenance: Evidence["provenance"];
    tenantId: string;
  }
): Evidence => {
  const now = new Date().toISOString();
  return {
    id: `${params.origin}-${params.resultType}-${Date.now()}`,
    query: params.query,
    inputs: params.inputs,
    outputs: params.outputs,
    origin: params.origin,
    resultType: params.resultType,
    provenance: params.provenance,
    version: "1.0.0",
    tenantId: params.tenantId,
    createdAt: now,
    updatedAt: now,
  };
};