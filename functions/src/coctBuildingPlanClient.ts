/**
 * ============================================================
 * FILE: functions/src/coctBuildingPlanClient.ts
 * PURPOSE:
 *   Package-local City of Cape Town Building Plan Approvals ArcGIS client
 *   for scheduled municipal parcel polling inside the standalone `functions/`
 *   Cloud Functions package.
 *
 * RESPONSIBILITIES:
 *   - Query the official CoCT "Building Plan Approvals 2014 to 2026" register
 *   - Bind every returned row by both normalised `ERF_Number` and normalised
 *     `Suburb` so identically numbered erven in other suburbs never cross-contaminate
 *   - Derive lifecycle stage (`SUBMITTED`, `APPROVED`, `COMMENCED`, `COMPLETED`)
 *     strictly from the register's own date fields
 *   - Fail closed on timeout, transport error, HTTP error, or oversized/malformed
 *     JSON by returning `UPSTREAM_UNAVAILABLE` without throwing
 *
 * ARCHITECTURE ROLE:
 *   Default upstream fetcher for `functions/src/municipalParcelPoller.ts`,
 *   mirroring the exact contract of `src/services/planning/developmentPrecedentService.ts`
 *   while keeping `functions/` a self-contained npm package per `functions/AGENTS.md`.
 *
 * KEY ELEMENTS:
 *   - queryCoctBuildingPlans()
 *   - normaliseErfNumber()
 *   - normaliseSuburbLabel()
 *   - deriveStage()
 *
 * DEPENDENCIES:
 *   - global fetch (injectable for tests)
 *
 * DATA FLOW:
 *   Input:  Parcel identity (`erfNumber`, `suburb`, optional `parcelSg26`)
 *   Output: CoctPrecedentResult with evidence tier, sorted records, and provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial release mirroring `developmentPrecedentService.ts`
 *     contract for scheduled Cloud Functions execution.
 *
 * AI AGENT NOTES:
 *   - Keep field names, normalisation rules, and `UPSTREAM_UNAVAILABLE` semantics
 *     strictly aligned with `src/services/planning/developmentPrecedentService.ts`.
 * ============================================================
 */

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

export type CoctPrecedentEvidenceTier =
  | 'TIER_1_OFFICIAL_REGISTER'
  | 'NO_RECORD_ON_REGISTER'
  | 'UPSTREAM_UNAVAILABLE';

export type CoctPrecedentStage =
  | 'SUBMITTED'
  | 'APPROVED'
  | 'COMMENCED'
  | 'COMPLETED'
  | 'UNKNOWN_STAGE';

export interface CoctPrecedentRecord {
  caseId: string;
  caseType: string | null;
  typeOfWorkDescription: string | null;
  submissionDate: string | null;
  approvalDate: string | null;
  commencementDate: string | null;
  completionDate: string | null;
  areaOfNewWorkM2: number | null;
  numberOfUnits: number | null;
  buildingWorkValueZar: number | null;
  financialYear: string | null;
  districtOffice: string | null;
  stage: CoctPrecedentStage;
}

export interface CoctPrecedentResult {
  parcelSg26: string | null;
  erfNumber: string | null;
  suburb: string | null;
  evidenceTier: CoctPrecedentEvidenceTier;
  records: CoctPrecedentRecord[];
  unavailableReason: 'timeout' | 'upstream_error' | 'invalid_response' | null;
  provenance: {
    provider: string;
    dataset: string;
    datasetItemId: string;
    serviceUrl: string;
    retrievedAt: string;
    licence: string;
    attribution: string;
    registerCoverage: string;
  };
}

export interface CoctPrecedentQuery {
  parcelSg26?: string | null;
  erfNumber: string | number | null | undefined;
  suburb: string | null | undefined;
}

export interface CoctPrecedentDependencies {
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
  endpoint?: string;
}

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

export function parseRegisterDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const date = new Date(numeric);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

export function deriveStage(record: {
  submissionDate: string | null;
  approvalDate: string | null;
  commencementDate: string | null;
  completionDate: string | null;
}): CoctPrecedentStage {
  if (record.completionDate) return 'COMPLETED';
  if (record.commencementDate) return 'COMMENCED';
  if (record.approvalDate) return 'APPROVED';
  if (record.submissionDate) return 'SUBMITTED';
  return 'UNKNOWN_STAGE';
}

interface ArcGisFeature {
  attributes?: Record<string, unknown>;
}

function toRecord(feature: ArcGisFeature): CoctPrecedentRecord | null {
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

function buildResult(params: {
  query: CoctPrecedentQuery;
  erfNumber: string | null;
  suburb: string | null;
  tier: CoctPrecedentEvidenceTier;
  records: CoctPrecedentRecord[];
  unavailableReason: CoctPrecedentResult['unavailableReason'];
  endpoint: string;
  retrievedAt: string;
}): CoctPrecedentResult {
  const isOfficial = params.tier === 'TIER_1_OFFICIAL_REGISTER';
  return {
    parcelSg26: parseOptionalString(params.query.parcelSg26),
    erfNumber: params.erfNumber,
    suburb: params.suburb,
    evidenceTier: params.tier,
    records: isOfficial ? params.records : [],
    unavailableReason: isOfficial ? null : params.unavailableReason,
    provenance: {
      provider: 'City of Cape Town',
      dataset: BUILDING_PLAN_DATASET,
      datasetItemId: BUILDING_PLAN_REGISTER_ITEM_ID,
      serviceUrl: params.endpoint,
      retrievedAt: params.retrievedAt,
      licence: BUILDING_PLAN_LICENCE,
      attribution: BUILDING_PLAN_ATTRIBUTION,
      registerCoverage: REGISTER_COVERAGE,
    },
  };
}

export async function queryCoctBuildingPlans(
  query: CoctPrecedentQuery,
  deps: CoctPrecedentDependencies = {}
): Promise<CoctPrecedentResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const endpoint = deps.endpoint ?? BUILDING_PLAN_REGISTER_URL;

  const erfNumber = normaliseErfNumber(query.erfNumber);
  const suburb = parseOptionalString(query.suburb);
  const retrievedAt = now().toISOString();

  if (!erfNumber || !suburb) {
    return buildResult({
      query,
      erfNumber,
      suburb,
      tier: 'UPSTREAM_UNAVAILABLE',
      records: [],
      unavailableReason: 'invalid_response',
      endpoint,
      retrievedAt,
    });
  }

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
      return buildResult({
        query,
        erfNumber,
        suburb,
        tier: 'UPSTREAM_UNAVAILABLE',
        records: [],
        unavailableReason: 'upstream_error',
        endpoint,
        retrievedAt,
      });
    }

    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      return buildResult({
        query,
        erfNumber,
        suburb,
        tier: 'UPSTREAM_UNAVAILABLE',
        records: [],
        unavailableReason: 'invalid_response',
        endpoint,
        retrievedAt,
      });
    }

    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
      return buildResult({
        query,
        erfNumber,
        suburb,
        tier: 'UPSTREAM_UNAVAILABLE',
        records: [],
        unavailableReason: 'invalid_response',
        endpoint,
        retrievedAt,
      });
    }

    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object') {
      return buildResult({
        query,
        erfNumber,
        suburb,
        tier: 'UPSTREAM_UNAVAILABLE',
        records: [],
        unavailableReason: 'invalid_response',
        endpoint,
        retrievedAt,
      });
    }
    payload = parsed as { features?: ArcGisFeature[] };
  } catch (error) {
    const reason =
      error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
        ? 'timeout'
        : error instanceof SyntaxError
          ? 'invalid_response'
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
    .map((feature) => toRecord(feature))
    .filter((record): record is CoctPrecedentRecord => record !== null)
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
