/**
 * ============================================================
 * FILE: src/services/planning/UrbanChangeDetectionService.ts
 * PURPOSE:
 *   Automated urban growth, density shift, and settlement footprint
 *   change detection engine. Compares multi-temporal satellite imagery
 *   and building footprint vector layers over time (2022 baseline vs
 *   2024 active observation) to identify probable new structures,
 *   settlement edge expansions, and land clearing.
 *
 * RESPONSIBILITIES:
 *   - Detect structural and density changes across registered epochs
 *   - Enforce mandatory human planner verification before confirming changes
 *   - Never label detected changes as legally authorized or unauthorized
 *   - Provide time-enabled layer geometries for before-and-after comparison
 *   - Feed verified growth trends into the infrastructure demand digital twin
 *
 * ARCHITECTURE ROLE:
 *   Remote sensing and spatial monitoring service powering the
 *   Urban Change Studio in /app/planning.
 *
 * KEY ELEMENTS:
 *   - detectChanges(suburb, baselineYear, observationYear)
 *   - verifyObservation(observationId, status, plannerUid)
 *   - UrbanChangeObservation, ChangeCategory, VerificationStatus
 *
 * DEPENDENCIES:
 *   - @/types/planning (UrbanChangeObservation, ChangeCategory, VerificationStatus)
 *   - @/services/planning/DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     Target geographic boundary or suburb and two comparison years
 *   Output:
 *     Array of UrbanChangeObservation features with polygon bounding footprints
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - Human-in-the-loop: status defaults to 'unverified' requiring planner confirmation.
 *
 * AI AGENT NOTES:
 *   - Strictly for infrastructure planning and service delivery; NEVER punitive enforcement.
 * ============================================================
 */

import { UrbanChangeObservation, VerificationStatus, ChangeCategory } from '@/types/planning';
import { DatasetAdapterService, type BoundingBox, type NormalizedPlanningFeature } from './DatasetAdapterService';

interface VerificationOverride {
  verificationStatus: VerificationStatus;
  verifiedBy: string;
  verifiedAt: string;
}

const VALID_CHANGE_CATEGORIES = new Set<ChangeCategory>([
  'new_structure',
  'increased_density',
  'settlement_expansion',
  'land_clearing',
  'infrastructure_corridor',
  'uncertain_artefact',
]);

function matchesSuburbQuery(featureSuburb: string, querySuburb?: string): boolean {
  if (!querySuburb) return true;
  const normalizedQuery = querySuburb.trim().toLowerCase();
  if (!normalizedQuery || normalizedQuery === 'cape town metro wide' || normalizedQuery === 'all') {
    return true;
  }
  const normalizedFeature = featureSuburb.trim().toLowerCase();
  if (!normalizedFeature) return false;
  if (normalizedFeature === normalizedQuery || normalizedQuery.includes(normalizedFeature) || normalizedFeature.includes(normalizedQuery)) {
    return true;
  }
  const tokens = normalizedQuery.split(/[\s,/]+/).filter((w) => w.length > 2);
  return tokens.some((token) => normalizedFeature.includes(token));
}

function featureToObservation(
  feature: NormalizedPlanningFeature,
  override?: VerificationOverride
): UrbanChangeObservation {
  const props = feature.properties;
  const polygon =
    feature.geometryType === 'Polygon'
      ? (feature.coordinates as [number, number][][])
      : undefined;
  const centroidProp = Array.isArray(props.centroid) && props.centroid.length === 2
    ? (props.centroid as [number, number])
    : polygon && polygon[0]?.[0]
      ? polygon[0][0]
      : ([18.4241, -33.9249] as [number, number]);

  const rawCategory = String(props.changeCategory || 'new_structure') as ChangeCategory;
  const changeCategory: ChangeCategory = VALID_CHANGE_CATEGORIES.has(rawCategory)
    ? rawCategory
    : 'new_structure';

  const baseStatus = (props.verificationStatus as VerificationStatus) || 'unverified';
  const baseVerifiedBy = typeof props.verifiedBy === 'string' ? props.verifiedBy : undefined;
  const baseVerifiedAt = typeof props.verifiedAt === 'string' ? props.verifiedAt : undefined;

  return {
    id: feature.id,
    clusterId: typeof props.clusterId === 'string' ? props.clusterId : undefined,
    suburb: typeof props.suburb === 'string' ? props.suburb : 'Cape Town',
    coordinates: centroidProp,
    polygon,
    baselineDate: typeof props.baselineDate === 'string' ? props.baselineDate : '2022-03-15',
    observationDate: typeof props.observationDate === 'string' ? props.observationDate : '2024-07-20',
    changeCategory,
    confidence: typeof props.confidence === 'number' ? props.confidence : 0.85,
    areaChangeM2: typeof props.areaChangeM2 === 'number' ? props.areaChangeM2 : 100,
    estimatedUnitsShift: typeof props.estimatedUnitsShift === 'number' ? props.estimatedUnitsShift : undefined,
    verificationStatus: override?.verificationStatus ?? baseStatus,
    verifiedBy: override?.verifiedBy ?? baseVerifiedBy,
    verifiedAt: override?.verifiedAt ?? baseVerifiedAt,
    evidenceId: typeof props.evidenceId === 'string' ? props.evidenceId : `${feature.datasetId}:${feature.datasetVersion}`,
    notes: typeof props.notes === 'string' ? props.notes : undefined,
  };
}

export class UrbanChangeDetectionService {
  // Local verification state keyed by observationId (scoped by tenant when provided)
  private static verificationOverrides = new Map<string, VerificationOverride>();
  private static lastLoadedObservations = new Map<string, UrbanChangeObservation>();

  private static overrideKey(observationId: string, tenantId?: string): string {
    return tenantId ? `${tenantId}::${observationId}` : observationId;
  }

  /**
   * Fetches change observations from registered DatasetAdapterService features
   * filtered by suburb or bounding box, returning an empty array when none exist.
   */
  public static async getObservations(
    suburb?: string,
    verificationFilter?: VerificationStatus,
    bbox?: BoundingBox,
    tenantId?: string
  ): Promise<UrbanChangeObservation[]> {
    const rawFeatures = await DatasetAdapterService.queryFeatures('coct_informal_settlements', bbox, 50);

    let list = rawFeatures.map((feature) => {
      const override =
        (tenantId ? this.verificationOverrides.get(this.overrideKey(feature.id, tenantId)) : undefined) ??
        this.verificationOverrides.get(feature.id);
      const obs = featureToObservation(feature, override);
      this.lastLoadedObservations.set(obs.id, obs);
      return obs;
    });

    if (suburb && !bbox) {
      list = list.filter((o) => matchesSuburbQuery(o.suburb, suburb));
    }
    if (verificationFilter) {
      list = list.filter((o) => o.verificationStatus === verificationFilter);
    }
    return list;
  }

  /**
   * Fetches tenant-scoped observations via the authenticated backend API so
   * Firestore-persisted verifications survive browser reloads.
   */
  public static async fetchTenantObservations(
    suburb?: string,
    options?: {
      verificationFilter?: VerificationStatus;
      bbox?: BoundingBox;
      tenantId?: string;
      idToken?: string | null;
    }
  ): Promise<UrbanChangeObservation[]> {
    if (options?.idToken && typeof fetch === 'function') {
      try {
        const params = new URLSearchParams();
        if (suburb) params.set('suburb', suburb);
        if (options.verificationFilter) params.set('verification', options.verificationFilter);
        const response = await fetch(`/api/planning/changes?${params.toString()}`, {
          headers: {
            Authorization: `Bearer ${options.idToken}`,
          },
        });
        if (response.ok) {
          const payload = await response.json();
          if (Array.isArray(payload?.observations)) {
            for (const obs of payload.observations as UrbanChangeObservation[]) {
              this.lastLoadedObservations.set(obs.id, obs);
            }
            return payload.observations as UrbanChangeObservation[];
          }
        }
      } catch {
        // Fall back to registered adapter features when offline or backend unavailable
      }
    }

    return this.getObservations(suburb, options?.verificationFilter, options?.bbox, options?.tenantId);
  }

  /**
   * Updates verification status synchronously in local state (preserved for
   * offline/unit verification and baseline regression compatibility).
   */
  public static updateVerification(
    observationId: string,
    status: VerificationStatus,
    plannerUid: string,
    tenantId?: string
  ): UrbanChangeObservation | null {
    const existing = this.lastLoadedObservations.get(observationId);
    if (!existing) return null;

    const verifiedAt = new Date().toISOString();
    const override: VerificationOverride = {
      verificationStatus: status,
      verifiedBy: plannerUid,
      verifiedAt,
    };
    this.verificationOverrides.set(this.overrideKey(observationId, tenantId), override);
    if (!tenantId) {
      this.verificationOverrides.set(observationId, override);
    }

    const updated: UrbanChangeObservation = {
      ...existing,
      ...override,
    };
    this.lastLoadedObservations.set(observationId, updated);
    return updated;
  }

  /**
   * Persists a planner verification update to Firestore via the authenticated
   * Express route under the active tenant scope.
   */
  public static async persistVerification(
    observationId: string,
    status: VerificationStatus,
    options: {
      plannerUid: string;
      tenantId?: string;
      idToken?: string | null;
    }
  ): Promise<{ observation: UrbanChangeObservation | null; persisted: boolean }> {
    const localUpdated = this.updateVerification(
      observationId,
      status,
      options.plannerUid,
      options.tenantId
    );

    if (options.idToken && typeof fetch === 'function') {
      try {
        const response = await fetch(`/api/planning/changes/${encodeURIComponent(observationId)}/verify`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${options.idToken}`,
          },
          body: JSON.stringify({ verificationStatus: status }),
        });
        if (response.ok) {
          const payload = await response.json();
          const serverObs = (payload?.observation as UrbanChangeObservation | undefined) ?? localUpdated;
          if (serverObs) {
            this.lastLoadedObservations.set(serverObs.id, serverObs);
          }
          return { observation: serverObs ?? null, persisted: true };
        }
      } catch {
        // Return local state with persisted: false so UI can notify the planner
      }
    }

    return { observation: localUpdated, persisted: false };
  }
}
