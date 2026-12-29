/**
 * ============================================================
 * FILE: src/services/planning/developmentPrecedentService.ts
 * PURPOSE: Resolve the official City of Cape Town building-plan approval
 *          history for a parcel — statutory development precedent.
 * RESPONSIBILITIES:
 *   - Query the official "Building Plan Approvals 2014 to 2026" register.
 *   - Bind every returned row to the parcel's own erf number and suburb, so a
 *     same-numbered erf in another suburb can never bleed into the result.
 *   - Normalise the cadastral remainder suffix ("20459-RE" -> "20459") and
 *     the municipal suburb-label variance ("NYANGA (CAPE)" vs "NYANGA").
 *   - Derive each case's lifecycle stage from the register's own dates.
 *   - Fail closed: an unreachable register yields UPSTREAM_UNAVAILABLE and an
 *     empty register yields NO_RECORD_ON_REGISTER. Neither is ever a clearance.
 * ARCHITECTURE ROLE:
 *   Planning domain service reused by the Express route, the drawer card and
 *   the focused test suite. Pure domain logic plus one bounded upstream read.
 * KEY ELEMENTS:
 *   - queryDevelopmentPrecedent()
 *   - normaliseErfNumber()
 *   - normaliseSuburbLabel()
 *   - deriveStage()
 *   - summariseRecords()
 * DEPENDENCIES:
 *   - global fetch (injectable for tests)
 * DATA FLOW:
 *   Input:  parcel identity (sg26, erf number, suburb), optional dependencies
 *   Output: DevelopmentPrecedentResult with evidence tier and provenance
 * CHANGE NOTES:
 *   - 2026-12-29: Added queryBuildingPlanApprovalsInBbox() for EPSG:4326
 *     envelope queries against BUILDING_PLAN_REGISTER_URL (8s timeout).
 *   - 2026-11-30: Initial release. Backs the development-precedent vertical on
 *     the official CoCT building-plan register (ArcGIS Online item
 *     a9a32e2ecc074b318ee0ad136fb7e2af, City open-data Terms of Use).
 * AI AGENT NOTES:
 *   - Never fabricate an approval, a date, an area or a value.
 *   - Never treat an empty register as permission to build. The absence of a
 *     record is not a refusal, an approval, or a compliance statement.
 *   - The register is a city-published statistical register of approved plans.
 *     It is not a statutory compliance determination for any parcel.
 * ============================================================
 */

import type {
  DevelopmentPrecedentEvidenceTier,
  DevelopmentPrecedentRecord,
  DevelopmentPrecedentResult,
  DevelopmentPrecedentStage,
  DevelopmentPrecedentSummary,
} from '@/types/developmentPrecedent';
import {
  getSpatialMirrorBackend,
  type SpatialMirrorBackend,
} from '../mirror/spatialMirrorStore';
import { validateWgs84Bbox, type Wgs84Bbox } from '../../utils/coordinateGuards';

export const BUILDING_PLAN_REGISTER_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query';

export const BUILDING_PLAN_REGISTER_ITEM_ID = 'a9a32e2ecc074b318ee0ad136fb7e2af';

const BUILDING_PLAN_DATASET = 'Building Plan Approvals 2014 to 2026';

const BUILDING_PLAN_ATTRIBUTION = 'City of Cape Town Open Data Portal — Building Plan Approvals';

const BUILDING_PLAN_LICENCE =
  'City of Cape Town Open Data Terms of Use (capetown.gov.za/General/Terms-of-use-open-data)';

const REGISTER_COVERAGE = 'Published register coverage: submission dates from 2007-03-06 to 2026-06-23';

const DEFAULT_TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 2_000_000;

export const DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE =
  'Statutory development precedent: the City of Cape Town building-plan register records plans the City approved. ' +
  'A parcel with no record on the register is not thereby refused, and a recorded approval is not a compliance ' +
  'determination for any current application. Confirm every figure with the City before relying on it.';

export class DevelopmentPrecedentInputError extends Error {
  public readonly code = 'INVALID_PARCEL_IDENTITY';

  public constructor(message: string) {
    super(message);
    this.name = 'DevelopmentPrecedentInputError';
  }
}

export class DevelopmentPrecedentUpstreamError extends Error {
  public readonly reason: 'timeout' | 'upstream_error' | 'invalid_response';

  public constructor(reason: DevelopmentPrecedentUpstreamError['reason'], message: string) {
    super(message);
    this.name = 'DevelopmentPrecedentUpstreamError';
    this.reason = reason;
  }
}

export interface DevelopmentPrecedentDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
  mirrorBackend?: SpatialMirrorBackend | null;
  freshnessThresholdMs?: number;
}

export interface DevelopmentPrecedentQuery {
  parcelSg26?: string | null;
  erfNumber: string | number | null | undefined;
  suburb: string | null | undefined;
}

/**
 * The cadastral layer appends "-RE" to the property number of remainder
 * portions, while the building-plan register keys on the plain erf number.
 */
export function normaliseErfNumber(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const raw = String(value).trim();
  if (raw.length === 0) return null;
  const match = raw.match(/^(\d+)/);
  if (!match) return null;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return String(parsed);
}

/**
 * Municipal datasets disagree on suburb spelling: the building-plan register
 * uses labels such as "NYANGA (CAPE)" while the cadastral layer may use a
 * different spelling for the same place. Normalising the parenthetical
 * qualifier and case gives a comparable key on both sides.
 */
export function normaliseSuburbLabel(value: string | null | undefined): string {
  if (!value) return '';
  return String(value)
    .trim()
    .replace(/\s*\(.*\)\s*$/, '')
    .replace(/\s+/g, ' ')
    .toUpperCase();
}

function parseOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  return text.length > 0 ? text : null;
}

function parseOptionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * ArcGIS dates arrive as epoch milliseconds. A register with no date value
 * stays null rather than becoming an invented date.
 */
export function parseRegisterDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const date = new Date(numeric);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/**
 * The register exposes separate submission, approval, commencement and
 * completion dates. The stage is the furthest point the record actually
 * reaches — never a step beyond the dates present.
 */
export function deriveStage(record: {
  submissionDate: string | null;
  approvalDate: string | null;
  commencementDate: string | null;
  completionDate: string | null;
}): DevelopmentPrecedentStage {
  if (record.completionDate) return 'COMPLETED';
  if (record.commencementDate) return 'COMMENCED';
  if (record.approvalDate) return 'APPROVED';
  if (record.submissionDate) return 'SUBMITTED';
  return 'UNKNOWN_STAGE';
}

export function summariseRecords(
  records: DevelopmentPrecedentRecord[],
): DevelopmentPrecedentSummary {
  const submissionDates = records
    .map((r) => r.submissionDate)
    .filter((d): d is string => typeof d === 'string' && d.length > 0)
    .sort();

  const areas = records
    .map((r) => r.areaOfNewWorkM2)
    .filter((v): v is number => typeof v === 'number');

  const values = records
    .map((r) => r.buildingWorkValueZar)
    .filter((v): v is number => typeof v === 'number');

  return {
    approvalCount: records.length,
    approvedCount: records.filter((r) => r.stage === 'APPROVED' || r.stage === 'COMMENCED' || r.stage === 'COMPLETED').length,
    completedCount: records.filter((r) => r.stage === 'COMPLETED').length,
    totalRecordedAreaM2: areas.length > 0 ? areas.reduce((sum, v) => sum + v, 0) : null,
    totalRecordedValueZar: values.length > 0 ? values.reduce((sum, v) => sum + v, 0) : null,
    earliestSubmissionDate: submissionDates.length > 0 ? submissionDates[0] : null,
    latestSubmissionDate: submissionDates.length > 0 ? submissionDates[submissionDates.length - 1] : null,
  };
}

interface ArcGisFeature {
  attributes?: Record<string, unknown>;
}

function toRecord(feature: ArcGisFeature, index: number): DevelopmentPrecedentRecord | null {
  const attributes = feature.attributes ?? {};
  const caseId = parseOptionalString(attributes.Case_ID);
  if (!caseId) return null;

  const submissionDate = parseRegisterDate(attributes.Submission_Date);
  const approvalDate = parseRegisterDate(attributes.Approval_Date);
  const commencementDate = parseRegisterDate(attributes.Commencement_Date);
  const completionDate = parseRegisterDate(attributes.Completion_Date);

  return {
    caseId,
    caseType: parseOptionalString(attributes.Case_Type),
    typeOfWorkDescription: parseOptionalString(attributes.Type_of_Work_Description),
    submissionDate,
    approvalDate,
    commencementDate,
    completionDate,
    areaOfNewWorkM2: parseOptionalNumber(attributes.Area_of_New_Work),
    numberOfUnits: parseOptionalNumber(attributes.Number_of_Units),
    buildingWorkValueZar: parseOptionalNumber(attributes.Building_Work_Value),
    financialYear: parseOptionalString(attributes.Financial_Year),
    districtOffice: parseOptionalString(attributes.District_Office__),
    stage: deriveStage({ submissionDate, approvalDate, commencementDate, completionDate }),
  };
}

function buildProvenance(
  endpoint: string,
  retrievedAt: string,
  mirrorMeta?: {
    source: 'spatial_mirror' | 'live_arcgis';
    snapshotId: string | null;
    syncedAt: string | null;
    freshnessStatus?: 'fresh' | 'stale' | 'missing';
    sourceHost?: string | null;
  },
): DevelopmentPrecedentResult['provenance'] {
  return {
    provider: 'City of Cape Town',
    dataset: BUILDING_PLAN_DATASET,
    datasetItemId: BUILDING_PLAN_REGISTER_ITEM_ID,
    serviceUrl: endpoint,
    retrievedAt,
    licence: BUILDING_PLAN_LICENCE,
    attribution: BUILDING_PLAN_ATTRIBUTION,
    registerCoverage: REGISTER_COVERAGE,
    ...(mirrorMeta
      ? {
          source: mirrorMeta.source,
          snapshotId: mirrorMeta.snapshotId,
          syncedAt: mirrorMeta.syncedAt,
          freshnessStatus: mirrorMeta.freshnessStatus,
          sourceHost: mirrorMeta.sourceHost ?? null,
        }
      : {}),
  };
}

function buildResult(params: {
  query: DevelopmentPrecedentQuery;
  erfNumber: string | null;
  suburb: string | null;
  tier: DevelopmentPrecedentEvidenceTier;
  records: DevelopmentPrecedentRecord[];
  unavailableReason: DevelopmentPrecedentResult['unavailableReason'];
  endpoint: string;
  retrievedAt: string;
  mirrorMeta?: {
    source: 'spatial_mirror' | 'live_arcgis';
    snapshotId: string | null;
    syncedAt: string | null;
    freshnessStatus?: 'fresh' | 'stale' | 'missing';
    sourceHost?: string | null;
  };
}): DevelopmentPrecedentResult {
  const isOfficial = params.tier === 'TIER_1_OFFICIAL_REGISTER';
  return {
    parcelSg26: parseOptionalString(params.query.parcelSg26),
    erfNumber: params.erfNumber,
    suburb: params.suburb,
    evidenceTier: params.tier,
    records: isOfficial ? params.records : [],
    summary: isOfficial ? summariseRecords(params.records) : null,
    unavailableReason: isOfficial ? null : params.unavailableReason,
    provenance: buildProvenance(params.endpoint, params.retrievedAt, params.mirrorMeta),
    statutoryNotice: DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE,
  };
}

async function readBoundedJson(
  response: Response,
): Promise<{ features?: ArcGisFeature[]; exceededTransferLimit?: boolean }> {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new DevelopmentPrecedentUpstreamError(
      'invalid_response',
      'Building-plan register response exceeded the size limit.',
    );
  }
  const text = await response.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
    throw new DevelopmentPrecedentUpstreamError(
      'invalid_response',
      'Building-plan register response exceeded the size limit.',
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DevelopmentPrecedentUpstreamError(
      'invalid_response',
      'Building-plan register returned a non-JSON response.',
    );
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new DevelopmentPrecedentUpstreamError(
      'invalid_response',
      'Building-plan register returned an unexpected payload.',
    );
  }
  return parsed as { features?: ArcGisFeature[]; exceededTransferLimit?: boolean };
}

/**
 * Resolve the official building-plan approval history for one parcel.
 *
 * Queries the local spatial mirror by (erfNumber, normalizedSuburb) with no
 * 200-row cap whenever a mirror backend is registered (or supplied via deps),
 * returning explicit snapshot provenance without hitting live City of Cape Town
 * ArcGIS endpoints at request time.
 */
export async function queryDevelopmentPrecedent(
  query: DevelopmentPrecedentQuery,
  deps: DevelopmentPrecedentDependencies = {},
): Promise<DevelopmentPrecedentResult> {
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const endpoint = deps.endpoint ?? BUILDING_PLAN_REGISTER_URL;

  const erfNumber = normaliseErfNumber(query.erfNumber);
  const suburb = parseOptionalString(query.suburb);

  if (!erfNumber) {
    throw new DevelopmentPrecedentInputError(
      'A parcel erf number is required to resolve building-plan approval history.',
    );
  }
  if (!suburb) {
    throw new DevelopmentPrecedentInputError(
      'A parcel suburb is required to resolve building-plan approval history.',
    );
  }

  const nowDate = now();
  const retrievedAt = nowDate.toISOString();
  const targetSuburb = normaliseSuburbLabel(suburb);

  // Local spatial mirror path: preferred whenever a mirror backend is registered
  // (unless a caller explicitly injected fetchImpl without a mirrorBackend for wire tests).
  const mirrorBackend =
    deps.mirrorBackend !== undefined
      ? deps.mirrorBackend
      : deps.fetchImpl
        ? null
        : getSpatialMirrorBackend();

  if (mirrorBackend) {
    const mirrorResult = mirrorBackend.queryBuildingPlans(erfNumber, targetSuburb, {
      now: nowDate,
      freshnessThresholdMs: deps.freshnessThresholdMs,
    });

    if (!mirrorResult.snapshot) {
      return buildResult({
        query,
        erfNumber,
        suburb,
        tier: 'UPSTREAM_UNAVAILABLE',
        records: [],
        unavailableReason: 'mirror_unavailable',
        endpoint: 'mirror://spatial_mirror/building_plan_approvals',
        retrievedAt,
        mirrorMeta: {
          source: 'spatial_mirror',
          snapshotId: null,
          syncedAt: null,
          freshnessStatus: 'missing',
          sourceHost: null,
        },
      });
    }

    const records: DevelopmentPrecedentRecord[] = mirrorResult.records.map((row) => ({
      caseId: row.caseId,
      caseType: row.caseType,
      typeOfWorkDescription: row.typeOfWorkDescription,
      submissionDate: row.submissionDate,
      approvalDate: row.approvalDate,
      commencementDate: row.commencementDate,
      completionDate: row.completionDate,
      areaOfNewWorkM2: row.areaOfNewWorkM2,
      numberOfUnits: row.numberOfUnits,
      buildingWorkValueZar: row.buildingWorkValueZar,
      financialYear: row.financialYear,
      districtOffice: row.districtOffice,
      stage: row.stage,
    }));

    return buildResult({
      query,
      erfNumber,
      suburb,
      tier: records.length > 0 ? 'TIER_1_OFFICIAL_REGISTER' : 'NO_RECORD_ON_REGISTER',
      records,
      unavailableReason: null,
      endpoint: mirrorResult.snapshot.sourceUrl || endpoint,
      retrievedAt,
      mirrorMeta: {
        source: 'spatial_mirror',
        snapshotId: mirrorResult.snapshot.id,
        syncedAt: mirrorResult.freshness.syncedAt,
        freshnessStatus: mirrorResult.freshness.freshnessStatus,
        sourceHost: mirrorResult.snapshot.sourceHost,
      },
    });
  }

  // If no mirror backend is registered and no explicit fetchImpl was provided,
  // fail closed instead of issuing uncached runtime ArcGIS queries.
  if (!deps.fetchImpl) {
    return buildResult({
      query,
      erfNumber,
      suburb,
      tier: 'UPSTREAM_UNAVAILABLE',
      records: [],
      unavailableReason: 'mirror_unavailable',
      endpoint: 'mirror://spatial_mirror/building_plan_approvals',
      retrievedAt,
      mirrorMeta: {
        source: 'spatial_mirror',
        snapshotId: null,
        syncedAt: null,
        freshnessStatus: 'missing',
        sourceHost: null,
      },
    });
  }

  // Explicit fetchImpl path (paginated via resultOffset until exceededTransferLimit is false)
  const fetchImpl = deps.fetchImpl;
  const allFeatures: ArcGisFeature[] = [];
  let resultOffset = 0;
  const pageSize = 500;
  const maxPages = 50;

  try {
    for (let page = 0; page < maxPages; page++) {
      const params = new URLSearchParams({
        where: `ERF_Number = ${Number(erfNumber)}`,
        outFields: [
          'Case_ID',
          'ERF_Number',
          'Suburb',
          'Case_Type',
          'Type_of_Work_Description',
          'Submission_Date',
          'Approval_Date',
          'Commencement_Date',
          'Completion_Date',
          'Area_of_New_Work',
          'Number_of_Units',
          'Building_Work_Value',
          'Financial_Year',
          'District_Office__',
        ].join(','),
        resultOffset: String(resultOffset),
        resultRecordCount: String(pageSize),
        returnGeometry: 'false',
        f: 'json',
      });

      const response = await fetchImpl(`${endpoint}?${params.toString()}`, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
      });

      if (!response.ok) {
        throw new DevelopmentPrecedentUpstreamError(
          'upstream_error',
          `Building-plan register responded with HTTP ${response.status}.`,
        );
      }

      const payload = await readBoundedJson(response);
      const pageFeatures = Array.isArray(payload.features) ? payload.features : [];
      allFeatures.push(...pageFeatures);

      if (payload.exceededTransferLimit !== true || pageFeatures.length === 0) {
        break;
      }
      resultOffset += pageFeatures.length;
    }
  } catch (error) {
    if (error instanceof DevelopmentPrecedentUpstreamError) {
      return buildResult({
        query,
        erfNumber,
        suburb,
        tier: 'UPSTREAM_UNAVAILABLE',
        records: [],
        unavailableReason: error.reason,
        endpoint,
        retrievedAt,
        mirrorMeta: {
          source: 'live_arcgis',
          snapshotId: null,
          syncedAt: null,
        },
      });
    }
    const reason =
      error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
        ? 'timeout'
        : 'upstream_error';
    return buildResult({
      query,
      erfNumber,
      suburb,
      tier: 'UPSTREAM_UNAVAILABLE',
      records: [],
      unavailableReason: reason,
      endpoint,
      retrievedAt,
      mirrorMeta: {
        source: 'live_arcgis',
        snapshotId: null,
        syncedAt: null,
      },
    });
  }

  const matched = allFeatures
    .filter((feature) => {
      const rowSuburb = parseOptionalString(feature.attributes?.Suburb);
      if (!rowSuburb) return false;
      const exact = rowSuburb.trim().toUpperCase() === suburb.trim().toUpperCase();
      const normalised = normaliseSuburbLabel(rowSuburb) === targetSuburb;
      return exact || normalised;
    })
    .map((feature, index) => toRecord(feature, index))
    .filter((record): record is DevelopmentPrecedentRecord => record !== null)
    .sort((a, b) => (a.submissionDate ?? '').localeCompare(b.submissionDate ?? ''));

  return buildResult({
    query,
    erfNumber,
    suburb,
    tier: matched.length > 0 ? 'TIER_1_OFFICIAL_REGISTER' : 'NO_RECORD_ON_REGISTER',
    records: matched,
    unavailableReason: null,
    endpoint,
    retrievedAt,
    mirrorMeta: {
      source: 'live_arcgis',
      snapshotId: null,
      syncedAt: null,
    },
  });
}

export interface BuildingPlanBboxRecord {
  caseId: string;
  erfNumber: string;
  suburb: string;
  caseType: string | null;
  workDescription: string | null;
  stage: DevelopmentPrecedentStage;
  submissionDate: string | null;
  approvalDate: string | null;
  commencementDate: string | null;
  completionDate: string | null;
  areaNewWorkSqm: number | null;
  numberOfUnits: number | null;
  buildingWorkValueZar: number | null;
}

export interface BuildingPlanBboxResult {
  records: BuildingPlanBboxRecord[];
  retrievedAt: string;
  endpoint: string;
  unavailableReason: 'timeout' | 'upstream_error' | 'invalid_response' | null;
}

/**
 * Query CoCT Building Plan Approvals within an EPSG:4326 bounding box
 * using esriGeometryEnvelope (inSR=4326, outSR=4326) with an 8-second default timeout.
 */
export async function queryBuildingPlanApprovalsInBbox(
  bbox: Wgs84Bbox,
  deps: DevelopmentPrecedentDependencies & { maxFeatures?: number } = {},
): Promise<BuildingPlanBboxResult> {
  const validation = validateWgs84Bbox(bbox);
  if (!validation.valid) {
    throw new DevelopmentPrecedentInputError(validation.reason);
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const endpoint = deps.endpoint ?? BUILDING_PLAN_REGISTER_URL;
  const maxFeatures = Math.min(Math.max(1, deps.maxFeatures ?? 100), 200);
  const retrievedAt = now().toISOString();

  const [xmin, ymin, xmax, ymax] = validation.bbox;
  const params = new URLSearchParams({
    where: '1=1',
    geometryType: 'esriGeometryEnvelope',
    spatialRel: 'esriSpatialRelIntersects',
    inSR: '4326',
    outSR: '4326',
    geometry: JSON.stringify({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } }),
    outFields: [
      'Case_ID',
      'ERF_Number',
      'Suburb',
      'Case_Type',
      'Type_of_Work_Description',
      'Submission_Date',
      'Approval_Date',
      'Commencement_Date',
      'Completion_Date',
      'Area_of_New_Work',
      'Number_of_Units',
      'Building_Work_Value',
      'Financial_Year',
      'District_Office__',
    ].join(','),
    resultRecordCount: String(maxFeatures),
    returnGeometry: 'false',
    f: 'json',
  });

  let payload: { features?: ArcGisFeature[] };
  try {
    const fetchInit: RequestInit = {
      headers: { Accept: 'application/json' },
    };
    if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && timeoutMs > 0) {
      fetchInit.signal = AbortSignal.timeout(timeoutMs);
    }

    const response = await fetchImpl(`${endpoint}?${params.toString()}`, fetchInit);
    if (!response.ok) {
      throw new DevelopmentPrecedentUpstreamError(
        'upstream_error',
        `Building-plan register responded with HTTP ${response.status}.`,
      );
    }
    payload = await readBoundedJson(response);
  } catch (error) {
    if (error instanceof DevelopmentPrecedentUpstreamError) {
      return {
        records: [],
        retrievedAt,
        endpoint,
        unavailableReason: error.reason,
      };
    }
    const reason =
      error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
        ? 'timeout'
        : 'upstream_error';
    return {
      records: [],
      retrievedAt,
      endpoint,
      unavailableReason: reason,
    };
  }

  const features = Array.isArray(payload.features) ? payload.features : [];
  const records: BuildingPlanBboxRecord[] = [];
  for (let i = 0; i < features.length; i += 1) {
    const feature = features[i];
    const parsed = toRecord(feature, i);
    if (!parsed) continue;
    const erf = normaliseErfNumber(feature.attributes?.ERF_Number as string | number | null | undefined);
    const suburb = parseOptionalString(feature.attributes?.Suburb) ?? 'Unknown';
    if (!erf) continue;
    records.push({
      caseId: parsed.caseId,
      erfNumber: erf,
      suburb,
      caseType: parsed.caseType,
      workDescription: parsed.typeOfWorkDescription,
      stage: parsed.stage,
      submissionDate: parsed.submissionDate,
      approvalDate: parsed.approvalDate,
      commencementDate: parsed.commencementDate,
      completionDate: parsed.completionDate,
      areaNewWorkSqm: parsed.areaOfNewWorkM2,
      numberOfUnits: parsed.numberOfUnits,
      buildingWorkValueZar: parsed.buildingWorkValueZar,
    });
  }

  return {
    records,
    retrievedAt,
    endpoint,
    unavailableReason: null,
  };
}
