/**
 * ============================================================
 * FILE: src/server/routes/industrialScorecardRoutes.ts
 * PURPOSE:
 *   Express route handler factory for
 *   `GET /api/planning/parcel/:id/industrial-scorecard`, joining live
 *   substation capacity, truck freight routing, CoCT DMS 2015 industrial
 *   zoning/yard checks, PM10 air quality, and deterministic NEMA EIA flags.
 *
 * RESPONSIBILITIES:
 *   - Validate parcel identifier and EPSG:4326 [lng, lat] coordinates (reject [0, 0])
 *   - Resolve parcel metadata from the cadastre store or validated query parameters
 *   - Parse optional costing ('truck' | 'auto') and EIA threshold query inputs
 *   - Delegate to evaluateIndustrialSitingScorecard() with fail-closed error handling
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind `planningLimiter` and `requireAuth()`.
 *
 * KEY ELEMENTS:
 *   - createIndustrialScorecardHandler()
 *   - IndustrialScorecardRouteDependencies
 *
 * DEPENDENCIES:
 *   - express (Request, Response)
 *   - ../../services/planning/IndustrialSitingScorecardService
 *   - ../../utils/coordinateGuards
 *
 * DATA FLOW:
 *   Input: GET /api/planning/parcel/:id/industrial-scorecard?lng=&lat=&zoning=&areaSqm=&costing=
 *   Output: { success: true, data: IndustrialSitingScorecard } or 400/404/500 JSON error
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for Industrial and Data-Centre Parcel Scorecard.
 * ============================================================
 */

import type { Request, Response } from 'express';
import {
  evaluateIndustrialSitingScorecard,
  IndustrialScorecardInputError,
  type IndustrialScorecardDependencies,
} from '../../services/planning/IndustrialSitingScorecardService';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards';

export interface IndustrialScorecardParcelRecord {
  id: string;
  sg26Code?: string;
  erfNumber?: string;
  zoning?: string;
  areaSqm?: number;
  center?: { lng: number; lat: number } | [number, number];
  coordinates?: [number, number] | [number, number][][];
  properties?: Record<string, unknown>;
}

export interface IndustrialScorecardRouteDependencies {
  resolveParcel: (parcelId: string) => IndustrialScorecardParcelRecord | undefined;
  assertPlanningId?: (parcelId: string) => void;
  scorecardDeps?: IndustrialScorecardDependencies;
}

function parseOptionalFiniteNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function parseQueryString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function createIndustrialScorecardHandler(
  deps: IndustrialScorecardRouteDependencies
) {
  return async (req: Request, res: Response): Promise<void> => {
    const rawId = typeof req.params?.id === 'string' ? req.params.id.trim() : '';
    if (!rawId) {
      res.status(400).json({
        success: false,
        code: 'INVALID_PARCEL_ID',
        error: 'A valid parcel identifier is required.',
      });
      return;
    }

    if (deps.assertPlanningId) {
      try {
        deps.assertPlanningId(rawId);
      } catch (err) {
        res.status(400).json({
          success: false,
          code: 'INVALID_PARCEL_ID',
          error: err instanceof Error ? err.message : 'Invalid parcel identifier.',
        });
        return;
      }
    }

    const parcel = deps.resolveParcel(rawId);

    const queryLng = parseOptionalFiniteNumber(req.query?.lng);
    const queryLat = parseOptionalFiniteNumber(req.query?.lat);
    const hasQueryCoords = req.query?.lng !== undefined || req.query?.lat !== undefined;

    let coordsCandidate: [number, number] | { lng: number; lat: number } | null = null;
    if (hasQueryCoords) {
      if (queryLng === null || queryLat === null) {
        res.status(400).json({
          success: false,
          code: 'INVALID_COORDINATES',
          error: 'Both lng and lat query parameters must be valid finite numbers.',
        });
        return;
      }
      coordsCandidate = [queryLng, queryLat];
    } else if (parcel?.center) {
      coordsCandidate = parcel.center;
    } else if (
      Array.isArray(parcel?.coordinates) &&
      parcel.coordinates.length === 2 &&
      typeof parcel.coordinates[0] === 'number' &&
      typeof parcel.coordinates[1] === 'number'
    ) {
      coordsCandidate = [parcel.coordinates[0], parcel.coordinates[1]];
    }

    if (!parcel && !coordsCandidate) {
      res.status(404).json({
        success: false,
        code: 'PARCEL_NOT_FOUND',
        error: 'Parcel not found and no valid coordinates were supplied.',
      });
      return;
    }

    const validCoords = extractValidLngLat(coordsCandidate, NULL_ISLAND_EPSILON_1E4);
    if (!validCoords) {
      res.status(400).json({
        success: false,
        code: 'INVALID_COORDINATES',
        error: 'Valid EPSG:4326 [lng, lat] coordinates outside Null Island [0, 0] are required.',
      });
      return;
    }

    const zoningCode =
      parseQueryString(req.query?.zoning) ??
      parseQueryString(parcel?.zoning) ??
      parseQueryString(parcel?.properties?.zoning) ??
      'GI1';

    const queryArea = parseOptionalFiniteNumber(req.query?.areaSqm);
    const parcelArea =
      parseOptionalFiniteNumber(parcel?.areaSqm) ??
      parseOptionalFiniteNumber(parcel?.properties?.extentM2) ??
      parseOptionalFiniteNumber(parcel?.properties?.areaSqm);
    const erfAreaSqm = queryArea !== null && queryArea > 0 ? queryArea : parcelArea ?? 0;

    const parcelSg26 =
      parseQueryString(req.query?.sg26) ??
      parseQueryString(parcel?.sg26Code) ??
      parseQueryString(parcel?.properties?.sg26Code) ??
      (rawId.length >= 21 ? rawId : null);

    const rawCosting = parseQueryString(req.query?.costing)?.toLowerCase();
    const costing: 'truck' | 'auto' = rawCosting === 'auto' ? 'auto' : 'truck';

    const proposedGeneratorMw = parseOptionalFiniteNumber(req.query?.generatorMw);
    const proposedFuelStorageM3 = parseOptionalFiniteNumber(req.query?.fuelStorageM3);
    const proposedAmmoniaTonnes = parseOptionalFiniteNumber(req.query?.ammoniaTonnes);

    try {
      const data = await evaluateIndustrialSitingScorecard(
        {
          parcelId: parcel?.id ?? rawId,
          parcelSg26,
          coordinates: validCoords,
          zoningCode,
          erfAreaSqm,
          costing,
          proposedGeneratorMw,
          proposedFuelStorageM3,
          proposedAmmoniaTonnes,
        },
        deps.scorecardDeps
      );

      res.status(200).json({
        success: true,
        data,
      });
    } catch (err) {
      if (err instanceof IndustrialScorecardInputError) {
        res.status(400).json({
          success: false,
          code: err.code,
          error: err.message,
        });
        return;
      }
      res.status(500).json({
        success: false,
        code: 'INDUSTRIAL_SCORECARD_ERROR',
        error: 'Unable to compute industrial siting scorecard at this time.',
      });
    }
  };
}
