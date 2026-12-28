/**
 * ============================================================
 * FILE: src/services/planning/UrbanChangeDetectionService.ts
 * PURPOSE:
 *   Urban growth and settlement footprint change detection service.
 *   Queries verified live datasets via DatasetAdapterService and
 *   supports human planner verification workflows on live records,
 *   returning empty / DATA_UNAVAILABLE payloads when no change
 *   detection provider is connected — never hardcoded Retreat fixtures.
 *
 * RESPONSIBILITIES:
 *   - Query live observation/change layers via DatasetAdapterService
 *   - Enforce mandatory human planner verification before confirming changes
 *   - Never label detected changes as legally authorized or unauthorized
 *   - Return structured DATA_UNAVAILABLE status when live data is absent
 *
 * ARCHITECTURE ROLE:
 *   Remote sensing and spatial monitoring service powering the
 *   Urban Change Studio in /app/planning.
 *
 * KEY ELEMENTS:
 *   - getObservationsWithStatus(suburb, verificationFilter, bbox, queryOptions)
 *   - getObservations(suburb, verificationFilter, bbox, queryOptions)
 *   - updateVerification(observationId, status, plannerUid)
 *
 * DEPENDENCIES:
 *   - @/types/planning (UrbanChangeObservation, VerificationStatus, PlanningDataStatus)
 *   - ./DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     Optional suburb filter, verification filter, bounding box, query options
 *   Output:
 *     Live UrbanChangeObservation[] or structured DATA_UNAVAILABLE payload
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-12-28: Removed all 3 hardcoded Cafda Village / Retreat fixture
 *     observations. Wired live DatasetAdapterService queries with honest
 *     DATA_UNAVAILABLE degradation when unbacked.
 *
 * AI AGENT NOTES:
 *   - Strictly for infrastructure planning and service delivery; NEVER punitive enforcement.
 * ============================================================
 */

import {
  UrbanChangeObservation,
  VerificationStatus,
  ChangeCategory,
  PlanningDataStatus,
} from '@/types/planning';
import {
  DatasetAdapterService,
  BoundingBox,
  DatasetQueryOptions,
  DatasetOriginTier,
} from './DatasetAdapterService';

export interface UrbanChangeResult {
  dataStatus: PlanningDataStatus;
  originTier: DatasetOriginTier;
  observations: UrbanChangeObservation[];
  unavailableReason?: string;
}

export class UrbanChangeDetectionService {
  // Verification overrides recorded by planners during active sessions for live observations
  private static verificationOverrides = new Map<
    string,
    { status: VerificationStatus; verifiedBy: string; verifiedAt: string }
  >();

  // In-memory index of live observations fetched in the current runtime (never pre-seeded with fixtures)
  private static liveObservationsIndex = new Map<string, UrbanChangeObservation>();

  /**
   * Fetches change observations from verified live datasets, returning
   * DATA_UNAVAILABLE when no live change-detection layer is connected.
   */
  public static async getObservationsWithStatus(
    suburb?: string,
    verificationFilter?: VerificationStatus,
    bbox?: BoundingBox,
    queryOptions: DatasetQueryOptions = {}
  ): Promise<UrbanChangeResult> {
    const queryRes = await DatasetAdapterService.queryFeaturesWithMeta(
      'coct_informal_settlements',
      bbox,
      100,
      queryOptions
    );

    if (queryRes.originTier === 'unavailable') {
      return {
        dataStatus: 'DATA_UNAVAILABLE',
        originTier: 'unavailable',
        observations: [],
        unavailableReason:
          queryRes.unavailableReason ??
          'DATA_UNAVAILABLE: Live multi-temporal urban change detection dataset is not connected.',
      };
    }

    let list: UrbanChangeObservation[] = queryRes.features.map((f) => {
      const coords: [number, number] =
        f.geometryType === 'Point' && Array.isArray(f.coordinates)
          ? [Number(f.coordinates[0]), Number(f.coordinates[1])]
          : [
              Number((f.coordinates as any)?.[0]?.[0]?.[0]),
              Number((f.coordinates as any)?.[0]?.[0]?.[1]),
            ];
      DatasetAdapterService.validateCoordinates(coords);

      const override = this.verificationOverrides.get(f.id);
      const obs: UrbanChangeObservation = {
        id: f.id,
        clusterId: typeof f.properties.clusterId === 'string' ? f.properties.clusterId : undefined,
        suburb: typeof f.properties.suburb === 'string' ? f.properties.suburb : suburb || 'Cape Town',
        coordinates: coords,
        polygon: f.geometryType === 'Polygon' ? (f.coordinates as [number, number][][]) : undefined,
        baselineDate: String(f.properties.baselineDate ?? ''),
        observationDate: String(f.properties.observationDate ?? queryRes.retrievedAt.slice(0, 10)),
        changeCategory: (f.properties.changeCategory as ChangeCategory) ?? 'settlement_expansion',
        confidence: Number(f.properties.confidence ?? 0.5),
        areaChangeM2: Number(f.properties.areaChangeM2 ?? 0),
        estimatedUnitsShift:
          typeof f.properties.estimatedUnitsShift === 'number'
            ? f.properties.estimatedUnitsShift
            : undefined,
        verificationStatus: override?.status ?? ((f.properties.verificationStatus as VerificationStatus) || 'unverified'),
        verifiedBy: override?.verifiedBy,
        verifiedAt: override?.verifiedAt,
        evidenceId: `adapter:coct_informal_settlements:${queryRes.originTier}`,
        notes: typeof f.properties.notes === 'string' ? f.properties.notes : undefined,
      };
      this.liveObservationsIndex.set(obs.id, obs);
      return obs;
    });

    if (suburb) {
      const tokens = suburb.toLowerCase().split(/[\s,/]+/).filter((w) => w.length > 2);
      list = list.filter((o) => {
        const sub = o.suburb.toLowerCase();
        return tokens.length === 0 || tokens.some((t) => sub.includes(t)) || sub.includes(suburb.toLowerCase());
      });
    }

    if (verificationFilter) {
      list = list.filter((o) => o.verificationStatus === verificationFilter);
    }

    return {
      dataStatus: 'AVAILABLE',
      originTier: queryRes.originTier,
      observations: list,
    };
  }

  /**
   * Fetches change observations comparing two time epochs.
   * Returns an empty array when live change-detection data is unavailable.
   */
  public static async getObservations(
    suburb?: string,
    verificationFilter?: VerificationStatus,
    bbox?: BoundingBox,
    queryOptions: DatasetQueryOptions = {}
  ): Promise<UrbanChangeObservation[]> {
    const res = await this.getObservationsWithStatus(suburb, verificationFilter, bbox, queryOptions);
    return res.observations;
  }

  /**
   * Updates verification status for a live detected observation (human planner validation).
   */
  public static updateVerification(
    observationId: string,
    status: VerificationStatus,
    plannerUid: string
  ): UrbanChangeObservation | null {
    const item = this.liveObservationsIndex.get(observationId);
    if (!item) return null;

    const verifiedAt = new Date().toISOString();
    item.verificationStatus = status;
    item.verifiedBy = plannerUid;
    item.verifiedAt = verifiedAt;
    this.verificationOverrides.set(observationId, { status, verifiedBy: plannerUid, verifiedAt });
    return item;
  }
}
