/**
 * ============================================================
 * FILE: src/services/surveyClient.ts
 * PURPOSE:
 *   Authenticated frontend API client for CapeWise QField survey package
 *   import, per-parcel field inspection history, QA review approval,
 *   and structured mobile field capture ingestion.
 *
 * RESPONSIBILITIES:
 *   - Call POST /api/survey/import-package (ZIP base64 & structured JSON)
 *   - Call GET /api/survey/inspections/:parcelId
 *   - Call POST /api/survey/inspections/:id/qa-review
 *   - Attach active x-tenant-id header and use fetchWithAuthRetry
 *   - Enforce Western Cape EPSG:4326 [lng, lat] and Null Island guards
 *   - Provide RBAC check helper (tenant_admin / super_admin) and checklist constants
 *
 * ARCHITECTURE ROLE:
 *   Frontend service boundary between survey UI components
 *   (FieldSurveyQaPanel, FieldCaptureSheet) and Express surveyRoutes.
 *
 * KEY ELEMENTS:
 *   - validateWesternCapeLngLat()
 *   - importSurveyZipPackage(), importSurveyJsonPayload()
 *   - fetchParcelInspections(), submitInspectionQaReview()
 *   - canPerformSurveyQaReview()
 *
 * DEPENDENCIES:
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/coordinateGuards (NULL_ISLAND_EPSILON_1E4, isNullIsland, isWithinWgs84Bounds)
 *
 * DATA FLOW:
 *   Input: QField ZIP File/Blob, MobileFieldCapturePayload, parcelId, QA review decision
 *   Output: Typed API responses or structured errors
 *
 * AI AGENT NOTES:
 *   - Always use fetchWithAuthRetry, never bare fetch, so stale Firebase claims auto-refresh.
 *   - Coordinate order is strictly EPSG:4326 [longitude, latitude].
 *   - Unreviewed field captures remain pending_review until approved by an admin.
 * ============================================================
 */

import { fetchWithAuthRetry } from '@/utils/apiConfig';
import {
  NULL_ISLAND_EPSILON_1E4,
  isNullIsland,
  isWithinWgs84Bounds,
} from '@/utils/coordinateGuards';

export const WESTERN_CAPE_BOUNDS = {
  minLng: 16.0,
  maxLng: 25.0,
  minLat: -35.5,
  maxLat: -28.0,
} as const;

export const MAX_SURVEY_PHOTO_BYTES = 10 * 1024 * 1024; // 10 MiB

export type AccessStatusValue =
  | 'full_access'
  | 'perimeter_street_only'
  | 'access_refused_blocked'
  | 'vacant_erf';

export type BuildingConditionValue =
  | 'good'
  | 'fair'
  | 'poor'
  | 'derelict'
  | 'under_construction'
  | 'not_applicable';

export type SurveyQaStatus = 'pending_review' | 'approved' | 'rejected';

export const ACCESS_STATUS_OPTIONS: ReadonlyArray<{ value: AccessStatusValue; label: string }> = [
  { value: 'full_access', label: 'Full site access' },
  { value: 'perimeter_street_only', label: 'Perimeter / street view only' },
  { value: 'access_refused_blocked', label: 'Access refused or blocked' },
  { value: 'vacant_erf', label: 'Vacant erf' },
];

export const BLOCKAGE_REASON_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'none', label: 'None' },
  { value: 'locked_gate', label: 'Locked gate / security barrier' },
  { value: 'occupant_refusal', label: 'Occupant refused entry' },
  { value: 'vegetation_debris', label: 'Dense vegetation or debris' },
  { value: 'safety_hazard', label: 'Site safety hazard' },
  { value: 'other', label: 'Other (describe in notes)' },
];

export const BUILDING_CONDITION_OPTIONS: ReadonlyArray<{
  value: BuildingConditionValue;
  label: string;
}> = [
  { value: 'good', label: 'Good' },
  { value: 'fair', label: 'Fair' },
  { value: 'poor', label: 'Poor' },
  { value: 'derelict', label: 'Derelict' },
  { value: 'under_construction', label: 'Under construction' },
  { value: 'not_applicable', label: 'Not applicable (vacant)' },
];

export const OBSERVED_LAND_USE_OPTIONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: 'single_residential', label: 'Single residential' },
  { value: 'general_residential', label: 'Multi-unit / general residential' },
  { value: 'commercial_retail', label: 'Commercial / retail' },
  { value: 'industrial', label: 'Industrial / warehousing' },
  { value: 'mixed_use', label: 'Mixed use' },
  { value: 'community_institutional', label: 'Community / institutional' },
  { value: 'vacant_open_space', label: 'Vacant / open space' },
  { value: 'informal_settlement', label: 'Informal structures' },
];

export interface InspectionPhotoRecord {
  id: string;
  inspectionId: string;
  blobPath: string;
  caption?: string | null;
  compassHeadingDeg?: string | null;
  sha256Hash: string;
  photoTimestamp?: string | Date | null;
}

export interface FieldInspectionRecord {
  id: string;
  batchId: string;
  tenantId: string;
  parcelId: string;
  surveyorUserId: string;
  accessStatus: string;
  blockageReason?: string | null;
  buildingCondition?: string | null;
  observedLandUse?: string | null;
  lat: string;
  lng: string;
  gnssAccuracyM?: string | null;
  surveyTimestamp?: string | Date | null;
  notes?: string | null;
  qaStatus: SurveyQaStatus | string;
  qaNotes?: string | null;
  qaReviewedBy?: string | null;
  qaReviewedAt?: string | Date | null;
  evidenceId?: string | null;
  createdAt?: string | Date | null;
  updatedAt?: string | Date | null;
  photos?: InspectionPhotoRecord[];
}

export interface SurveyImportResponse {
  success: boolean;
  batchId: string;
  packageUuid: string;
  importedInspections: number;
  importedPhotos: number;
  status: string;
  deduplicated?: boolean;
}

export interface ParcelInspectionsResponse {
  parcelId: string;
  tenantId: string;
  count: number;
  inspections: FieldInspectionRecord[];
}

export interface QaReviewResponse {
  success: boolean;
  inspectionId: string;
  qaStatus: 'approved' | 'rejected';
  evidenceId?: string;
  reviewedBy: string;
}

export interface MobileFieldCaptureInspectionInput {
  id: string;
  parcelId: string;
  accessStatus: AccessStatusValue;
  blockageReason: string;
  buildingCondition: BuildingConditionValue;
  observedLandUse: string;
  lat: number;
  lng: number;
  gnssAccuracyM: number;
  surveyTimestamp: string;
  notes: string;
}

export interface MobileFieldCapturePhotoInput {
  inspectionId: string;
  dataBase64: string;
  caption: string;
  compassHeadingDeg: number;
  sha256Hash: string;
  photoTimestamp: string;
}

export interface MobileFieldCapturePayload {
  packageUuid: string;
  inspections: MobileFieldCaptureInspectionInput[];
  photos: MobileFieldCapturePhotoInput[];
}

export interface CoordinateValidationResult {
  valid: boolean;
  code?: 'NON_NUMERIC' | 'NULL_ISLAND' | 'OUT_OF_WESTERN_CAPE_BOUNDS';
  error?: string;
}

export type SurveyFetcher = typeof fetchWithAuthRetry;

/**
 * Validates an EPSG:4326 [longitude, latitude] coordinate against Null Island
 * and Western Cape bounding box invariants matching surveyRoutes.ts.
 */
export function validateWesternCapeLngLat(lng: number, lat: number): CoordinateValidationResult {
  if (!isWithinWgs84Bounds(lng, lat)) {
    return {
      valid: false,
      code: 'NON_NUMERIC',
      error: 'Coordinates must be valid numeric EPSG:4326 [longitude, latitude] values.',
    };
  }

  if (isNullIsland(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    return {
      valid: false,
      code: 'NULL_ISLAND',
      error: `Null Island coordinate [${lng.toFixed(5)}, ${lat.toFixed(5)}] rejected. Wait for a valid GPS fix.`,
    };
  }

  if (
    lng < WESTERN_CAPE_BOUNDS.minLng ||
    lng > WESTERN_CAPE_BOUNDS.maxLng ||
    lat < WESTERN_CAPE_BOUNDS.minLat ||
    lat > WESTERN_CAPE_BOUNDS.maxLat
  ) {
    return {
      valid: false,
      code: 'OUT_OF_WESTERN_CAPE_BOUNDS',
      error: `Location [${lng.toFixed(4)}, ${lat.toFixed(4)}] is outside Western Cape bounds (lng 16.0–25.0, lat -35.5 to -28.0).`,
    };
  }

  return { valid: true };
}

/**
 * Returns true when the caller's role is permitted to approve/reject field inspections.
 * Note: server-side RBAC on POST /api/survey/inspections/:id/qa-review is authoritative.
 */
export function canPerformSurveyQaReview(role: string | null | undefined): boolean {
  return role === 'tenant_admin' || role === 'super_admin';
}

function buildSurveyHeaders(tenantId?: string | null, includeJsonContentType = false): HeadersInit {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  const trimmedTenant = typeof tenantId === 'string' ? tenantId.trim() : '';
  if (trimmedTenant) {
    headers['x-tenant-id'] = trimmedTenant;
  }
  return headers;
}

async function parseErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as { error?: string; message?: string };
    if (typeof data?.error === 'string' && data.error.trim()) {
      return data.error.trim();
    }
    if (typeof data?.message === 'string' && data.message.trim()) {
      return data.message.trim();
    }
  } catch {
    // Ignore non-JSON error responses
  }
  return `${fallback} (HTTP ${response.status})`;
}

/**
 * Converts a File/Blob or ArrayBuffer to a base64 string without stack overflow on large buffers.
 */
export async function blobToBase64(input: Blob | Uint8Array): Promise<string> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(await input.arrayBuffer());
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/**
 * Uploads a QField ZIP archive to POST /api/survey/import-package.
 */
export async function importSurveyZipPackage(
  file: Blob,
  options?: { tenantId?: string | null; fetcher?: SurveyFetcher }
): Promise<SurveyImportResponse> {
  const fetcher = options?.fetcher ?? fetchWithAuthRetry;
  const packageBase64 = await blobToBase64(file);

  const response = await fetcher('/api/survey/import-package', {
    method: 'POST',
    headers: buildSurveyHeaders(options?.tenantId, true),
    body: JSON.stringify({ packageBase64 }),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'QField package import failed'));
  }

  return (await response.json()) as SurveyImportResponse;
}

/**
 * Uploads a structured mobile field-capture JSON payload to POST /api/survey/import-package.
 */
export async function importSurveyJsonPayload(
  payload: MobileFieldCapturePayload,
  options?: { tenantId?: string | null; fetcher?: SurveyFetcher }
): Promise<SurveyImportResponse> {
  for (const insp of payload.inspections) {
    const check = validateWesternCapeLngLat(insp.lng, insp.lat);
    if (!check.valid) {
      throw new Error(check.error || 'Invalid field capture coordinates.');
    }
  }

  const fetcher = options?.fetcher ?? fetchWithAuthRetry;
  const response = await fetcher('/api/survey/import-package', {
    method: 'POST',
    headers: buildSurveyHeaders(options?.tenantId, true),
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Field capture sync failed'));
  }

  return (await response.json()) as SurveyImportResponse;
}

/**
 * Fetches persisted field inspection history for a parcel via GET /api/survey/inspections/:parcelId.
 */
export async function fetchParcelInspections(
  parcelId: string,
  options?: { tenantId?: string | null; fetcher?: SurveyFetcher }
): Promise<ParcelInspectionsResponse> {
  const cleanId = parcelId.trim();
  if (!cleanId) {
    return { parcelId: '', tenantId: options?.tenantId ?? '', count: 0, inspections: [] };
  }

  const fetcher = options?.fetcher ?? fetchWithAuthRetry;
  const response = await fetcher(`/api/survey/inspections/${encodeURIComponent(cleanId)}`, {
    method: 'GET',
    headers: buildSurveyHeaders(options?.tenantId, false),
  });

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'Failed to load parcel inspections'));
  }

  return (await response.json()) as ParcelInspectionsResponse;
}

/**
 * Submits a QA approval or rejection for a field inspection via POST /api/survey/inspections/:id/qa-review.
 */
export async function submitInspectionQaReview(
  inspectionId: string,
  qaStatus: 'approved' | 'rejected',
  qaNotes: string,
  options?: { tenantId?: string | null; fetcher?: SurveyFetcher }
): Promise<QaReviewResponse> {
  const fetcher = options?.fetcher ?? fetchWithAuthRetry;
  const response = await fetcher(
    `/api/survey/inspections/${encodeURIComponent(inspectionId)}/qa-review`,
    {
      method: 'POST',
      headers: buildSurveyHeaders(options?.tenantId, true),
      body: JSON.stringify({ qaStatus, qaNotes: qaNotes.trim() }),
    }
  );

  if (!response.ok) {
    throw new Error(await parseErrorMessage(response, 'QA review submission failed'));
  }

  return (await response.json()) as QaReviewResponse;
}

/**
 * Resolves a photo blobPath (e.g. /uploads/survey/<tenant>/<uuid>.jpg) to its
 * tenant-scoped authenticated API photo endpoint.
 */
export function resolveSurveyPhotoApiUrl(blobPath: string): string | null {
  if (!blobPath || typeof blobPath !== 'string') return null;
  const segments = blobPath.split('/').filter(Boolean);
  const filename = segments[segments.length - 1];
  if (
    !filename ||
    filename === '.' ||
    filename === '..' ||
    filename.includes('..') ||
    !/^[a-zA-Z0-9._-]+$/.test(filename)
  ) {
    return null;
  }
  return `/api/survey/photos/${encodeURIComponent(filename)}`;
}
