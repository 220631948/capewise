/**
 * ============================================================
 * FILE: packages/privacy-egress/src/projectors.ts
 * PURPOSE:
 *   Fail-closed allowlist DTO projectors for parcel GeoJSON features,
 *   AgentEngine step outputs, and PropertySpatialDossier payloads.
 *   Any field not explicitly listed in the approved schema is dropped by
 *   default and reported via redacted server-side audit logs.
 *
 * RESPONSIBILITIES:
 *   - Project GeoJSON Feature and FeatureCollection parcel payloads through
 *     ALLOWED_PARCEL_PROPERTY_KEYS (dropping unknown/owner/contact columns)
 *   - Project AgentEngine ToolResult payloads at the step output boundary
 *   - Project PropertySpatialDossier outputs through an explicit safe schema
 *     preserving all documented spatial, zoning, valuation, environmental,
 *     transit, NDVI, and provenance fields
 *   - Emit redacted audit logs whenever unexpected fields are stripped
 *
 * ARCHITECTURE ROLE:
 *   Core fail-closed allowlist projection engine shared by
 *   src/agent-core/tools/parcelLookup.ts, src/agent-core/loop.ts, and
 *   src/mcp/capewiseMcpServer.ts (via mcpSerializer.ts).
 *
 * KEY ELEMENTS:
 *   - ALLOWED_PARCEL_PROPERTY_KEYS
 *   - projectParcelFeature(), projectParcelFeatureCollection(), projectParcelPayload()
 *   - projectAgentToolResult()
 *   - projectPropertyDossier(), projectTransitSummary(), projectEarthObservationSummary()
 *
 * DEPENDENCIES:
 *   - ./auditLog.js (emitPrivacyAuditEvent)
 *   - ./redactor.js (redactFreeTextPii)
 *   - ./types.js (AllowedParcelFeature, AllowedParcelFeatureCollection, ProjectionOptions, etc.)
 *
 * DATA FLOW:
 *   Input:  Raw parcel feature, FeatureCollection, ToolResult, or PropertySpatialDossier
 *   Output: ProjectionResult<T> containing only allowlisted fields + strippedFields list
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial fail-closed allowlist projectors replacing denylist patterns.
 *
 * AI AGENT NOTES:
 *   - Fail closed: unknown upstream fields must NEVER pass through.
 *   - Preserve all documented spatial, zoning, valuation, transit, and NDVI fields.
 * ============================================================
 */

import { emitPrivacyAuditEvent } from './auditLog.js';
import { redactFreeTextPii } from './redactor.js';
import type {
  AllowedAgentToolContent,
  AllowedAgentToolResult,
  AllowedParcelFeature,
  AllowedParcelFeatureCollection,
  GeoJsonGeometry,
  ProjectionOptions,
  ProjectionResult,
} from './types.js';

/**
 * Explicit allowlist of approved spatial, cadastral, zoning, and municipal
 * valuation property keys permitted to leave parcel lookup and agent boundaries.
 */
export const ALLOWED_PARCEL_PROPERTY_KEYS: ReadonlySet<string> = new Set([
  // CoCT ArcGIS FeatureServer / Property layer canonical columns
  'OBJECTID',
  'SL_LAND_PRCL_KEY',
  'SG26_CODE',
  'PRTY_NMBR',
  'TAG_VALUE',
  'ZONING',
  'STR_NAME',
  'ADRS_STRT_NAME',
  'ADR_NO',
  'ADR_NO_SFX',
  'OFC_SBRB_NAME',
  'Town_name',
  'MUNICNAME',
  'WARD_NAME',
  'LU_LGL_STS_DSCR',
  'Shape__Area',
  'Shape__Length',
  'VALUATION',
  // Normalized CapeWise parcel attributes
  'id',
  'objectId',
  'erfNumber',
  'erfNo',
  'sg26Code',
  'suburb',
  'allotmentArea',
  'municipality',
  'address',
  'ward',
  'zoningCode',
  'zoningDescription',
  'zoning',
  'valuationZar',
  'extentM2',
  'areaSqm',
  'areaM2',
  'provenance',
  'coordinates',
  'center',
  'bbox',
  // Spatial buffer / geometry metadata
  'radiusMeters',
  'bufferAreaSqm',
  'unit',
]);

const FORBIDDEN_IDENTITY_KEYS: ReadonlySet<string> = new Set([
  'actor',
  'actorLabel',
  'userId',
  'ownerUid',
  'uid',
  'tenantId',
  'role',
  'sessionId',
  'owner',
  'ownerName',
  'ownerType',
  'ownershipCategory',
  'idNumber',
  'owner_id',
  'owner_email',
  'ownerEmail',
  'ownerPhone',
  'ownerContact',
  'email',
  'phone',
  'phoneNumber',
  'titleDeedNumber',
  'bondAmount',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    return redactFreeTextPii(value).text;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item));
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = sanitizeValue(v);
      }
    }
    return out;
  }
  return undefined;
}

function projectGeometry(raw: unknown): GeoJsonGeometry | null {
  if (!isPlainObject(raw) || typeof raw.type !== 'string') {
    return null;
  }
  const geometry: GeoJsonGeometry = { type: raw.type };
  if ('coordinates' in raw && raw.coordinates !== undefined) {
    geometry.coordinates = raw.coordinates;
  }
  if (Array.isArray(raw.geometries)) {
    geometry.geometries = raw.geometries
      .map((g) => projectGeometry(g))
      .filter((g): g is GeoJsonGeometry => g !== null);
  }
  if (Array.isArray(raw.bbox) && raw.bbox.every((n) => typeof n === 'number')) {
    geometry.bbox = [...raw.bbox];
  }
  return geometry;
}

function pickAllowedKeys(
  raw: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  prefix: string,
  strippedFields: string[]
): Record<string, unknown> {
  const projected: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!allowedKeys.has(key)) {
      strippedFields.push(prefix ? `${prefix}.${key}` : key);
      continue;
    }
    if (value !== undefined) {
      projected[key] = sanitizeValue(value);
    }
  }
  return projected;
}

/**
 * Projects a single GeoJSON Feature through the fail-closed parcel property allowlist.
 */
export function projectParcelFeature(
  rawFeature: unknown,
  options: ProjectionOptions = {}
): ProjectionResult<AllowedParcelFeature> {
  const strippedFields: string[] = [];

  if (!isPlainObject(rawFeature)) {
    return {
      data: {
        type: 'Feature',
        geometry: null,
        properties: null,
      },
      strippedFields,
    };
  }

  const allowedTopLevel = new Set(['type', 'id', 'bbox', 'geometry', 'properties']);
  for (const key of Object.keys(rawFeature)) {
    if (!allowedTopLevel.has(key)) {
      strippedFields.push(key);
    }
  }

  const feature: AllowedParcelFeature = {
    type: 'Feature',
    geometry: projectGeometry(rawFeature.geometry),
    properties: null,
  };

  if (typeof rawFeature.id === 'string' || typeof rawFeature.id === 'number') {
    feature.id = rawFeature.id;
  }
  if (Array.isArray(rawFeature.bbox) && rawFeature.bbox.every((n) => typeof n === 'number')) {
    feature.bbox = [...rawFeature.bbox];
  }
  if (isPlainObject(rawFeature.properties)) {
    feature.properties = pickAllowedKeys(
      rawFeature.properties,
      ALLOWED_PARCEL_PROPERTY_KEYS,
      'properties',
      strippedFields
    );
  }

  if (strippedFields.length > 0 && options.surface) {
    emitPrivacyAuditEvent(
      {
        surface: options.surface,
        schema: 'AllowedParcelFeature',
        strippedFields,
        traceId: options.traceId,
      },
      options.auditLogger
    );
  }

  return { data: feature, strippedFields };
}

/**
 * Projects a GeoJSON FeatureCollection through the fail-closed parcel allowlist.
 */
export function projectParcelFeatureCollection(
  rawCollection: unknown,
  options: ProjectionOptions = {}
): ProjectionResult<AllowedParcelFeatureCollection> {
  const strippedFields: string[] = [];

  if (!isPlainObject(rawCollection)) {
    return {
      data: { type: 'FeatureCollection', features: [] },
      strippedFields,
    };
  }

  const allowedTopLevel = new Set(['type', 'bbox', 'features']);
  for (const key of Object.keys(rawCollection)) {
    if (!allowedTopLevel.has(key)) {
      strippedFields.push(key);
    }
  }

  const rawFeatures = Array.isArray(rawCollection.features) ? rawCollection.features : [];
  const features: AllowedParcelFeature[] = rawFeatures.map((feat, idx) => {
    const projected = projectParcelFeature(feat);
    for (const f of projected.strippedFields) {
      strippedFields.push(`features[${idx}].${f}`);
    }
    return projected.data;
  });

  const collection: AllowedParcelFeatureCollection = {
    type: 'FeatureCollection',
    features,
  };
  if (Array.isArray(rawCollection.bbox) && rawCollection.bbox.every((n) => typeof n === 'number')) {
    collection.bbox = [...rawCollection.bbox];
  }

  if (strippedFields.length > 0 && options.surface) {
    emitPrivacyAuditEvent(
      {
        surface: options.surface,
        schema: 'AllowedParcelFeatureCollection',
        strippedFields,
        traceId: options.traceId,
      },
      options.auditLogger
    );
  }

  return { data: collection, strippedFields };
}

/**
 * Projects either a GeoJSON Feature or FeatureCollection (such as deps.parcelLookup output).
 */
export function projectParcelPayload(
  rawPayload: unknown,
  options: ProjectionOptions = {}
): ProjectionResult<AllowedParcelFeature | AllowedParcelFeatureCollection> {
  if (isPlainObject(rawPayload) && rawPayload.type === 'FeatureCollection') {
    return projectParcelFeatureCollection(rawPayload, options);
  }
  return projectParcelFeature(rawPayload, options);
}

function projectNestedJsonForAgent(
  value: unknown,
  prefix: string,
  strippedFields: string[]
): unknown {
  if (typeof value === 'string') {
    return redactFreeTextPii(value).text;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item, idx) =>
      projectNestedJsonForAgent(item, `${prefix}[${idx}]`, strippedFields)
    );
  }
  if (!isPlainObject(value)) {
    return value;
  }

  if (value.type === 'Feature' && 'geometry' in value) {
    const projected = projectParcelFeature(value);
    for (const f of projected.strippedFields) {
      strippedFields.push(prefix ? `${prefix}.${f}` : f);
    }
    return projected.data;
  }

  if (value.type === 'FeatureCollection' && Array.isArray(value.features)) {
    const projected = projectParcelFeatureCollection(value);
    for (const f of projected.strippedFields) {
      strippedFields.push(prefix ? `${prefix}.${f}` : f);
    }
    return projected.data;
  }

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (FORBIDDEN_IDENTITY_KEYS.has(key)) {
      strippedFields.push(path);
      continue;
    }
    out[key] = projectNestedJsonForAgent(entry, path, strippedFields);
  }
  return out;
}

/**
 * Enforces allowlist feature projection and free-text PII redaction at the
 * AgentEngine step output boundary before results enter ToolResult or SSE streams.
 */
export function projectAgentToolResult<TEvidence = unknown>(
  toolName: string,
  result: AllowedAgentToolResult<TEvidence>,
  options: ProjectionOptions = {}
): ProjectionResult<AllowedAgentToolResult<TEvidence>> {
  const strippedFields: string[] = [];
  const projectedContent: AllowedAgentToolContent[] = (result.content ?? []).map((item, idx) => {
    if (item.type === 'text') {
      return {
        type: 'text',
        text: redactFreeTextPii(item.text).text,
      };
    }
    if (toolName === 'parcel_lookup') {
      const projected = projectParcelPayload(item.data);
      for (const f of projected.strippedFields) {
        strippedFields.push(`content[${idx}].data.${f}`);
      }
      return {
        type: 'json',
        data: projected.data,
      };
    }
    const projectedData = projectNestedJsonForAgent(
      item.data,
      `content[${idx}].data`,
      strippedFields
    );
    return {
      type: 'json',
      data: projectedData,
    };
  });

  const projectedResult: AllowedAgentToolResult<TEvidence> = {
    content: projectedContent,
    evidence: result.evidence ?? [],
    ...(result.annotations !== undefined
      ? {
          annotations: projectNestedJsonForAgent(
            result.annotations,
            'annotations',
            strippedFields
          ) as Record<string, unknown>,
        }
      : {}),
  };

  if (strippedFields.length > 0) {
    emitPrivacyAuditEvent(
      {
        surface: options.surface ?? `agent-core:step-boundary:${toolName}`,
        schema: 'AllowedAgentToolResult',
        strippedFields,
        traceId: options.traceId,
      },
      options.auditLogger
    );
  }

  return { data: projectedResult, strippedFields };
}

// ============================================================================
// EXPLICIT ALLOWLIST SCHEMAS FOR PROPERTY DOSSIER & GEOSPATIAL PROVIDERS
// ============================================================================

const ALLOWED_PROPERTY_IDENTITY_KEYS = new Set([
  'erfNumber',
  'suburb',
  'address',
  'coordinates',
  'assembledAt',
]);

const ALLOWED_STATUTORY_PLANNING_KEYS = new Set([
  'zoningCode',
  'zoningDescription',
  'municipalValuationZar',
  'estimatedMonthlyRatesZar',
  'applicableRebateZar',
  'statutoryRatesBand',
]);

const ALLOWED_WEATHER_KEYS = new Set([
  'temperatureC',
  'apparentTemperatureC',
  'relativeHumidityPercent',
  'precipitationMm',
  'windSpeedKmh',
  'windDirectionDegrees',
  'windGustsKmh',
  'weatherCode',
  'conditionDescription',
  'isDay',
  'timestamp',
  'stationCoordinates',
]);

const ALLOWED_FIRE_RISK_KEYS = new Set([
  'activeFireCountRegional',
  'nearestFireDistanceKm',
  'nearestFireBearingDegrees',
  'nearestFireCoordinates',
  'wuiRiskTier',
  'seasonalContext',
  'retrievedAt',
  'attribution',
]);

const ALLOWED_SEISMIC_EVENT_KEYS = new Set([
  'id',
  'title',
  'magnitude',
  'depthKm',
  'coordinates',
  'timestamp',
  'distanceKmToParcel',
]);

const ALLOWED_SEISMIC_RISK_KEYS = new Set([
  'nearestEvent',
  'regionalEventCount30d',
  'nearestFaultZone',
  'nearestFaultDistanceEstimateKm',
  'baselineHazardTier',
  'geotechnicalNote',
  'retrievedAt',
  'attribution',
]);

const ALLOWED_ORIGINAL_SCENE_KEYS = new Set([
  'sceneId',
  'acquisitionDate',
  'cloudCoverPercent',
]);

const ALLOWED_EARTH_OBSERVATION_KEYS = new Set([
  'parcelCoordinates',
  'bbox',
  'sceneId',
  'acquisitionDate',
  'cloudCoverPercent',
  'fallbackApplied',
  'fallbackDaysAgo',
  'originalScene',
  'ndvi',
  'reflectanceRed',
  'reflectanceNir',
  'canopyHealthRating',
  'canopyHealthDescription',
  'urbanHeatResilienceIndex',
  'urbanHeatResilienceDescription',
  'burnScarRiskTier',
  'burnScarRiskDescription',
  'lifecycleStatus',
  'thumbnailUrl',
  'visualAssetUrl',
  'retrievedAt',
  'attribution',
]);

const ALLOWED_TRANSIT_AMENITY_KEYS = new Set([
  'id',
  'name',
  'type',
  'coordinates',
  'distanceMeters',
]);

const ALLOWED_TRANSIT_SUMMARY_KEYS = new Set([
  'transitScore',
  'nearestTransitStop',
  'busStopsCount500m',
  'railStationsCount1000m',
  'taxiRanksCount1000m',
  'walkabilityAssessment',
  'amenities',
  'retrievedAt',
  'attribution',
]);

const ALLOWED_COMPOSITE_INTELLIGENCE_KEYS = new Set([
  'compositeScore',
  'primaryOpportunities',
  'primaryRiskFlags',
]);

const ALLOWED_PROVENANCE_ITEM_KEYS = new Set([
  'layer',
  'source',
  'license',
  'attribution',
  'lifecycleState',
  'retrievedAt',
  'confidence',
]);

const ALLOWED_DOSSIER_TOP_KEYS = new Set([
  'propertyIdentity',
  'statutoryPlanning',
  'environmentalContext',
  'transportAccessibility',
  'compositeIntelligence',
  'provenanceTrail',
]);

const ALLOWED_ENVIRONMENTAL_CONTEXT_KEYS = new Set([
  'weather',
  'fireRisk',
  'seismicRisk',
  'earthObservation',
  'floodVulnerabilityIndex',
]);

export function projectTransitSummary(
  raw: unknown,
  prefix = 'transitSummary',
  strippedFields: string[] = []
): Record<string, unknown> | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const out = pickAllowedKeys(raw, ALLOWED_TRANSIT_SUMMARY_KEYS, prefix, strippedFields);
  if ('nearestTransitStop' in out) {
    out.nearestTransitStop = isPlainObject(raw.nearestTransitStop)
      ? pickAllowedKeys(
          raw.nearestTransitStop,
          ALLOWED_TRANSIT_AMENITY_KEYS,
          `${prefix}.nearestTransitStop`,
          strippedFields
        )
      : null;
  }
  if (Array.isArray(raw.amenities)) {
    out.amenities = raw.amenities
      .filter(isPlainObject)
      .map((a, i) =>
        pickAllowedKeys(a, ALLOWED_TRANSIT_AMENITY_KEYS, `${prefix}.amenities[${i}]`, strippedFields)
      );
  }
  return out;
}

export function projectEarthObservationSummary(
  raw: unknown,
  prefix = 'earthObservation',
  strippedFields: string[] = []
): Record<string, unknown> | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  const out = pickAllowedKeys(raw, ALLOWED_EARTH_OBSERVATION_KEYS, prefix, strippedFields);
  if ('originalScene' in out && isPlainObject(raw.originalScene)) {
    out.originalScene = pickAllowedKeys(
      raw.originalScene,
      ALLOWED_ORIGINAL_SCENE_KEYS,
      `${prefix}.originalScene`,
      strippedFields
    );
  }
  return out;
}

/**
 * Projects a PropertySpatialDossier output through an explicit fail-closed schema.
 * Unknown top-level or nested attributes are dropped and audit-logged.
 */
export function projectPropertyDossier(
  rawDossier: unknown,
  options: ProjectionOptions = {}
): ProjectionResult<Record<string, unknown>> {
  const strippedFields: string[] = [];

  if (!isPlainObject(rawDossier)) {
    return { data: {}, strippedFields };
  }

  for (const key of Object.keys(rawDossier)) {
    if (!ALLOWED_DOSSIER_TOP_KEYS.has(key)) {
      strippedFields.push(`dossier.${key}`);
    }
  }

  const dossier: Record<string, unknown> = {};

  if (isPlainObject(rawDossier.propertyIdentity)) {
    dossier.propertyIdentity = pickAllowedKeys(
      rawDossier.propertyIdentity,
      ALLOWED_PROPERTY_IDENTITY_KEYS,
      'dossier.propertyIdentity',
      strippedFields
    );
  }

  if (isPlainObject(rawDossier.statutoryPlanning)) {
    dossier.statutoryPlanning = pickAllowedKeys(
      rawDossier.statutoryPlanning,
      ALLOWED_STATUTORY_PLANNING_KEYS,
      'dossier.statutoryPlanning',
      strippedFields
    );
  }

  if (isPlainObject(rawDossier.environmentalContext)) {
    const envRaw = rawDossier.environmentalContext;
    for (const key of Object.keys(envRaw)) {
      if (!ALLOWED_ENVIRONMENTAL_CONTEXT_KEYS.has(key)) {
        strippedFields.push(`dossier.environmentalContext.${key}`);
      }
    }

    const envOut: Record<string, unknown> = {
      weather: isPlainObject(envRaw.weather)
        ? pickAllowedKeys(
            envRaw.weather,
            ALLOWED_WEATHER_KEYS,
            'dossier.environmentalContext.weather',
            strippedFields
          )
        : null,
      fireRisk: isPlainObject(envRaw.fireRisk)
        ? pickAllowedKeys(
            envRaw.fireRisk,
            ALLOWED_FIRE_RISK_KEYS,
            'dossier.environmentalContext.fireRisk',
            strippedFields
          )
        : null,
      seismicRisk: null,
      earthObservation: projectEarthObservationSummary(
        envRaw.earthObservation,
        'dossier.environmentalContext.earthObservation',
        strippedFields
      ),
      floodVulnerabilityIndex: sanitizeValue(envRaw.floodVulnerabilityIndex),
    };

    if (isPlainObject(envRaw.seismicRisk)) {
      const seismicOut = pickAllowedKeys(
        envRaw.seismicRisk,
        ALLOWED_SEISMIC_RISK_KEYS,
        'dossier.environmentalContext.seismicRisk',
        strippedFields
      );
      if ('nearestEvent' in seismicOut) {
        seismicOut.nearestEvent = isPlainObject(envRaw.seismicRisk.nearestEvent)
          ? pickAllowedKeys(
              envRaw.seismicRisk.nearestEvent,
              ALLOWED_SEISMIC_EVENT_KEYS,
              'dossier.environmentalContext.seismicRisk.nearestEvent',
              strippedFields
            )
          : null;
      }
      envOut.seismicRisk = seismicOut;
    }

    dossier.environmentalContext = envOut;
  }

  if ('transportAccessibility' in rawDossier) {
    dossier.transportAccessibility = projectTransitSummary(
      rawDossier.transportAccessibility,
      'dossier.transportAccessibility',
      strippedFields
    );
  }

  if (isPlainObject(rawDossier.compositeIntelligence)) {
    dossier.compositeIntelligence = pickAllowedKeys(
      rawDossier.compositeIntelligence,
      ALLOWED_COMPOSITE_INTELLIGENCE_KEYS,
      'dossier.compositeIntelligence',
      strippedFields
    );
  }

  if (Array.isArray(rawDossier.provenanceTrail)) {
    dossier.provenanceTrail = rawDossier.provenanceTrail
      .filter(isPlainObject)
      .map((item, idx) =>
        pickAllowedKeys(
          item,
          ALLOWED_PROVENANCE_ITEM_KEYS,
          `dossier.provenanceTrail[${idx}]`,
          strippedFields
        )
      );
  }

  if (strippedFields.length > 0 && options.surface) {
    emitPrivacyAuditEvent(
      {
        surface: options.surface,
        schema: 'AllowedPropertyDossier',
        strippedFields,
        traceId: options.traceId,
      },
      options.auditLogger
    );
  }

  return { data: dossier, strippedFields };
}
