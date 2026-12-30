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
 *   - 2026-12-29: Replaced direct spatial query in queryBuildingPlanApprovalsInBbox()
 *     with a two-stage Property-to-ERF spatial join, bounded ERF batching, host
 *     allowlist enforcement, and truncation metadata.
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
import { validateWgs84Bbox, type Wgs84Bbox } from '../../utils/coordinateGuards';

export const BUILDING_PLAN_REGISTER_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0/query';

export const COCT_PROPERTY_REGISTER_URL =
  'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0/query';

const ALLOWED_COCT_HOSTS = new Set<string>([
  'services6.arcgis.com',
  'esapqa.capetown.gov.za',
]);

const MAX_BBOX_PARCEL_COUNT = 200;
const BUILDING_PLAN_ERF_BATCH_SIZE = 50;
const BUILDING_PLAN_BATCH_CONCURRENCY = 3;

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
    provenance: buildProvenance(params.endpoint, params.retrievedAt),
    statutoryNotice: DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE,
  };
}

async function readBoundedJson(
  response: Response,
): Promise<{ features?: ArcGisFeature[] }> {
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
  return parsed as { features?: ArcGisFeature[] };
}

/**
 * Resolve the official building-plan approval history for one parcel.
 *
 * The lookup keys on the parcel's own erf number and then binds every returned
 * row to the parcel's own suburb, so an identically numbered erf in another
 * suburb can never contribute a record to this parcel's history.
 */
export async function queryDevelopmentPrecedent(
  query: DevelopmentPrecedentQuery,
  deps: DevelopmentPrecedentDependencies = {},
): Promise<DevelopmentPrecedentResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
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

  const retrievedAt = now().toISOString();
  const targetSuburb = normaliseSuburbLabel(suburb);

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
    resultRecordCount: '200',
    returnGeometry: 'false',
    f: 'json',
  });

  let payload: { features?: ArcGisFeature[] };
  try {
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

    payload = await readBoundedJson(response);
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
    });
  }

  const features = Array.isArray(payload.features) ? payload.features : [];

  const matched = features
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
  truncated: boolean;
}

interface ArcGisQueryPayload {
  features?: Array<ArcGisFeature & { properties?: Record<string, unknown> }>;
  exceededTransferLimit?: boolean;
  error?: { code?: number; message?: string };
}

function assertAllowedCoctEndpoint(urlString: string): void {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new DevelopmentPrecedentUpstreamError(
      'upstream_error',
      `Invalid CoCT endpoint URL: ${urlString}`,
    );
  }
  if (parsed.protocol !== 'https:' || !ALLOWED_COCT_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new DevelopmentPrecedentUpstreamError(
      'upstream_error',
      `Blocked outbound CoCT host: ${parsed.hostname}`,
    );
  }
}

async function fetchBoundedArcGisJson(
  endpointUrl: string,
  params: URLSearchParams,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  label: string,
): Promise<ArcGisQueryPayload> {
  assertAllowedCoctEndpoint(endpointUrl);
  const fetchInit: RequestInit = {
    headers: { Accept: 'application/geo+json, application/json' },
  };
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function' && timeoutMs > 0) {
    fetchInit.signal = AbortSignal.timeout(timeoutMs);
  }

  const response = await fetchImpl(`${endpointUrl}?${params.toString()}`, fetchInit);
  if (!response.ok) {
    throw new DevelopmentPrecedentUpstreamError(
      'upstream_error',
      `${label} responded with HTTP ${response.status}.`,
    );
  }
  const payload = (await readBoundedJson(response)) as ArcGisQueryPayload;
  if (payload && typeof payload === 'object' && 'error' in payload && payload.error) {
    throw new DevelopmentPrecedentUpstreamError(
      'upstream_error',
      `${label} returned an ArcGIS error: ${payload.error.message || 'Unknown error'}.`,
    );
  }
  return payload;
}

async function mapWithBoundedConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      results[idx] = await worker(items[idx]);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

/**
 * Query CoCT Building Plan Approvals within an EPSG:4326 bounding box via a
 * two-stage spatial join:
 *   1. Query the spatial Property/FeatureServer/0 layer with esriGeometryEnvelope
 *      (inSR=4326, outSR=4326) to resolve local (ERF_Number, Suburb) pairs.
 *   2. Query the non-spatial Building_Plan_Approvals table by bounded
 *      ERF_Number IN (...) batches and filter in memory against exact
 *      (normalisedErf, normalisedSuburb) pairs.
 */
export async function queryBuildingPlanApprovalsInBbox(
  bbox: Wgs84Bbox,
  deps: DevelopmentPrecedentDependencies & {
    maxFeatures?: number;
    propertyEndpoint?: string;
    erfBatchSize?: number;
    batchConcurrency?: number;
  } = {},
): Promise<BuildingPlanBboxResult> {
  const validation = validateWgs84Bbox(bbox);
  if (!validation.valid) {
    throw new DevelopmentPrecedentInputError(validation.reason);
  }

  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());
  const requestedTimeout = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const timeoutMs =
    typeof requestedTimeout === 'number' && Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? Math.min(requestedTimeout, DEFAULT_TIMEOUT_MS)
      : DEFAULT_TIMEOUT_MS;
  const endpoint = deps.endpoint ?? BUILDING_PLAN_REGISTER_URL;
  const propertyEndpoint = deps.propertyEndpoint ?? COCT_PROPERTY_REGISTER_URL;
  const stage1Limit = Math.min(Math.max(1, deps.maxFeatures ?? MAX_BBOX_PARCEL_COUNT), MAX_BBOX_PARCEL_COUNT);
  const stage2Limit = MAX_BBOX_PARCEL_COUNT;
  const retrievedAt = now().toISOString();

  const [xmin, ymin, xmax, ymax] = validation.bbox;

  try {
    // Stage 1: Resolve local parcels inside the validated WGS84 envelope
    const propertyParams = new URLSearchParams({
      where: '1=1',
      geometryType: 'esriGeometryEnvelope',
      spatialRel: 'esriSpatialRelIntersects',
      inSR: '4326',
      outSR: '4326',
      geometry: JSON.stringify({ xmin, ymin, xmax, ymax, spatialReference: { wkid: 4326 } }),
      outFields: 'PRTY_NMBR,OFC_SBRB_NAME',
      resultRecordCount: String(stage1Limit),
      returnGeometry: 'false',
      f: 'json',
    });

    const propertyPayload = await fetchBoundedArcGisJson(
      propertyEndpoint,
      propertyParams,
      fetchImpl,
      timeoutMs,
      'Property register',
    );

    const propertyFeatures = Array.isArray(propertyPayload.features) ? propertyPayload.features : [];
    let truncated =
      propertyFeatures.length >= stage1Limit || propertyPayload.exceededTransferLimit === true;

    const matchedErfSuburbPairs = new Set<string>();
    const uniqueErfs = new Set<string>();

    for (const feature of propertyFeatures) {
      if (!feature || typeof feature !== 'object') continue;
      const attrs = feature.attributes ?? feature.properties ?? {};
      const erfKey = normaliseErfNumber(attrs.PRTY_NMBR as string | number | null | undefined);
      const suburbKey = normaliseSuburbLabel(parseOptionalString(attrs.OFC_SBRB_NAME));
      if (!erfKey || !suburbKey) continue;
      matchedErfSuburbPairs.add(`${erfKey}::${suburbKey}`);
      uniqueErfs.add(erfKey);
    }

    // Short-circuit stage 2 when stage 1 yields no valid parcels
    if (uniqueErfs.size === 0) {
      return {
        records: [],
        retrievedAt,
        endpoint,
        unavailableReason: null,
        truncated,
      };
    }

    // Stage 2: Query non-spatial Building_Plan_Approvals table by bounded ERF_Number batches
    const batchSize = Math.min(
      Math.max(1, Math.floor(deps.erfBatchSize ?? BUILDING_PLAN_ERF_BATCH_SIZE)),
      BUILDING_PLAN_ERF_BATCH_SIZE,
    );
    const concurrency = Math.min(
      Math.max(1, Math.floor(deps.batchConcurrency ?? BUILDING_PLAN_BATCH_CONCURRENCY)),
      4,
    );

    const erfList = Array.from(uniqueErfs);
    const chunks: string[][] = [];
    for (let i = 0; i < erfList.length; i += batchSize) {
      chunks.push(erfList.slice(i, i + batchSize));
    }

    const batchPayloads = await mapWithBoundedConcurrency(chunks, concurrency, async (chunk) => {
      const bpParams = new URLSearchParams({
        where: `ERF_Number IN (${chunk.map((erf) => Number(erf)).join(',')})`,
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
        resultRecordCount: String(stage2Limit),
        returnGeometry: 'false',
        f: 'json',
      });

      return fetchBoundedArcGisJson(
        endpoint,
        bpParams,
        fetchImpl,
        timeoutMs,
        'Building-plan register',
      );
    });

    const records: BuildingPlanBboxRecord[] = [];
    const seenCaseIds = new Set<string>();

    for (const payload of batchPayloads) {
      const features = Array.isArray(payload.features) ? payload.features : [];
      if (features.length >= stage2Limit || payload.exceededTransferLimit === true) {
        truncated = true;
      }

      for (let i = 0; i < features.length; i += 1) {
        const feature = features[i];
        const attrs = feature.attributes ?? feature.properties ?? {};
        const parsed = toRecord({ attributes: attrs }, i);
        if (!parsed) continue;
        const erf = normaliseErfNumber(attrs.ERF_Number as string | number | null | undefined);
        const rawSuburb = parseOptionalString(attrs.Suburb);
        const suburbKey = normaliseSuburbLabel(rawSuburb);
        if (!erf || !rawSuburb || !suburbKey) continue;
        if (!matchedErfSuburbPairs.has(`${erf}::${suburbKey}`)) continue;
        if (seenCaseIds.has(parsed.caseId)) continue;
        seenCaseIds.add(parsed.caseId);

        records.push({
          caseId: parsed.caseId,
          erfNumber: erf,
          suburb: rawSuburb,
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
    }

    return {
      records,
      retrievedAt,
      endpoint,
      unavailableReason: null,
      truncated,
    };
  } catch (error) {
    if (error instanceof DevelopmentPrecedentUpstreamError) {
      return {
        records: [],
        retrievedAt,
        endpoint,
        unavailableReason: error.reason,
        truncated: false,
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
      truncated: false,
    };
  }
}
