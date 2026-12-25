/**
 * ============================================================
 * FILE: src/types/tenantOverlay.ts
 * PURPOSE:
 *   Domain contracts and strict tenant path-confinement helpers for
 *   pre-built tenant property overlay artifacts stored in Azure Blob
 *   Storage and served via short-lived authenticated descriptors.
 *
 * RESPONSIBILITIES:
 *   - Define TenantOverlayManifest (persisted metadata, credential-free)
 *   - Define TenantOverlayDescriptor (short-lived SAS-backed client payload)
 *   - Define TileRecomputeJob (async _jobs queue contract)
 *   - Enforce tenantId allowlist and strict tenants/{tenantId}/overlays/
 *     blob key confinement
 *
 * ARCHITECTURE ROLE:
 *   Shared contract layer between the background tile worker
 *   (src/backend/tenantOverlayWorker.ts), Express descriptor routes
 *   (src/server/routes/tenantOverlayRoutes.ts), and the client overlay
 *   hook (src/hooks/useTenantOverlaySource.ts).
 *
 * KEY ELEMENTS:
 *   - TENANT_OVERLAY_SCHEMA_VERSION, TENANT_ID_PATTERN
 *   - TenantOverlayManifest, TenantOverlayDescriptor, TileRecomputeJob
 *   - isValidTenantId, buildTenantOverlayBlobPath, assertTenantOverlayBlobPath
 *   - parseTenantOverlayDescriptor
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript types and validation functions)
 *
 * DATA FLOW:
 *   Input: tenantId, version, manifest/descriptor payloads
 *   Output: validated tenant-scoped blob keys and typed contracts
 *
 * AI AGENT NOTES:
 *   - Never persist SAS query strings or storage credentials in
 *     TenantOverlayManifest.
 *   - Always call assertTenantOverlayBlobPath before uploading or minting
 *     a read SAS URL for a tenant overlay artifact.
 * ============================================================
 */

export const TENANT_OVERLAY_SCHEMA_VERSION = '1.0.0' as const;

/** Strict allowlist for tenant identifiers used in blob paths and Firestore keys. */
export const TENANT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** Strict allowlist for immutable overlay artifact versions. */
export const TENANT_OVERLAY_VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const ISO_8601_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_URL_LENGTH = 4096;

/**
 * Credential-free manifest stored in Firestore under:
 *   tenants/{tenantId}/tile_artifacts/properties_overlay
 */
export interface TenantOverlayManifest {
  schemaVersion: typeof TENANT_OVERLAY_SCHEMA_VERSION;
  tenantId: string;
  version: string;
  /** Tenant-confined Azure Blob key: tenants/{tenantId}/overlays/properties-{version}.geojson */
  blobPath: string;
  sha256: string;
  bytes: number;
  featureCount: number;
  builtAt: string;
  crs: 'EPSG:4326';
}

/**
 * Short-lived authorized descriptor returned by GET /api/tiles/tenant-overlay/descriptor.
 * Served with Cache-Control: private, no-store behind requireAuth().
 */
export interface TenantOverlayDescriptor {
  schemaVersion: typeof TENANT_OVERLAY_SCHEMA_VERSION;
  tenantId: string;
  version: string;
  /** Short-lived read-only Azure Blob SAS HTTPS URL scoped to a single tenant blob. */
  artifactUrl: string;
  expiresOn: string;
  sha256: string;
  featureCount: number;
  builtAt: string;
  crs: 'EPSG:4326';
  /** Documented eventual consistency between property writes and rebuilt overlays. */
  consistencyModel: 'eventual';
}

export type TileRecomputeJobStatus = 'pending' | 'processing' | 'completed' | 'failed';

export interface TileRecomputeJob {
  type: 'tile_recompute';
  tenantId: string;
  status: TileRecomputeJobStatus;
  affectedPoint?: { lat: number; lng: number } | null;
  reason?: string;
  version?: string;
  artifactPath?: string;
  error?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
  completedAt?: unknown;
}

export type TenantOverlayValidation<T> =
  { ok: true; value: T } | { ok: false; code: string; message: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isIso8601 = (value: unknown): value is string =>
  typeof value === 'string' && ISO_8601_PATTERN.test(value) && !Number.isNaN(Date.parse(value));

export function isValidTenantId(value: unknown): value is string {
  return typeof value === 'string' && TENANT_ID_PATTERN.test(value) && !value.includes('..');
}

export function isValidOverlayVersion(value: unknown): value is string {
  return (
    typeof value === 'string' && TENANT_OVERLAY_VERSION_PATTERN.test(value) && !value.includes('..')
  );
}

/**
 * Construct a tenant-confined Azure Blob path for a pre-built tenant overlay.
 * Throws if tenantId or version fails allowlist validation.
 */
export function buildTenantOverlayBlobPath(tenantId: string, version: string): string {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId for overlay blob path.');
  }
  if (!isValidOverlayVersion(version)) {
    throw new Error('Invalid version for overlay blob path.');
  }
  return `tenants/${tenantId}/overlays/properties-${version}.geojson`;
}

/**
 * Enforce strict tenant prefix confinement on an Azure Blob path.
 * Mirrors assertUserBlobPath() for users/{uid}/ confinement.
 */
export function assertTenantOverlayBlobPath(tenantId: string, blobPath: unknown): string {
  if (!isValidTenantId(tenantId)) {
    throw new Error('Invalid tenantId.');
  }
  if (typeof blobPath !== 'string' || !blobPath) {
    throw new Error('Invalid blobPath.');
  }
  const clean = blobPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const requiredPrefix = `tenants/${tenantId}/overlays/`;
  if (
    clean.includes('..') ||
    clean.includes('?') ||
    clean.includes('#') ||
    !clean.startsWith(requiredPrefix) ||
    !clean.endsWith('.geojson') ||
    clean.length > 512
  ) {
    throw new Error('Forbidden tenant overlay blob path.');
  }
  const fileName = clean.slice(requiredPrefix.length);
  if (
    fileName.includes('/') ||
    !/^properties-[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.geojson$/.test(fileName)
  ) {
    throw new Error('Forbidden tenant overlay blob path.');
  }
  return clean;
}

/**
 * Validate a TenantOverlayDescriptor received by the browser before mounting
 * it as a MapLibre source. Never throws.
 */
export function parseTenantOverlayDescriptor(
  input: unknown
): TenantOverlayValidation<TenantOverlayDescriptor> {
  if (!isRecord(input)) {
    return {
      ok: false,
      code: 'INVALID_DESCRIPTOR',
      message: 'Tenant overlay descriptor must be an object.',
    };
  }
  if (input.schemaVersion !== TENANT_OVERLAY_SCHEMA_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      message: 'Unsupported tenant overlay schemaVersion.',
    };
  }
  if (!isValidTenantId(input.tenantId)) {
    return {
      ok: false,
      code: 'INVALID_TENANT_ID',
      message: 'Invalid workspace identifier in overlay descriptor.',
    };
  }
  if (!isValidOverlayVersion(input.version)) {
    return {
      ok: false,
      code: 'INVALID_VERSION',
      message: 'Invalid version in overlay descriptor.',
    };
  }
  if (
    typeof input.artifactUrl !== 'string' ||
    input.artifactUrl.length === 0 ||
    input.artifactUrl.length > MAX_URL_LENGTH
  ) {
    return { ok: false, code: 'INVALID_URL', message: 'artifactUrl must be a valid https URL.' };
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(input.artifactUrl);
  } catch {
    return { ok: false, code: 'INVALID_URL', message: 'artifactUrl must be a valid https URL.' };
  }
  if (parsedUrl.protocol !== 'https:') {
    return { ok: false, code: 'INVALID_URL', message: 'artifactUrl must use https.' };
  }
  if (parsedUrl.username || parsedUrl.password || parsedUrl.hash) {
    return {
      ok: false,
      code: 'INVALID_URL',
      message: 'artifactUrl must not include userinfo or fragment.',
    };
  }
  if (!parsedUrl.pathname.includes(`/tenants/${input.tenantId}/overlays/`)) {
    return {
      ok: false,
      code: 'TENANT_PATH_MISMATCH',
      message: 'artifactUrl path must be confined to the tenant overlay prefix.',
    };
  }
  if (!isIso8601(input.expiresOn)) {
    return { ok: false, code: 'INVALID_EXPIRY', message: 'expiresOn must be ISO 8601.' };
  }
  if (typeof input.sha256 !== 'string' || !SHA256_PATTERN.test(input.sha256)) {
    return {
      ok: false,
      code: 'INVALID_SHA256',
      message: 'sha256 must be 64 lowercase hex characters.',
    };
  }
  if (
    typeof input.featureCount !== 'number' ||
    !Number.isInteger(input.featureCount) ||
    input.featureCount < 0
  ) {
    return {
      ok: false,
      code: 'INVALID_FEATURE_COUNT',
      message: 'featureCount must be a non-negative integer.',
    };
  }
  if (!isIso8601(input.builtAt)) {
    return { ok: false, code: 'INVALID_BUILT_AT', message: 'builtAt must be ISO 8601.' };
  }
  if (input.crs !== 'EPSG:4326') {
    return { ok: false, code: 'INVALID_CRS', message: 'crs must be EPSG:4326.' };
  }

  return {
    ok: true,
    value: {
      schemaVersion: TENANT_OVERLAY_SCHEMA_VERSION,
      tenantId: input.tenantId,
      version: input.version,
      artifactUrl: parsedUrl.toString(),
      expiresOn: input.expiresOn,
      sha256: input.sha256,
      featureCount: input.featureCount,
      builtAt: input.builtAt,
      crs: 'EPSG:4326',
      consistencyModel: 'eventual',
    },
  };
}
