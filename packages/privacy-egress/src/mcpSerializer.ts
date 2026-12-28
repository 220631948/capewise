/**
 * ============================================================
 * FILE: packages/privacy-egress/src/mcpSerializer.ts
 * PURPOSE:
 *   Centralized fail-closed allowlist response serializer for all six
 *   CapeWise outbound MCP tools. Strips actor/identity metadata (actor,
 *   userId, tenantId, role, sessionId) and unknown fields before JSON
 *   serialization, and emits redacted audit logs on unexpected fields.
 *
 * RESPONSIBILITIES:
 *   - Enforce explicit allowlist response schemas for:
 *     1. search_parcels
 *     2. get_property_dossier
 *     3. compute_zoning_envelope
 *     4. calculate_municipal_rates
 *     5. query_overpass_transit
 *     6. get_satellite_ndvi
 *   - Project get_property_dossier through projectPropertyDossier
 *   - Guarantee backward compatibility for all documented spatial, zoning,
 *     valuation, transit, and NDVI fields
 *   - Emit redacted server-side audit logs when unexpected fields are stripped
 *
 * ARCHITECTURE ROLE:
 *   Single outbound serialization boundary for src/mcp/capewiseMcpServer.ts,
 *   replacing raw JSON.stringify calls across all six MCP tool handlers.
 *
 * KEY ELEMENTS:
 *   - projectMcpToolResponse(toolName, rawPayload, options?)
 *   - serializeMcpToolResponse(toolName, rawPayload, options?)
 *
 * DEPENDENCIES:
 *   - ./auditLog.js (emitPrivacyAuditEvent)
 *   - ./projectors.js (projectPropertyDossier, projectTransitSummary, projectEarthObservationSummary)
 *   - ./redactor.js (redactFreeTextPii)
 *   - ./types.js (McpToolName, ProjectionOptions, ProjectionResult)
 *
 * DATA FLOW:
 *   Input:  McpToolName + raw tool response object
 *   Output: Pretty-printed JSON string containing only allowlisted fields
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial centralized MCP allowlist serializer removing
 *     actorLabel and all identity fields from MCP responses.
 *
 * AI AGENT NOTES:
 *   - Never add actor, actorLabel, userId, tenantId, role, or sessionId to
 *     any MCP allowlist schema.
 * ============================================================
 */

import { emitPrivacyAuditEvent } from './auditLog.js';
import {
  projectEarthObservationSummary,
  projectPropertyDossier,
  projectTransitSummary,
} from './projectors.js';
import { redactFreeTextPii } from './redactor.js';
import type { McpToolName, ProjectionOptions, ProjectionResult } from './types.js';

const ALLOWED_SEARCH_PARCEL_ITEM_KEYS = new Set([
  'id',
  'objectId',
  'erfNumber',
  'suburb',
  'allotmentArea',
  'municipality',
  'address',
  'zoningCode',
  'zoningDescription',
  'valuationZar',
  'coordinates',
  'extentM2',
  'provenance',
]);

const ALLOWED_ZONING_SETBACK_KEYS = new Set([
  'street',
  'streetMeters',
  'commonBoundary',
  'commonBoundaryMeters',
  'rear',
  'rearMeters',
]);

const ALLOWED_FILL_EXTRUSION_KEYS = new Set([
  'heightMeters',
  'baseHeightMeters',
  'color',
  'opacity',
  'edgeColor',
]);

const ALLOWED_ZONING_ENVELOPE_KEYS = new Set([
  'zoningCode',
  'zoningName',
  'baseZone',
  'schemeName',
  'parcelAreaM2',
  'maxPermissibleHeightMeters',
  'maxPermissibleHeightRoofMeters',
  'floorFactor',
  'uncappedGfaM2',
  'gfaM2',
  'isFloorSpaceCapped',
  'maxFloorSpaceCapM2',
  'maxCoveragePercent',
  'maxCoverageFootprintM2',
  'estimatedStoreys',
  'setbacks',
  'erfNumber',
  'fillExtrusion',
  'statutoryDisclaimer',
]);

const ALLOWED_RATES_KEYS = new Set([
  'valuationZar',
  'taxableValueZar',
  'exemptValueZar',
  'monthlyPropertyRatesZar',
  'pensionerRebateApplied',
  'pensionerRebateZar',
  'monthlyWaterBaseZar',
  'monthlyElectricityBaseZar',
  'monthlyRefuseBaseZar',
  'totalMonthlyUtilityEstimateZar',
  'isCommercial',
  'rateFactorApplied',
  'valuationBand',
  'valuationTier',
  'fiscalYear',
  'statutoryDisclaimer',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizePrimitiveOrArray(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactFreeTextPii(value).text;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizePrimitiveOrArray(item));
  }
  return undefined;
}

function pickKeys(
  raw: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  prefix: string,
  strippedFields: string[]
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!allowed.has(key)) {
      strippedFields.push(prefix ? `${prefix}.${key}` : key);
      continue;
    }
    if (value !== undefined) {
      const sanitized = sanitizePrimitiveOrArray(value);
      out[key] = sanitized !== undefined ? sanitized : value;
    }
  }
  return out;
}

function recordExtraTopKeys(
  raw: Record<string, unknown>,
  allowed: ReadonlySet<string>,
  strippedFields: string[]
): void {
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) {
      strippedFields.push(key);
    }
  }
}

/**
 * Projects an MCP tool response object through its tool-specific allowlist DTO.
 */
export function projectMcpToolResponse(
  toolName: McpToolName,
  rawPayload: Record<string, unknown>,
  options: ProjectionOptions = {}
): ProjectionResult<Record<string, unknown>> {
  const strippedFields: string[] = [];
  let projected: Record<string, unknown>;

  switch (toolName) {
    case 'search_parcels': {
      const allowedTop = new Set(['success', 'query', 'lookupDurationMs', 'matchCount', 'parcels']);
      recordExtraTopKeys(rawPayload, allowedTop, strippedFields);
      const rawParcels = Array.isArray(rawPayload.parcels) ? rawPayload.parcels : [];
      projected = {
        success: Boolean(rawPayload.success),
        query: typeof rawPayload.query === 'string' ? redactFreeTextPii(rawPayload.query).text : '',
        lookupDurationMs:
          typeof rawPayload.lookupDurationMs === 'number' ? rawPayload.lookupDurationMs : 0,
        matchCount: typeof rawPayload.matchCount === 'number' ? rawPayload.matchCount : 0,
        parcels: rawParcels
          .filter(isPlainObject)
          .map((parcel, idx) =>
            pickKeys(parcel, ALLOWED_SEARCH_PARCEL_ITEM_KEYS, `parcels[${idx}]`, strippedFields)
          ),
      };
      break;
    }

    case 'get_property_dossier': {
      const allowedTop = new Set(['success', 'dossier']);
      recordExtraTopKeys(rawPayload, allowedTop, strippedFields);
      const dossierRes = projectPropertyDossier(rawPayload.dossier);
      for (const f of dossierRes.strippedFields) {
        strippedFields.push(f);
      }
      projected = {
        success: Boolean(rawPayload.success),
        dossier: dossierRes.data,
      };
      break;
    }

    case 'compute_zoning_envelope': {
      const allowedTop = new Set(['success', 'zoningEnvelope']);
      recordExtraTopKeys(rawPayload, allowedTop, strippedFields);
      const rawEnv = isPlainObject(rawPayload.zoningEnvelope) ? rawPayload.zoningEnvelope : {};
      const envOut = pickKeys(rawEnv, ALLOWED_ZONING_ENVELOPE_KEYS, 'zoningEnvelope', strippedFields);
      if (isPlainObject(rawEnv.setbacks)) {
        envOut.setbacks = pickKeys(
          rawEnv.setbacks,
          ALLOWED_ZONING_SETBACK_KEYS,
          'zoningEnvelope.setbacks',
          strippedFields
        );
      }
      if (isPlainObject(rawEnv.fillExtrusion)) {
        envOut.fillExtrusion = pickKeys(
          rawEnv.fillExtrusion,
          ALLOWED_FILL_EXTRUSION_KEYS,
          'zoningEnvelope.fillExtrusion',
          strippedFields
        );
      }
      projected = {
        success: Boolean(rawPayload.success),
        zoningEnvelope: envOut,
      };
      break;
    }

    case 'calculate_municipal_rates': {
      const allowedTop = new Set(['success', 'rates']);
      recordExtraTopKeys(rawPayload, allowedTop, strippedFields);
      const rawRates = isPlainObject(rawPayload.rates) ? rawPayload.rates : {};
      projected = {
        success: Boolean(rawPayload.success),
        rates: pickKeys(rawRates, ALLOWED_RATES_KEYS, 'rates', strippedFields),
      };
      break;
    }

    case 'query_overpass_transit': {
      const allowedTop = new Set(['success', 'transitSummary', 'lifecycleState', 'attribution']);
      recordExtraTopKeys(rawPayload, allowedTop, strippedFields);
      projected = {
        success: Boolean(rawPayload.success),
        transitSummary: projectTransitSummary(
          rawPayload.transitSummary,
          'transitSummary',
          strippedFields
        ),
        lifecycleState: sanitizePrimitiveOrArray(rawPayload.lifecycleState),
        ...(rawPayload.attribution !== undefined
          ? { attribution: sanitizePrimitiveOrArray(rawPayload.attribution) }
          : {}),
      };
      break;
    }

    case 'get_satellite_ndvi': {
      const allowedTop = new Set(['success', 'earthObservation', 'lifecycleState', 'attribution']);
      recordExtraTopKeys(rawPayload, allowedTop, strippedFields);
      projected = {
        success: Boolean(rawPayload.success),
        earthObservation: projectEarthObservationSummary(
          rawPayload.earthObservation,
          'earthObservation',
          strippedFields
        ),
        lifecycleState: sanitizePrimitiveOrArray(rawPayload.lifecycleState),
        attribution:
          rawPayload.attribution !== undefined
            ? sanitizePrimitiveOrArray(rawPayload.attribution)
            : null,
      };
      break;
    }
  }

  if (strippedFields.length > 0) {
    emitPrivacyAuditEvent(
      {
        surface: options.surface ?? `mcp:${toolName}`,
        schema: `McpResponse:${toolName}`,
        strippedFields,
        traceId: options.traceId,
      },
      options.auditLogger
    );
  }

  return { data: projected, strippedFields };
}

/**
 * Projects and serializes an MCP tool response to formatted JSON text.
 */
export function serializeMcpToolResponse(
  toolName: McpToolName,
  rawPayload: Record<string, unknown>,
  options: ProjectionOptions = {}
): string {
  const { data } = projectMcpToolResponse(toolName, rawPayload, options);
  return JSON.stringify(data, null, 2);
}
