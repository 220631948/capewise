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
 *   - @turf/area, @turf/helpers (modular Turf imports per PERF-005)
 *   - node:crypto
 * ============================================================
 */

import { safeErrorMessage } from '../../server/http/sendSafeError.ts';
import turfArea from '@turf/area';
import { polygon as turfHelpersPolygon } from '@turf/helpers';
import crypto from 'node:crypto';
import type express from 'express';
import {
  SolarCrs,
  Position2D,
  RoofCapture,
  SolarSite,
  CreateRoofCaptureInput,
  CreateSolarSiteInput,
  UpdateSolarSiteInput,
  SOLAR_GEOMETRY_CONSTRAINTS,
  isNullIslandCoordinate,
  isWithinCapeTownBounds,
} from '../../types/solar.ts';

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

/**
 * Forward projects WGS84 [lon, lat] (degrees) to UTM Zone 34S (EPSG:32734) [easting, northing] (meters).
 * Central meridian 21°E, scale factor 0.9996, false easting 500,000m, false northing 10,000,000m.
 */
export function projectWgs84ToUtm34S([lon, lat]: Position2D): [number, number] {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const k0 = 0.9996;
  const lambda0 = 21 * (Math.PI / 180);
  const falseEasting = 500000.0;
  const falseNorthing = 10000000.0;

  const phi = lat * (Math.PI / 180);
  const lambda = lon * (Math.PI / 180);
  const e2 = 2 * f - f * f;
  const ePrime2 = e2 / (1 - e2);

  const N = a / Math.sqrt(1 - e2 * Math.sin(phi) * Math.sin(phi));
  const T = Math.tan(phi) * Math.tan(phi);
  const C = ePrime2 * Math.cos(phi) * Math.cos(phi);
  const A = (lambda - lambda0) * Math.cos(phi);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * phi));

  const x =
    falseEasting +
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ePrime2) * Math.pow(A, 5)) / 120);

  const y =
    falseNorthing +
    k0 *
      (M +
        N *
          Math.tan(phi) *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ePrime2) * Math.pow(A, 6)) / 720));

  return [Math.round(x * 100) / 100, Math.round(y * 100) / 100];
}

/**
 * Calculates planar polygon area in square meters using Shoelace formula on UTM 34S coordinates.
 */
export function calculateUtm34SPlanarArea(ring: Position2D[]): number {
  if (ring.length < 4) return 0;
  const projected = ring.map(projectWgs84ToUtm34S);
  let area = 0;
  for (let i = 0; i < projected.length - 1; i++) {
    const [x1, y1] = projected[i];
    const [x2, y2] = projected[i + 1];
    area += x1 * y2 - x2 * y1;
  }
  return Math.abs(area) / 2;
}

/**
 * Calculates metric roof area in square meters using UTM Zone 34S or turfArea.
 */
export function calculateRoofAreaM2(coordinates: Position2D[][]): number {
  if (!coordinates || coordinates.length === 0 || !coordinates[0] || coordinates[0].length < 4) {
    return 0;
  }
  // Exterior ring planar area in UTM 34S
  const utmArea = calculateUtm34SPlanarArea(coordinates[0]);
  if (utmArea > 0) {
    return Math.round(utmArea * 100) / 100;
  }
  // Ellipsoidal geodesic fallback
  const poly = turfHelpersPolygon(coordinates);
  return Math.round(turfArea(poly) * 100) / 100;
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

    // Check Cape Town coordinate bounds for all coordinates (explicit Null Island rejection)
    for (const ring of coords) {
      if (!Array.isArray(ring) || ring.length < SOLAR_GEOMETRY_CONSTRAINTS.minVertices) {
        throw new SolarValidationError(
          `Linear ring must contain at least ${SOLAR_GEOMETRY_CONSTRAINTS.minVertices} coordinates`,
          'INSUFFICIENT_VERTICES'
        );
      }
      const ringFirst = ring[0];
      const ringLast = ring[ring.length - 1];
      if (!ringFirst || !ringLast || Math.abs(ringFirst[0] - ringLast[0]) > 1e-7 || Math.abs(ringFirst[1] - ringLast[1]) > 1e-7) {
        throw new SolarValidationError(
          'Roof polygon ring is not closed (first and last coordinate must be identical)',
          'UNCLOSED_POLYGON'
        );
      }
      for (const pt of ring) {
        if (isNullIslandCoordinate(pt)) {
          throw new SolarValidationError(
            'Coordinate [0, 0] (Null Island) is rejected for Cape Town solar sites',
            'NULL_ISLAND_REJECTED'
          );
        }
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
    if (!input.centerCoordinate) {
      throw new SolarValidationError(
        'Site center coordinate must fall within Cape Town spatial bounds',
        'OUT_OF_BOUNDS'
      );
    }
    if (isNullIslandCoordinate(input.centerCoordinate)) {
      throw new SolarValidationError(
        'Site center coordinate [0, 0] (Null Island) is rejected',
        'NULL_ISLAND_REJECTED'
      );
    }
    if (!isWithinCapeTownBounds(input.centerCoordinate)) {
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
      createdAt: now,
      updatedAt: now,
    };

    this.sites.set(siteId, site);
    return site;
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
   * Updates an existing solar site's metadata and/or roof captures with strict tenant isolation.
   * Returns null if the site does not exist or belongs to a different tenant.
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

    let nextName = existing.name;
    if (input.name !== undefined) {
      if (typeof input.name !== 'string' || input.name.trim() === '') {
        throw new SolarValidationError('Site name cannot be empty', 'INVALID_SITE_NAME');
      }
      nextName = input.name.trim();
    }

    let nextCenter = existing.centerCoordinate;
    if (input.centerCoordinate !== undefined) {
      if (!Array.isArray(input.centerCoordinate) || input.centerCoordinate.length !== 2) {
        throw new SolarValidationError('Valid centerCoordinate [lng, lat] is required', 'INVALID_COORDINATES');
      }
      const parsedCenter: Position2D = [Number(input.centerCoordinate[0]), Number(input.centerCoordinate[1])];
      if (isNullIslandCoordinate(parsedCenter)) {
        throw new SolarValidationError(
          'Site center coordinate [0, 0] (Null Island) is rejected',
          'NULL_ISLAND_REJECTED'
        );
      }
      if (!isWithinCapeTownBounds(parsedCenter)) {
        throw new SolarValidationError(
          'Site center coordinate must fall within Cape Town spatial bounds',
          'OUT_OF_BOUNDS'
        );
      }
      nextCenter = parsedCenter;
    }

    const now = new Date().toISOString();
    let nextCaptures = existing.roofCaptures;
    if (input.roofCaptures !== undefined) {
      if (!Array.isArray(input.roofCaptures)) {
        throw new SolarValidationError('roofCaptures must be an array', 'INVALID_ROOF_CAPTURES');
      }
      const existingById = new Map(existing.roofCaptures.map((r) => [r.id, r]));
      nextCaptures = input.roofCaptures.map((cap) => {
        const validated = this.validateRoofCapture(cap);
        const prior = cap.id ? existingById.get(cap.id) : undefined;
        return {
          ...validated,
          createdAt: prior ? prior.createdAt : validated.createdAt,
          updatedAt: now,
        };
      });
    }

    const totalRoofAreaM2 =
      Math.round(nextCaptures.reduce((sum, r) => sum + r.estimatedAreaM2, 0) * 100) / 100;

    const updated: SolarSite = {
      ...existing,
      name: nextName,
      primaryCrs: input.primaryCrs === 'EPSG:4326' || input.primaryCrs === 'EPSG:32734' ? input.primaryCrs : existing.primaryCrs,
      centerCoordinate: nextCenter,
      roofCaptures: nextCaptures,
      totalRoofAreaM2,
      updatedAt: now,
    };

    if (input.description !== undefined) {
      updated.description = input.description;
    }
    if (input.erfNumber !== undefined) {
      updated.erfNumber = input.erfNumber;
    }
    if (input.address !== undefined) {
      updated.address = input.address;
    }

    this.sites.set(siteId, updated);
    return updated;
  }

  /**
   * Deletes a solar site strictly scoped to tenantId.
   * Returns false if the site does not exist or belongs to another tenant.
   */
  public async deleteSite(tenantId: string, siteId: string): Promise<boolean> {
    if (!tenantId || !siteId) return false;
    const existing = this.sites.get(siteId);
    if (!existing || existing.tenantId !== tenantId) {
      return false;
    }
    this.sites.delete(siteId);
    return true;
  }

  /**
   * Appends a validated roof capture to an existing tenant-owned solar site and recomputes totalRoofAreaM2.
   * Returns null if the site does not exist or belongs to another tenant.
   */
  public async addRoofCapture(
    tenantId: string,
    siteId: string,
    input: CreateRoofCaptureInput
  ): Promise<{ site: SolarSite; roofCapture: RoofCapture } | null> {
    if (!tenantId || !siteId) return null;
    const existing = this.sites.get(siteId);
    if (!existing || existing.tenantId !== tenantId) {
      return null;
    }

    const validatedCapture = this.validateRoofCapture(input);
    const nextCaptures = [...existing.roofCaptures, validatedCapture];
    const totalRoofAreaM2 =
      Math.round(nextCaptures.reduce((sum, r) => sum + r.estimatedAreaM2, 0) * 100) / 100;

    const updatedSite: SolarSite = {
      ...existing,
      roofCaptures: nextCaptures,
      totalRoofAreaM2,
      updatedAt: new Date().toISOString(),
    };

    this.sites.set(siteId, updatedSite);
    return { site: updatedSite, roofCapture: validatedCapture };
  }

  /**
   * Clears internal state (useful in test lifecycle).
   */
  public clear(): void {
    this.sites.clear();
  }
}

type AuthedSolarRequest = express.Request & {
  auth?: { identity?: { tenantId?: string } };
};

/**
 * Express handler adapter for POST /api/solar/sites
 */
export async function handleCreateSolarSiteRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const auth = (req as AuthedSolarRequest).auth;
  const tenantId = auth?.identity?.tenantId;
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const { name, description, erfNumber, address, primaryCrs, centerCoordinate, roofCaptures } = req.body || {};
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
    });
    res.status(201).json({ site });
  } catch (err: unknown) {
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
  const auth = (req as AuthedSolarRequest).auth;
  const tenantId = auth?.identity?.tenantId;
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  try {
    const sites = await service.listSites(tenantId);
    res.status(200).json({ sites });
  } catch (err: unknown) {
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
  const auth = (req as AuthedSolarRequest).auth;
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
  } catch (err: unknown) {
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
  const auth = (req as AuthedSolarRequest).auth;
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

  const body = (req.body || {}) as UpdateSolarSiteInput;
  const updateInput: UpdateSolarSiteInput = {};
  if (body.name !== undefined) updateInput.name = body.name;
  if (body.description !== undefined) updateInput.description = body.description;
  if (body.erfNumber !== undefined) updateInput.erfNumber = body.erfNumber;
  if (body.address !== undefined) updateInput.address = body.address;
  if (body.primaryCrs !== undefined) updateInput.primaryCrs = body.primaryCrs;
  if (body.centerCoordinate !== undefined) updateInput.centerCoordinate = body.centerCoordinate;
  if (body.roofCaptures !== undefined) updateInput.roofCaptures = body.roofCaptures;

  try {
    const site = await service.updateSite(tenantId, siteId, updateInput);
    if (!site) {
      res.status(404).json({ error: `Solar site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ site });
  } catch (err: unknown) {
    if (err instanceof SolarValidationError) {
      res.status(400).json({ error: safeErrorMessage(err, { status: 400 }), code: err.code, details: err.details });
      return;
    }
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_SITE_UPDATE_ERROR' });
  }
}

/**
 * Express handler adapter for DELETE /api/solar/sites/:siteId
 */
export async function handleDeleteSolarSiteRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const auth = (req as AuthedSolarRequest).auth;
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
    const deleted = await service.deleteSite(tenantId, siteId);
    if (!deleted) {
      res.status(404).json({ error: `Solar site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ deleted: true, siteId });
  } catch (err: unknown) {
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_SITE_DELETE_ERROR' });
  }
}

/**
 * Express handler adapter for POST /api/solar/sites/:siteId/roofs
 */
export async function handleAddRoofCaptureRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const auth = (req as AuthedSolarRequest).auth;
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

  const body = (req.body || {}) as CreateRoofCaptureInput;
  try {
    const result = await service.addRoofCapture(tenantId, siteId, body);
    if (!result) {
      res.status(404).json({ error: `Solar site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(201).json({ site: result.site, roofCapture: result.roofCapture });
  } catch (err: unknown) {
    if (err instanceof SolarValidationError) {
      res.status(400).json({ error: safeErrorMessage(err, { status: 400 }), code: err.code, details: err.details });
      return;
    }
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_ROOF_ADD_ERROR' });
  }
}
