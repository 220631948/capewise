/**
 * ============================================================
 * FILE: src/config/licenceRegistry.ts
 * PURPOSE:
 *   Single typed runtime reader and enforcement guard backed by the
 *   canonical machine-readable licence registry
 *   (`docs/planning/08-licence-registry.json`). Resolves display labels,
 *   structured GIS provenance fields, and runtime commercial/redistribution
 *   clearance checks shared across client builds, Express routes, and tests.
 *
 * RESPONSIBILITIES:
 *   - Load canonical DATA-* entries from docs/planning/08-licence-registry.json
 *   - Resolve honest, non-misleading licence display labels from registry status
 *   - Build structured provenance metadata matching docs/GIS_DATA_GOVERNANCE.md
 *   - Enforce assertDatasetLicenceAllowed() fail-closed guardrails for
 *     commercial_export, redistribution, and preview usage contexts
 *
 * ARCHITECTURE ROLE:
 *   Shared governance module consumed by openDataCatalogService,
 *   dataset-registry, wardDemographics, geospatialProviders/*,
 *   DatasetAdapterService, and server export/dossier routes.
 *
 * KEY ELEMENTS:
 *   - CanonicalLicenceEntry, DatasetCommercialUse, LicenceUsageContext
 *   - DatasetLicenceProvenance, DatasetLicenceError
 *   - getCanonicalLicenceEntry(), resolveLicenceDisplayLabel()
 *   - resolveDatasetProvenance(), assertDatasetLicenceAllowed()
 *
 * DEPENDENCIES:
 *   - docs/planning/08-licence-registry.json
 *   - ./complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *
 * DATA FLOW:
 *   Input:  Canonical licenceDatasetId (e.g. 'DATA-019', 'DATA-028', 'DATA-033')
 *           and optional usageContext ('preview' | 'commercial_export' | 'redistribution')
 *   Output: Resolved display label, structured provenance fields, or
 *           DatasetLicenceError when a dataset is blocked for the requested context
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to eliminate free-text licence drift, surface
 *     REVIEW/unverified status accurately (e.g. DATA-028), and enforce
 *     runtime commercial/redistribution blocks on restricted datasets.
 *
 * AI AGENT NOTES:
 *   - Never auto-approve REVIEW entries in code; docs/planning/08-licence-registry.json
 *     is the sole source of truth.
 *   - Keep COCT_COMMERCIAL_CLEARANCE_APPROVED=false respected fail-closed.
 * ============================================================
 */

import licenceRegistryJson from '../../docs/planning/08-licence-registry.json' with { type: 'json' };
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from './complianceFlags';

export type DatasetCommercialUse =
  | 'permitted-with-attribution'
  | 'unverified'
  | 'blocked-pending-review'
  | 'restricted';

export type LicenceUsageContext = 'preview' | 'commercial_export' | 'redistribution';

export interface CanonicalLicenceEntry {
  id: string;
  provider: string;
  dataset: string;
  commercialRights: string;
  redistribution: string;
  status: string;
  licence: string;
  reviewRequired: boolean;
  commercialUse: DatasetCommercialUse;
  attribution: string;
  notes?: string;
}

export interface DatasetLicenceProvenance {
  licenceDatasetId: string;
  license: string;
  commercialUse: DatasetCommercialUse;
  redistributionAllowed: boolean;
  retrievedAt: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  sourceRevision: string | null;
}

export interface ProvenanceOverrides {
  retrievedAt?: string | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  sourceRevision?: string | null;
}

export interface LicenceGuardInput {
  licenceDatasetId?: string;
  datasetId?: string;
  datasetLicence?: string;
  usageContext?: LicenceUsageContext;
}

const CANONICAL_DATASETS: Record<string, CanonicalLicenceEntry> =
  (licenceRegistryJson as { datasets: Record<string, CanonicalLicenceEntry> }).datasets;

const HARD_BLOCKED_STATUSES = new Set(['restricted', 'unknown', 'blocked-pending-review']);

/**
 * Structured error thrown when a dataset is blocked by the runtime licence guard.
 */
export class DatasetLicenceError extends Error {
  public readonly code = 'DATASET_LICENCE_BLOCKED' as const;
  public readonly httpStatus = 403 as const;
  public readonly licenceDatasetId?: string;
  public readonly datasetId?: string;
  public readonly usageContext: LicenceUsageContext;

  constructor(
    message: string,
    details: {
      licenceDatasetId?: string;
      datasetId?: string;
      usageContext: LicenceUsageContext;
    }
  ) {
    super(message);
    this.name = 'DatasetLicenceError';
    this.licenceDatasetId = details.licenceDatasetId;
    this.datasetId = details.datasetId;
    this.usageContext = details.usageContext;
  }
}

/**
 * Look up a canonical dataset licence record from docs/planning/08-licence-registry.json.
 */
export function getCanonicalLicenceEntry(licenceDatasetId: string): CanonicalLicenceEntry | undefined {
  return CANONICAL_DATASETS[licenceDatasetId];
}

/**
 * List all registered canonical licence dataset IDs.
 */
export function listCanonicalLicenceDatasetIds(): string[] {
  return Object.keys(CANONICAL_DATASETS);
}

/**
 * Derive an honest, non-misleading human-readable licence label directly from
 * docs/planning/08-licence-registry.json so REVIEW and restricted rows never
 * surface open-data claims.
 */
export function resolveLicenceDisplayLabel(licenceDatasetId: string): string {
  const entry = getCanonicalLicenceEntry(licenceDatasetId);
  if (!entry) {
    return `Unregistered Dataset Licence (${licenceDatasetId || 'UNKNOWN'}) — Review Required`;
  }

  const statusNorm = entry.status.trim().toLowerCase();
  const licenceNorm = entry.licence.trim().toLowerCase();
  const commercialNorm = entry.commercialUse.trim().toLowerCase();

  if (
    licenceNorm === 'restricted' ||
    commercialNorm === 'blocked-pending-review' ||
    commercialNorm === 'restricted' ||
    HARD_BLOCKED_STATUSES.has(statusNorm)
  ) {
    return `${entry.provider} — Restricted / Review Required (Commercial Use Blocked)`;
  }

  if (statusNorm === 'review' || entry.reviewRequired || commercialNorm === 'unverified') {
    return `${entry.provider} — Review Required (Commercial Use Unverified)`;
  }

  if (licenceNorm === 'city-owned' || statusNorm === 'city-owned') {
    return 'City of Cape Town Open Data Terms of Use (Attribution Required)';
  }

  if (licenceNorm === 'open' || statusNorm === 'open') {
    return `${entry.provider} — Open Data (Attribution Required)`;
  }

  return `${entry.provider} — Custom Terms (Review Required)`;
}

/**
 * Compute whether commercial redistribution is permitted for a canonical licence entry.
 * Fail-closed: returns false for any REVIEW, restricted, unverified, blocked-pending-review,
 * or CoCT city-owned dataset while COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 */
export function isRedistributionAllowed(entry: CanonicalLicenceEntry | undefined): boolean {
  if (!entry) return false;
  const statusNorm = entry.status.trim().toLowerCase();
  const licenceNorm = entry.licence.trim().toLowerCase();
  const commercialNorm = entry.commercialUse.trim().toLowerCase();

  if (
    entry.reviewRequired ||
    statusNorm === 'review' ||
    HARD_BLOCKED_STATUSES.has(statusNorm) ||
    licenceNorm === 'restricted' ||
    commercialNorm !== 'permitted-with-attribution'
  ) {
    return false;
  }

  if (licenceNorm === 'city-owned' || statusNorm === 'city-owned') {
    return Boolean(COCT_COMMERCIAL_CLEARANCE_APPROVED);
  }

  return licenceNorm === 'open' || statusNorm === 'open';
}

/**
 * Resolve structured GIS provenance metadata from docs/planning/08-licence-registry.json
 * matching docs/GIS_DATA_GOVERNANCE.md.
 */
export function resolveDatasetProvenance(
  licenceDatasetId: string,
  overrides: ProvenanceOverrides = {}
): DatasetLicenceProvenance {
  const entry = getCanonicalLicenceEntry(licenceDatasetId);
  const commercialUse: DatasetCommercialUse = entry ? entry.commercialUse : 'unverified';

  return {
    licenceDatasetId,
    license: resolveLicenceDisplayLabel(licenceDatasetId),
    commercialUse,
    redistributionAllowed: isRedistributionAllowed(entry),
    retrievedAt: overrides.retrievedAt ?? null,
    effectiveFrom: overrides.effectiveFrom ?? null,
    effectiveTo: overrides.effectiveTo ?? null,
    sourceRevision: overrides.sourceRevision ?? null,
  };
}

/**
 * Shared runtime licence guard enforcing docs/planning/08-licence-registry.json
 * and COCT_COMMERCIAL_CLEARANCE_APPROVED across DatasetAdapterService and export routes.
 *
 * - Always fails closed when licenceDatasetId is missing or absent from the canonical registry.
 * - Allows read-only non-commercial 'preview' where permitted by 08-licence-registry.json.
 * - Blocks 'restricted', 'REVIEW', 'reviewRequired', 'unverified', and 'blocked-pending-review'
 *   datasets in 'commercial_export' and 'redistribution' contexts.
 * - Blocks CoCT 'city-owned' redistribution while COCT_COMMERCIAL_CLEARANCE_APPROVED is false.
 */
export function assertDatasetLicenceAllowed(input: LicenceGuardInput): CanonicalLicenceEntry {
  const usageContext: LicenceUsageContext = input.usageContext ?? 'preview';
  const label = input.datasetId
    ? `${input.datasetId} (${input.licenceDatasetId || 'unlinked'})`
    : input.licenceDatasetId || 'unknown-dataset';

  if (!input.licenceDatasetId) {
    throw new DatasetLicenceError(
      `Dataset "${label}" is missing a canonical licenceDatasetId and cannot be used in ${usageContext} mode.`,
      { licenceDatasetId: input.licenceDatasetId, datasetId: input.datasetId, usageContext }
    );
  }

  const entry = getCanonicalLicenceEntry(input.licenceDatasetId);
  if (!entry) {
    throw new DatasetLicenceError(
      `Dataset "${label}" references unregistered licence ID "${input.licenceDatasetId}".`,
      { licenceDatasetId: input.licenceDatasetId, datasetId: input.datasetId, usageContext }
    );
  }

  const statusNorm = entry.status.trim().toLowerCase();
  const entryLicenceNorm = entry.licence.trim().toLowerCase();
  const declaredLicenceNorm = (input.datasetLicence || '').trim().toLowerCase();
  const commercialNorm = entry.commercialUse.trim().toLowerCase();

  // Hard-blocked registry statuses are never allowed in any context.
  if (
    HARD_BLOCKED_STATUSES.has(statusNorm) ||
    entryLicenceNorm === 'unknown' ||
    entryLicenceNorm === 'blocked-pending-review'
  ) {
    throw new DatasetLicenceError(
      `Dataset "${label}" is blocked by licence status "${entry.status}" (${entry.licence}).`,
      { licenceDatasetId: entry.id, datasetId: input.datasetId, usageContext }
    );
  }

  if (usageContext === 'commercial_export' || usageContext === 'redistribution') {
    if (
      declaredLicenceNorm === 'restricted' ||
      entryLicenceNorm === 'restricted' ||
      commercialNorm === 'blocked-pending-review' ||
      commercialNorm === 'restricted'
    ) {
      throw new DatasetLicenceError(
        `Dataset "${label}" is restricted and blocked from ${usageContext} pending licence clearance.`,
        { licenceDatasetId: entry.id, datasetId: input.datasetId, usageContext }
      );
    }

    if (statusNorm === 'review' || entry.reviewRequired || commercialNorm === 'unverified') {
      throw new DatasetLicenceError(
        `Dataset "${label}" is marked ${entry.status} (${entry.commercialUse}) and blocked from ${usageContext}.`,
        { licenceDatasetId: entry.id, datasetId: input.datasetId, usageContext }
      );
    }

    if (
      usageContext === 'redistribution' &&
      (entryLicenceNorm === 'city-owned' || statusNorm === 'city-owned') &&
      !COCT_COMMERCIAL_CLEARANCE_APPROVED
    ) {
      throw new DatasetLicenceError(
        `Dataset "${label}" requires municipal commercial clearance before redistribution.`,
        { licenceDatasetId: entry.id, datasetId: input.datasetId, usageContext }
      );
    }
  }

  return entry;
}
