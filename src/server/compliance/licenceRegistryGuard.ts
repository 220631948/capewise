/**
 * ============================================================
 * FILE: src/server/compliance/licenceRegistryGuard.ts
 * PURPOSE:
 *   Runtime dataset licence registry guard driven directly by
 *   docs/planning/08-licence-registry.json. Loads and validates the
 *   registry once at startup and fails closed whenever a dataset is
 *   missing, restricted, unknown, unverified, or pending review.
 *
 * RESPONSIBILITIES:
 *   - Load and validate docs/planning/08-licence-registry.json once at startup
 *     (preferring the live file on disk when present, falling back to the
 *     esbuild-bundled JSON import so dist/server.cjs works standalone)
 *   - Expose isDatasetCleared(datasetId) and assertDatasetCleared(datasetId)
 *   - Expose getDatasetLicenceEntry(datasetId) and structured 503 payloads
 *     with code 'DATASET_LICENCE_BLOCKED' and reason 'licence-blocked'
 *
 * ARCHITECTURE ROLE:
 *   Shared server-side compliance authority consumed by server.ts,
 *   screeningTileService.ts, solarReportHandlers.ts, geminiRoutes.ts,
 *   and cctCadastreProxyRoute.ts.
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *   - docs/planning/08-licence-registry.json (bundled fallback)
 * ============================================================
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import bundledRegistry from '../../../docs/planning/08-licence-registry.json' with { type: 'json' };

export interface LicenceRegistryEntry {
  id: string;
  provider?: string;
  dataset?: string;
  commercialRights?: string;
  redistribution?: string;
  status: string;
  licence: string;
  reviewRequired: boolean;
  commercialUse: string;
  attribution?: string;
  notes?: string;
  runtimeBlocked?: boolean;
}

export interface LicenceRegistryDocument {
  registryVersion?: number;
  lastUpdated?: string;
  source?: string;
  datasets: Record<string, LicenceRegistryEntry>;
  gateRules?: {
    failOnStatus?: string[];
    warnOnStatus?: string[];
    passOnStatus?: string[];
  };
}

export interface DatasetLicenceBlockedPayload {
  status: 'unavailable';
  error: string;
  code: 'DATASET_LICENCE_BLOCKED';
  reason: 'licence-blocked';
  datasetId: string;
  dataset?: string;
  commercialUse?: string;
  licence?: string;
}

const BLOCKED_COMMERCIAL_USE = new Set(['blocked-pending-review', 'unverified']);
const ALLOWED_COMMERCIAL_USE = new Set(['permitted', 'permitted-with-attribution']);
const BLOCKED_LICENCES = new Set(['restricted', 'unknown']);
const BLOCKED_STATUSES = new Set(['restricted', 'unknown']);

export class DatasetLicenceBlockedError extends Error {
  public readonly status = 503;
  public readonly code = 'DATASET_LICENCE_BLOCKED' as const;
  public readonly reason = 'licence-blocked' as const;
  public readonly datasetId: string;
  public readonly entry: LicenceRegistryEntry | null;

  constructor(datasetId: string, entry: LicenceRegistryEntry | null) {
    const label = entry?.dataset ? `${datasetId} (${entry.dataset})` : datasetId;
    super(`Dataset ${label} is not cleared for commercial use in the licence registry.`);
    this.name = 'DatasetLicenceBlockedError';
    this.datasetId = datasetId;
    this.entry = entry;
  }

  public toPayload(): DatasetLicenceBlockedPayload {
    return buildDatasetLicenceBlockedPayload(this.datasetId, this.entry);
  }
}

function validateRegistryDocument(raw: unknown): LicenceRegistryDocument | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const candidate = raw as { datasets?: unknown };
  if (!candidate.datasets || typeof candidate.datasets !== 'object' || Array.isArray(candidate.datasets)) {
    return null;
  }
  return candidate as LicenceRegistryDocument;
}

function loadStartupRegistry(): LicenceRegistryDocument | null {
  const runtimePath = path.resolve(process.cwd(), 'docs', 'planning', '08-licence-registry.json');
  if (existsSync(runtimePath)) {
    try {
      const parsed = JSON.parse(readFileSync(runtimePath, 'utf8'));
      return validateRegistryDocument(parsed);
    } catch {
      // Fail closed if the registry on disk is unreadable or malformed.
      return null;
    }
  }
  return validateRegistryDocument(bundledRegistry);
}

const startupRegistry: LicenceRegistryDocument | null = loadStartupRegistry();
let testRegistryOverride: LicenceRegistryDocument | null | undefined = undefined;

function getActiveRegistry(): LicenceRegistryDocument | null {
  if (testRegistryOverride !== undefined) {
    return testRegistryOverride;
  }
  return startupRegistry;
}

/**
 * Evaluates a single registry entry against the fail-closed commercial
 * clearance rules.
 */
export function isEntryCleared(entry: LicenceRegistryEntry | null | undefined): boolean {
  if (!entry || typeof entry !== 'object') {
    return false;
  }
  const commercialUse = typeof entry.commercialUse === 'string' ? entry.commercialUse.trim().toLowerCase() : '';
  const licence = typeof entry.licence === 'string' ? entry.licence.trim().toLowerCase() : '';
  const status = typeof entry.status === 'string' ? entry.status.trim().toLowerCase() : '';

  if (BLOCKED_COMMERCIAL_USE.has(commercialUse)) {
    return false;
  }
  if (BLOCKED_LICENCES.has(licence)) {
    return false;
  }
  if (BLOCKED_STATUSES.has(status)) {
    return false;
  }
  if (entry.reviewRequired !== false) {
    return false;
  }
  return ALLOWED_COMMERCIAL_USE.has(commercialUse);
}

/**
 * Returns the registry metadata entry for a dataset ID, or null if missing
 * or if the registry failed to load.
 */
export function getDatasetLicenceEntry(datasetId: string): LicenceRegistryEntry | null {
  const registry = getActiveRegistry();
  if (!registry || !datasetId) {
    return null;
  }
  const normalizedId = datasetId.trim();
  const entry = Object.prototype.hasOwnProperty.call(registry.datasets, normalizedId)
    ? registry.datasets[normalizedId]
    : undefined;
  return entry ?? null;
}

/**
 * Returns true ONLY when the dataset is explicitly cleared for commercial use
 * (`commercialUse` in `permitted` | `permitted-with-attribution`, `reviewRequired === false`,
 * and neither `licence` nor `status` is restricted/unknown).
 */
export function isDatasetCleared(datasetId: string): boolean {
  return isEntryCleared(getDatasetLicenceEntry(datasetId));
}

/**
 * Asserts that a dataset is cleared for commercial use, throwing a
 * DatasetLicenceBlockedError (HTTP 503) otherwise.
 */
export function assertDatasetCleared(datasetId: string): LicenceRegistryEntry {
  const entry = getDatasetLicenceEntry(datasetId);
  if (!isEntryCleared(entry)) {
    throw new DatasetLicenceBlockedError(datasetId, entry);
  }
  return entry as LicenceRegistryEntry;
}

/**
 * Builds the standardized HTTP 503 JSON payload when a route is blocked by
 * licence registry policy.
 */
export function buildDatasetLicenceBlockedPayload(
  datasetId: string,
  entry: LicenceRegistryEntry | null = getDatasetLicenceEntry(datasetId),
): DatasetLicenceBlockedPayload {
  const datasetLabel = entry?.dataset ? `${datasetId} (${entry.dataset})` : datasetId;
  return {
    status: 'unavailable',
    error: `Dataset ${datasetLabel} is blocked pending commercial licence clearance.`,
    code: 'DATASET_LICENCE_BLOCKED',
    reason: 'licence-blocked',
    datasetId,
    ...(entry?.dataset ? { dataset: entry.dataset } : {}),
    ...(entry?.commercialUse ? { commercialUse: entry.commercialUse } : {}),
    ...(entry?.licence ? { licence: entry.licence } : {}),
  };
}

/**
 * Test-only hook allowing unit/integration tests to simulate cleared,
 * blocked, or corrupted registries without mutating files on disk.
 */
export function setLicenceRegistryOverrideForTests(registry: LicenceRegistryDocument | null): void {
  testRegistryOverride = registry === null ? null : validateRegistryDocument(registry);
}

/**
 * Clears any test override and restores the startup-loaded registry.
 */
export function clearLicenceRegistryOverrideForTests(): void {
  testRegistryOverride = undefined;
}
