/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/services/solar/SolarSiteService.ts
 * PURPOSE:
 *   Domain service for solar site creation, retrieval, roof capture
 *   geometry validation, UTM Zone 34S metric calculation, and tenant
 *   isolation enforcement (PBI-046).
 *
 * RESPONSIBILITIES:
 *   - Validate roof polygon closure, vertex bounds, orientation, and area
 *   - Calculate exact metric roof area using UTM Zone 34S projection & turfArea
 *   - Enforce Cape Town spatial bounds (-34.5..-33.5 lat, 18.2..19.2 lon)
 *   - Enforce strict cross-tenant isolation for all site queries
 *   - Provide Express route handler adapters for server.ts
 *
 * ARCHITECTURE ROLE:
 *   Domain service powering /api/solar/sites endpoints and the Solar UI.
 *
 * DEPENDENCIES:
 *   - ./roofAreaGeometry.ts (UTM 34S projection & roof area calculation)
 *   - node:crypto
 * ============================================================
 */

import { safeErrorMessage } from '../../server/http/sendSafeError.ts';
import crypto from 'node:crypto';
import type express from 'express';
import {
  projectWgs84ToUtm34S,
  calculateUtm34SPlanarArea,
  calculateRoofAreaM2,
} from './roofAreaGeometry.ts';
import {
  SolarCrs,
  Position2D,
  RoofCapture,
  SolarSite,
  CreateRoofCaptureInput,
  CreateSolarSiteInput,
  UpdateSolarSiteInput,
  SOLAR_GEOMETRY_CONSTRAINTS,
  isWithinCapeTownBounds,
} from '../../types/solar.ts';
import {
  MIN_SOLAR_RADIATION_KWH_M2_YEAR,
  MAX_SOLAR_RADIATION_KWH_M2_YEAR,
  MIN_BREAKER_RATING_KVA,
  MAX_BREAKER_RATING_KVA,
} from './solarReportDefaults.ts';

function validateSolarRadiationAttribute(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < MIN_SOLAR_RADIATION_KWH_M2_YEAR ||
    value > MAX_SOLAR_RADIATION_KWH_M2_YEAR
  ) {
    throw new SolarValidationError(
      `Annual solar radiation must be a finite number between ${MIN_SOLAR_RADIATION_KWH_M2_YEAR} and ${MAX_SOLAR_RADIATION_KWH_M2_YEAR} kWh/m²/year`,
      'INVALID_SOLAR_RADIATION'
    );
  }
  return value;
}

function validateBreakerRatingAttribute(value: unknown): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < MIN_BREAKER_RATING_KVA ||
    value > MAX_BREAKER_RATING_KVA
  ) {
    throw new SolarValidationError(
      `Main circuit breaker rating must be a finite number between ${MIN_BREAKER_RATING_KVA} and ${MAX_BREAKER_RATING_KVA} kVA`,
      'INVALID_BREAKER_RATING'
    );
  }
  return value;
}

export { projectWgs84ToUtm34S, calculateUtm34SPlanarArea, calculateRoofAreaM2 };

export class SolarValidationError extends Error {
  public readonly code: string;
  public readonly details?: unknown;

  constructor(message: string, code = 'SOLAR_VALIDATION_ERROR', details?: unknown) {
    super(message);
    this.name = 'SolarValidationError';
    this.code = code;
    this.details = details;
  }
}

export class SolarSiteService {
  private readonly sites = new Map<string, SolarSite>();

  /**
   * Validates a single roof capture geometry and parameters.
   */
  public validateRoofCapture(input: CreateRoofCaptureInput): RoofCapture {
    const coords = input.coordinates;
    if (!Array.isArray(coords) || coords.length === 0) {
      throw new SolarValidationError('Roof capture must contain at least one linear ring', 'EMPTY_COORDINATES');
    }

    const exteriorRing = coords[0];
    if (!Array.isArray(exteriorRing) || exteriorRing.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) {
      throw new SolarValidationError(
        `Exterior ring must contain at least ${SOLAR_GEOMETRY_CONSTRAINTS.minVertices} coordinates (3 distinct vertices + closure)`,
        'INSUFFICIENT_VERTICES'
      );
    }

    // Check closure
    const first = exteriorRing[0];
    const last = exteriorRing[exteriorRing.length - 1];
    if (!first || !last || Math.abs(first[0] - last[0]) > 1e-7 || Math.abs(first[1] - last[1]) > 1e-7) {
      throw new SolarValidationError(
        'Roof polygon exterior ring is not closed (first and last coordinate must be identical)',
        'UNCLOSED_POLYGON'
      );
    }

    // Check Cape Town coordinate bounds for all coordinates
    for (const ring of coords) {
      for (const pt of ring) {
        if (!isWithinCapeTownBounds(pt)) {
          throw new SolarValidationError(
            `Coordinate [${pt[0]}, ${pt[1]}] is outside City of Cape Town spatial bounds (-34.5 to -33.5 lat, 18.2 to 19.2 lon)`,
            'OUT_OF_BOUNDS'
          );
        }
      }
    }

    // Metric area calculation
    const areaM2 = calculateRoofAreaM2(coords);
    if (areaM2 < SOLAR_GEOMETRY_CONSTRAINTS.minAreaM2) {
      throw new SolarValidationError(
        `Roof area (${areaM2} m²) is below the required minimum of ${SOLAR_GEOMETRY_CONSTRAINTS.minAreaM2} m²`,
        'MIN_AREA_VIOLATION',
        { areaM2, minRequired: SOLAR_GEOMETRY_CONSTRAINTS.minAreaM2 }
      );
    }
    if (areaM2 > SOLAR_GEOMETRY_CONSTRAINTS.maxAreaM2) {
      throw new SolarValidationError(
        `Roof area (${areaM2} m²) exceeds the statutory threshold of ${SOLAR_GEOMETRY_CONSTRAINTS.maxAreaM2} m²`,
        'MAX_AREA_VIOLATION',
        { areaM2, maxAllowed: SOLAR_GEOMETRY_CONSTRAINTS.maxAreaM2 }
      );
    }

    // Pitch validation
    const pitch = input.pitchDegrees ?? 15;
    if (
      !Number.isFinite(pitch) ||
      pitch < SOLAR_GEOMETRY_CONSTRAINTS.minPitchDegrees ||
      pitch > SOLAR_GEOMETRY_CONSTRAINTS.maxPitchDegrees
    ) {
      throw new SolarValidationError(
        `Roof pitch must be between ${SOLAR_GEOMETRY_CONSTRAINTS.minPitchDegrees}° and ${SOLAR_GEOMETRY_CONSTRAINTS.maxPitchDegrees}°`,
        'INVALID_PITCH'
      );
    }

    // Azimuth validation
    const azimuth = input.azimuthDegrees ?? 0;
    if (
      !Number.isFinite(azimuth) ||
      azimuth < SOLAR_GEOMETRY_CONSTRAINTS.minAzimuthDegrees ||
      azimuth > SOLAR_GEOMETRY_CONSTRAINTS.maxAzimuthDegrees
    ) {
      throw new SolarValidationError(
        `Roof azimuth must be between ${SOLAR_GEOMETRY_CONSTRAINTS.minAzimuthDegrees}° and ${SOLAR_GEOMETRY_CONSTRAINTS.maxAzimuthDegrees}°`,
        'INVALID_AZIMUTH'
      );
    }

    const crs: SolarCrs = input.crs === 'EPSG:32734' ? 'EPSG:32734' : 'EPSG:4326';
    const provenance = input.provenance || 'USER_AUTHORED';

    return {
      id: input.id || `roof_${crypto.randomUUID()}`,
      name: input.name || 'Primary Rooftop',
      coordinates: coords,
      estimatedAreaM2: areaM2,
      pitchDegrees: pitch,
      azimuthDegrees: azimuth,
      crs,
      provenance,
      createdAt: new Date().toISOString(),
    };
  }

  /**
   * Creates and persists a new SolarSite bound to the caller's tenantId.
   */
  public async createSite(tenantId: string, input: CreateSolarSiteInput): Promise<SolarSite> {
    if (!tenantId || typeof tenantId !== 'string') {
      throw new SolarValidationError('Valid tenantId is required for site creation', 'TENANT_REQUIRED');
    }
    if (!input.name || typeof input.name !== 'string' || input.name.trim() === '') {
      throw new SolarValidationError('Site name is required', 'INVALID_SITE_NAME');
    }
    if (!input.centerCoordinate || !isWithinCapeTownBounds(input.centerCoordinate)) {
      throw new SolarValidationError(
        'Site center coordinate must fall within Cape Town spatial bounds',
        'OUT_OF_BOUNDS'
      );
    }

    const validatedCaptures: RoofCapture[] = [];
    if (Array.isArray(input.roofCaptures)) {
      for (const cap of input.roofCaptures) {
        validatedCaptures.push(this.validateRoofCapture(cap));
      }
    }

    const validatedRadiation =
      input.solarRadiationKwhM2Year !== undefined && input.solarRadiationKwhM2Year !== null
        ? validateSolarRadiationAttribute(input.solarRadiationKwhM2Year)
        : undefined;
    const validatedBreaker =
      input.mainCircuitBreakerRatingKva !== undefined && input.mainCircuitBreakerRatingKva !== null
        ? validateBreakerRatingAttribute(input.mainCircuitBreakerRatingKva)
        : undefined;

    const totalRoofAreaM2 = Math.round(
      validatedCaptures.reduce((sum, r) => sum + r.estimatedAreaM2, 0) * 100
    ) / 100;

    const siteId = `solar_site_${crypto.randomUUID()}`;
    const now = new Date().toISOString();

    const site: SolarSite = {
      id: siteId,
      tenantId,
      name: input.name.trim(),
      description: input.description,
      erfNumber: input.erfNumber,
      address: input.address,
      primaryCrs: input.primaryCrs || 'EPSG:32734',
      centerCoordinate: input.centerCoordinate,
      roofCaptures: validatedCaptures,
      totalRoofAreaM2,
      ...(validatedRadiation !== undefined ? { solarRadiationKwhM2Year: validatedRadiation } : {}),
      ...(validatedBreaker !== undefined ? { mainCircuitBreakerRatingKva: validatedBreaker } : {}),
      createdAt: now,
      updatedAt: now,
    };

    this.sites.set(siteId, site);
    return site;
  }

  /**
   * Updates optional solar attributes on a tenant-owned site without recreating roof geometry.
   * Enforces the same cross-tenant isolation as getSite.
   */
  public async updateSite(
    tenantId: string,
    siteId: string,
    input: UpdateSolarSiteInput
  ): Promise<SolarSite | null> {
    if (!tenantId || !siteId) return null;
    const existing = this.sites.get(siteId);
    if (!existing || existing.tenantId !== tenantId) {
      return null;
    }

    const hasRadiation = input.solarRadiationKwhM2Year !== undefined;
    const hasBreaker = input.mainCircuitBreakerRatingKva !== undefined;
    if (!hasRadiation && !hasBreaker) {
      throw new SolarValidationError(
        'At least one updatable site attribute (solarRadiationKwhM2Year or mainCircuitBreakerRatingKva) is required',
        'INVALID_UPDATE_PAYLOAD'
      );
    }

    const validatedRadiation = hasRadiation
      ? validateSolarRadiationAttribute(input.solarRadiationKwhM2Year)
      : undefined;
    const validatedBreaker = hasBreaker
      ? validateBreakerRatingAttribute(input.mainCircuitBreakerRatingKva)
      : undefined;

    const updated: SolarSite = {
      ...existing,
      ...(validatedRadiation !== undefined ? { solarRadiationKwhM2Year: validatedRadiation } : {}),
      ...(validatedBreaker !== undefined ? { mainCircuitBreakerRatingKva: validatedBreaker } : {}),
      updatedAt: new Date().toISOString(),
    };

    this.sites.set(siteId, updated);
    return updated;
  }

  /**
   * Retrieves a solar site strictly filtered by tenantId.
   */
  public async getSite(tenantId: string, siteId: string): Promise<SolarSite | null> {
    if (!tenantId || !siteId) return null;
    const site = this.sites.get(siteId);
    if (!site) return null;
    if (site.tenantId !== tenantId) {
      return null; // Cross-tenant containment: never return another tenant's site
    }
    return site;
  }

  /**
   * Lists all solar sites belonging to a tenant.
   */
  public async listSites(tenantId: string): Promise<SolarSite[]> {
    if (!tenantId) return [];
    return Array.from(this.sites.values()).filter((s) => s.tenantId === tenantId);
  }

  /**
   * Clears internal state (useful in test lifecycle).
   */
  public clear(): void {
    this.sites.clear();
  }
}

/**
 * Express handler adapter for POST /api/solar/sites
 */
export async function handleCreateSolarSiteRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const auth = (req as any).auth;
  const tenantId = auth?.identity?.tenantId;
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const {
    name,
    description,
    erfNumber,
    address,
    primaryCrs,
    centerCoordinate,
    roofCaptures,
    solarRadiationKwhM2Year,
    mainCircuitBreakerRatingKva,
  } = req.body || {};
  if (!name || typeof name !== 'string' || name.trim() === '') {
    res.status(400).json({ error: 'Site name is required', code: 'INVALID_SITE_NAME' });
    return;
  }
  if (!centerCoordinate || !Array.isArray(centerCoordinate) || centerCoordinate.length !== 2) {
    res.status(400).json({ error: 'Valid centerCoordinate [lng, lat] is required', code: 'INVALID_COORDINATES' });
    return;
  }

  try {
    const site = await service.createSite(tenantId, {
      name: name.trim(),
      description,
      erfNumber,
      address,
      primaryCrs,
      centerCoordinate: [Number(centerCoordinate[0]), Number(centerCoordinate[1])] as Position2D,
      roofCaptures,
      solarRadiationKwhM2Year,
      mainCircuitBreakerRatingKva,
    });
    res.status(201).json({ site });
  } catch (err: any) {
    if (err instanceof SolarValidationError) {
      res.status(400).json({ error: safeErrorMessage(err, { status: 400 }), code: err.code, details: err.details });
      return;
    }
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_SITE_CREATE_ERROR' });
  }
}

/**
 * Express handler adapter for GET /api/solar/sites
 */
export async function handleListSolarSitesRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const auth = (req as any).auth;
  const tenantId = auth?.identity?.tenantId;
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  try {
    const sites = await service.listSites(tenantId);
    res.status(200).json({ sites });
  } catch (err: any) {
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_SITE_LIST_ERROR' });
  }
}

/**
 * Express handler adapter for GET /api/solar/sites/:siteId
 */
export async function handleGetSolarSiteRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const auth = (req as any).auth;
  const tenantId = auth?.identity?.tenantId;
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const siteId = String(req.params.siteId || '');
  if (!siteId) {
    res.status(400).json({ error: 'siteId parameter is required', code: 'MISSING_PARAM' });
    return;
  }

  try {
    const site = await service.getSite(tenantId, siteId);
    if (!site) {
      res.status(404).json({ error: `Solar site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ site });
  } catch (err: any) {
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_SITE_GET_ERROR' });
  }
}

/**
 * Express handler adapter for PATCH /api/solar/sites/:siteId
 */
export async function handleUpdateSolarSiteRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const auth = (req as any).auth;
  const tenantId = auth?.identity?.tenantId;
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const siteId = String(req.params.siteId || '');
  if (!siteId) {
    res.status(400).json({ error: 'siteId parameter is required', code: 'MISSING_PARAM' });
    return;
  }

  const { solarRadiationKwhM2Year, mainCircuitBreakerRatingKva } = req.body || {};

  try {
    const site = await service.updateSite(tenantId, siteId, {
      solarRadiationKwhM2Year,
      mainCircuitBreakerRatingKva,
    });
    if (!site) {
      res.status(404).json({ error: `Solar site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ site });
  } catch (err: any) {
    if (err instanceof SolarValidationError) {
      res.status(400).json({ error: safeErrorMessage(err, { status: 400 }), code: err.code, details: err.details });
      return;
    }
    res.status(500).json({
      error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }),
      code: 'SOLAR_SITE_UPDATE_ERROR',
    });
  }
}
