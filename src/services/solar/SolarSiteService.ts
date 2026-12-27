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
import crypto from 'node:crypto';
import type express from 'express';
import {
  SolarCrs,
  Position2D,
  RoofCapture,
  SolarSite,
  CreateRoofCaptureInput,
  CreateSolarSiteInput,
  UpdateRoofCaptureInput,
  UpdateSolarSiteInput,
  SOLAR_GEOMETRY_CONSTRAINTS,
  isWithinCapeTownBounds,
} from '../../types/solar.ts';
import {
  projectWgs84ToUtm34S,
  calculateUtm34SPlanarArea,
  calculateRoofAreaM2,
  validateRoofPolygonCoordinates,
} from '../../utils/solarGeometry.ts';
import { isNullIsland, NULL_ISLAND_EPSILON_1E4 } from '../../utils/coordinateGuards.ts';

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

function sumRoofAreaM2(captures: RoofCapture[]): number {
  return Math.round(captures.reduce((sum, r) => sum + r.estimatedAreaM2, 0) * 100) / 100;
}

function assertValidCenterCoordinate(coord: Position2D): void {
  if (!Array.isArray(coord) || coord.length !== 2 || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) {
    throw new SolarValidationError('Valid centerCoordinate [lng, lat] is required', 'INVALID_COORDINATES');
  }
  if (isNullIsland(coord[0], coord[1], NULL_ISLAND_EPSILON_1E4)) {
    throw new SolarValidationError(
      'Null Island [0, 0] center coordinate is not allowed',
      'NULL_ISLAND',
    );
  }
  if (!isWithinCapeTownBounds(coord)) {
    throw new SolarValidationError(
      'Site center coordinate must fall within Cape Town spatial bounds',
      'OUT_OF_BOUNDS',
    );
  }
}

export class SolarSiteService {
  private readonly sites = new Map<string, SolarSite>();

  /**
   * Validates a single roof capture geometry and parameters.
   */
  public validateRoofCapture(input: CreateRoofCaptureInput): RoofCapture {
    const validation = validateRoofPolygonCoordinates(input.coordinates);
    if (!validation.valid) {
      throw new SolarValidationError(validation.error, validation.code, validation.details);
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
      name: input.name?.trim() || 'Primary Rooftop',
      coordinates: input.coordinates,
      estimatedAreaM2: validation.areaM2,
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
    assertValidCenterCoordinate(input.centerCoordinate);

    const validatedCaptures: RoofCapture[] = [];
    if (Array.isArray(input.roofCaptures)) {
      for (const cap of input.roofCaptures) {
        validatedCaptures.push(this.validateRoofCapture(cap));
      }
    }

    const totalRoofAreaM2 = sumRoofAreaM2(validatedCaptures);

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
   * Updates an existing solar site owned by tenantId. Returns null if not found or cross-tenant.
   */
  public async updateSite(
    tenantId: string,
    siteId: string,
    input: UpdateSolarSiteInput,
  ): Promise<SolarSite | null> {
    const existing = await this.getSite(tenantId, siteId);
    if (!existing) return null;

    let nextName = existing.name;
    if (input.name !== undefined) {
      if (typeof input.name !== 'string' || input.name.trim() === '') {
        throw new SolarValidationError('Site name cannot be empty', 'INVALID_SITE_NAME');
      }
      nextName = input.name.trim();
    }

    let nextCenter = existing.centerCoordinate;
    if (input.centerCoordinate !== undefined) {
      assertValidCenterCoordinate(input.centerCoordinate);
      nextCenter = input.centerCoordinate;
    }

    let nextCaptures = existing.roofCaptures;
    if (input.roofCaptures !== undefined) {
      if (!Array.isArray(input.roofCaptures)) {
        throw new SolarValidationError('roofCaptures must be an array', 'INVALID_ROOF_CAPTURES');
      }
      nextCaptures = input.roofCaptures.map((cap) => this.validateRoofCapture(cap));
    }

    const updated: SolarSite = {
      ...existing,
      name: nextName,
      description: input.description !== undefined ? input.description : existing.description,
      erfNumber: input.erfNumber !== undefined ? input.erfNumber : existing.erfNumber,
      address: input.address !== undefined ? input.address : existing.address,
      primaryCrs: input.primaryCrs !== undefined ? input.primaryCrs : existing.primaryCrs,
      centerCoordinate: nextCenter,
      roofCaptures: nextCaptures,
      totalRoofAreaM2: sumRoofAreaM2(nextCaptures),
      updatedAt: new Date().toISOString(),
    };

    this.sites.set(siteId, updated);
    return updated;
  }

  /**
   * Deletes an existing solar site owned by tenantId. Returns false if not found or cross-tenant.
   */
  public async deleteSite(tenantId: string, siteId: string): Promise<boolean> {
    const existing = await this.getSite(tenantId, siteId);
    if (!existing) return false;
    return this.sites.delete(siteId);
  }

  /**
   * Appends a validated roof capture plane to an existing tenant-owned site.
   */
  public async addRoofCapture(
    tenantId: string,
    siteId: string,
    input: CreateRoofCaptureInput,
  ): Promise<{ site: SolarSite; roof: RoofCapture } | null> {
    const existing = await this.getSite(tenantId, siteId);
    if (!existing) return null;

    const validated = this.validateRoofCapture(input);
    const nextCaptures = [...existing.roofCaptures, validated];
    const updated: SolarSite = {
      ...existing,
      roofCaptures: nextCaptures,
      totalRoofAreaM2: sumRoofAreaM2(nextCaptures),
      updatedAt: new Date().toISOString(),
    };
    this.sites.set(siteId, updated);
    return { site: updated, roof: validated };
  }

  /**
   * Updates an existing roof capture plane on a tenant-owned site.
   */
  public async updateRoofCapture(
    tenantId: string,
    siteId: string,
    roofId: string,
    input: UpdateRoofCaptureInput,
  ): Promise<{ site: SolarSite; roof: RoofCapture } | null> {
    const existing = await this.getSite(tenantId, siteId);
    if (!existing) return null;

    const idx = existing.roofCaptures.findIndex((r) => r.id === roofId);
    if (idx === -1) return null;

    const current = existing.roofCaptures[idx];
    const validated = this.validateRoofCapture({
      id: current.id,
      name: input.name !== undefined ? input.name : current.name,
      coordinates: input.coordinates !== undefined ? input.coordinates : current.coordinates,
      pitchDegrees: input.pitchDegrees !== undefined ? input.pitchDegrees : current.pitchDegrees,
      azimuthDegrees: input.azimuthDegrees !== undefined ? input.azimuthDegrees : current.azimuthDegrees,
      crs: input.crs !== undefined ? input.crs : current.crs,
      provenance: input.provenance !== undefined ? input.provenance : current.provenance,
    });

    const mergedRoof: RoofCapture = {
      ...validated,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };

    const nextCaptures = existing.roofCaptures.map((r, i) => (i === idx ? mergedRoof : r));
    const updated: SolarSite = {
      ...existing,
      roofCaptures: nextCaptures,
      totalRoofAreaM2: sumRoofAreaM2(nextCaptures),
      updatedAt: new Date().toISOString(),
    };
    this.sites.set(siteId, updated);
    return { site: updated, roof: mergedRoof };
  }

  /**
   * Deletes a roof capture plane from a tenant-owned site.
   */
  public async deleteRoofCapture(
    tenantId: string,
    siteId: string,
    roofId: string,
  ): Promise<SolarSite | null> {
    const existing = await this.getSite(tenantId, siteId);
    if (!existing) return null;

    const exists = existing.roofCaptures.some((r) => r.id === roofId);
    if (!exists) return null;

    const nextCaptures = existing.roofCaptures.filter((r) => r.id !== roofId);
    const updated: SolarSite = {
      ...existing,
      roofCaptures: nextCaptures,
      totalRoofAreaM2: sumRoofAreaM2(nextCaptures),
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

interface AuthenticatedSolarRequest extends express.Request {
  auth?: {
    identity?: {
      tenantId?: string;
    };
  };
}

function getTenantIdFromRequest(req: express.Request): string | undefined {
  return (req as AuthenticatedSolarRequest).auth?.identity?.tenantId;
}

/**
 * Express handler adapter for POST /api/solar/sites
 */
export async function handleCreateSolarSiteRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const tenantId = getTenantIdFromRequest(req);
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
  const tenantId = getTenantIdFromRequest(req);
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
  const tenantId = getTenantIdFromRequest(req);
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
  const tenantId = getTenantIdFromRequest(req);
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const siteId = String(req.params.siteId || '');
  if (!siteId) {
    res.status(400).json({ error: 'siteId parameter is required', code: 'MISSING_PARAM' });
    return;
  }

  const body = req.body || {};
  const updateInput: UpdateSolarSiteInput = {};
  if (body.name !== undefined) updateInput.name = body.name;
  if (body.description !== undefined) updateInput.description = body.description;
  if (body.erfNumber !== undefined) updateInput.erfNumber = body.erfNumber;
  if (body.address !== undefined) updateInput.address = body.address;
  if (body.primaryCrs !== undefined) updateInput.primaryCrs = body.primaryCrs;
  if (body.centerCoordinate !== undefined) {
    if (!Array.isArray(body.centerCoordinate) || body.centerCoordinate.length !== 2) {
      res.status(400).json({ error: 'Valid centerCoordinate [lng, lat] is required', code: 'INVALID_COORDINATES' });
      return;
    }
    updateInput.centerCoordinate = [Number(body.centerCoordinate[0]), Number(body.centerCoordinate[1])] as Position2D;
  }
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
  const tenantId = getTenantIdFromRequest(req);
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
  const tenantId = getTenantIdFromRequest(req);
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const siteId = String(req.params.siteId || '');
  if (!siteId) {
    res.status(400).json({ error: 'siteId parameter is required', code: 'MISSING_PARAM' });
    return;
  }

  const { name, coordinates, pitchDegrees, azimuthDegrees, crs, provenance } = req.body || {};

  try {
    const result = await service.addRoofCapture(tenantId, siteId, {
      name,
      coordinates,
      pitchDegrees,
      azimuthDegrees,
      crs,
      provenance,
    });
    if (!result) {
      res.status(404).json({ error: `Solar site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(201).json(result);
  } catch (err: unknown) {
    if (err instanceof SolarValidationError) {
      res.status(400).json({ error: safeErrorMessage(err, { status: 400 }), code: err.code, details: err.details });
      return;
    }
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_ROOF_ADD_ERROR' });
  }
}

/**
 * Express handler adapter for PATCH /api/solar/sites/:siteId/roofs/:roofId
 */
export async function handleUpdateRoofCaptureRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const tenantId = getTenantIdFromRequest(req);
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const siteId = String(req.params.siteId || '');
  const roofId = String(req.params.roofId || '');
  if (!siteId || !roofId) {
    res.status(400).json({ error: 'siteId and roofId parameters are required', code: 'MISSING_PARAM' });
    return;
  }

  const body = req.body || {};
  const updateInput: UpdateRoofCaptureInput = {};
  if (body.name !== undefined) updateInput.name = body.name;
  if (body.coordinates !== undefined) updateInput.coordinates = body.coordinates;
  if (body.pitchDegrees !== undefined) updateInput.pitchDegrees = body.pitchDegrees;
  if (body.azimuthDegrees !== undefined) updateInput.azimuthDegrees = body.azimuthDegrees;
  if (body.crs !== undefined) updateInput.crs = body.crs;
  if (body.provenance !== undefined) updateInput.provenance = body.provenance;

  try {
    const result = await service.updateRoofCapture(tenantId, siteId, roofId, updateInput);
    if (!result) {
      res.status(404).json({ error: `Roof plane '${roofId}' on site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(200).json(result);
  } catch (err: unknown) {
    if (err instanceof SolarValidationError) {
      res.status(400).json({ error: safeErrorMessage(err, { status: 400 }), code: err.code, details: err.details });
      return;
    }
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_ROOF_UPDATE_ERROR' });
  }
}

/**
 * Express handler adapter for DELETE /api/solar/sites/:siteId/roofs/:roofId
 */
export async function handleDeleteRoofCaptureRequest(
  req: express.Request,
  res: express.Response,
  service: SolarSiteService
): Promise<void> {
  const tenantId = getTenantIdFromRequest(req);
  if (!tenantId) {
    res.status(403).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
    return;
  }

  const siteId = String(req.params.siteId || '');
  const roofId = String(req.params.roofId || '');
  if (!siteId || !roofId) {
    res.status(400).json({ error: 'siteId and roofId parameters are required', code: 'MISSING_PARAM' });
    return;
  }

  try {
    const site = await service.deleteRoofCapture(tenantId, siteId, roofId);
    if (!site) {
      res.status(404).json({ error: `Roof plane '${roofId}' on site '${siteId}' not found`, code: 'NOT_FOUND' });
      return;
    }
    res.status(200).json({ site, deletedRoofId: roofId });
  } catch (err: unknown) {
    res.status(500).json({ error: safeErrorMessage(err, { status: 500, message: 'Internal server error' }), code: 'SOLAR_ROOF_DELETE_ERROR' });
  }
}
