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
  SOLAR_GEOMETRY_CONSTRAINTS,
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

export interface SolarSiteFirestoreDb {
  collection: (name: string) => {
    doc: (id: string) => {
      set: (data: Record<string, unknown>) => Promise<unknown>;
      get: () => Promise<{ exists: boolean; data: () => unknown }>;
    };
    where: (field: string, op: string, val: unknown) => {
      get: () => Promise<{ empty: boolean; docs: Array<{ data: () => unknown }> }>;
    };
  };
}

export interface SolarSiteStore {
  saveSite(site: SolarSite): Promise<void>;
  getSiteById(siteId: string): Promise<SolarSite | null>;
  listSitesByTenant(tenantId: string): Promise<SolarSite[]>;
  clear?(): Promise<void> | void;
}

/**
 * Recursively strips `undefined` properties so Firestore does not reject
 * documents whose optional fields were omitted.
 */
function stripUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUndefinedDeep);
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, stripUndefinedDeep(entry)])
    );
  }
  return value;
}

/**
 * In-memory SolarSiteStore adapter for deterministic unit tests and local fallback.
 */
export class InMemorySolarSiteStore implements SolarSiteStore {
  private readonly sites = new Map<string, SolarSite>();

  async saveSite(site: SolarSite): Promise<void> {
    this.sites.set(site.id, structuredClone(site));
  }

  async getSiteById(siteId: string): Promise<SolarSite | null> {
    const found = this.sites.get(siteId);
    return found ? structuredClone(found) : null;
  }

  async listSitesByTenant(tenantId: string): Promise<SolarSite[]> {
    return Array.from(this.sites.values())
      .filter((s) => s.tenantId === tenantId)
      .map((s) => structuredClone(s));
  }

  clear(): void {
    this.sites.clear();
  }
}

/**
 * Firestore-backed SolarSiteStore matching ReportSealStore's repository pattern.
 * Persists tenant-scoped solar sites under `/solar_sites/{siteId}` with zero
 * customer PII and safe JSON serialization for nested GeoJSON polygon rings.
 */
export class FirestoreSolarSiteStore implements SolarSiteStore {
  private readonly collectionName = 'solar_sites';

  constructor(private readonly deps: { db: SolarSiteFirestoreDb }) {}

  private serializeForFirestore(site: SolarSite): Record<string, unknown> {
    const { roofCaptures, ...rest } = site;
    return stripUndefinedDeep({
      ...rest,
      roofCapturesJson: JSON.stringify(roofCaptures),
    }) as Record<string, unknown>;
  }

  private deserializeFromFirestore(raw: unknown): SolarSite | null {
    if (!raw || typeof raw !== 'object') return null;
    const record = raw as Record<string, unknown>;
    let roofCaptures: RoofCapture[] = [];
    if (typeof record.roofCapturesJson === 'string') {
      try {
        const parsed = JSON.parse(record.roofCapturesJson);
        if (Array.isArray(parsed)) {
          roofCaptures = parsed as RoofCapture[];
        }
      } catch {
        roofCaptures = [];
      }
    } else if (Array.isArray(record.roofCaptures)) {
      roofCaptures = record.roofCaptures as RoofCapture[];
    }

    const { roofCapturesJson: _json, ...rest } = record;
    return {
      ...(rest as unknown as Omit<SolarSite, 'roofCaptures'>),
      roofCaptures,
    };
  }

  async saveSite(site: SolarSite): Promise<void> {
    const docRef = this.deps.db.collection(this.collectionName).doc(site.id);
    await docRef.set(this.serializeForFirestore(site));
  }

  async getSiteById(siteId: string): Promise<SolarSite | null> {
    const snap = await this.deps.db.collection(this.collectionName).doc(siteId).get();
    if (!snap.exists) return null;
    return this.deserializeFromFirestore(snap.data());
  }

  async listSitesByTenant(tenantId: string): Promise<SolarSite[]> {
    const querySnap = await this.deps.db
      .collection(this.collectionName)
      .where('tenantId', '==', tenantId)
      .get();
    if (querySnap.empty || querySnap.docs.length === 0) {
      return [];
    }
    const results: SolarSite[] = [];
    for (const doc of querySnap.docs) {
      const site = this.deserializeFromFirestore(doc.data());
      if (site && site.tenantId === tenantId) {
        results.push(site);
      }
    }
    return results;
  }
}

export interface SolarSiteServiceOptions {
  /** Explicit store adapter (preferred for custom backends or tests). */
  store?: SolarSiteStore;
  /** Direct Firestore handle (wraps in FirestoreSolarSiteStore). */
  db?: SolarSiteFirestoreDb | null;
  /** Lazy Firestore handle supplier (used by server.ts where DB initializes at runtime). */
  getDb?: () => SolarSiteFirestoreDb | null;
}

export class SolarSiteService {
  private readonly explicitStore?: SolarSiteStore;
  private readonly getDb?: () => SolarSiteFirestoreDb | null;
  private readonly fallbackStore = new InMemorySolarSiteStore();

  constructor(options?: SolarSiteServiceOptions) {
    if (options?.store) {
      this.explicitStore = options.store;
    } else if (options?.db) {
      this.explicitStore = new FirestoreSolarSiteStore({ db: options.db });
    } else if (options?.getDb) {
      this.getDb = options.getDb;
    }
  }

  private resolveStore(): SolarSiteStore {
    if (this.explicitStore) {
      return this.explicitStore;
    }
    const db = this.getDb?.() ?? null;
    if (db) {
      return new FirestoreSolarSiteStore({ db });
    }
    return this.fallbackStore;
  }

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

    await this.resolveStore().saveSite(site);
    return site;
  }

  /**
   * Retrieves a solar site strictly filtered by tenantId.
   */
  public async getSite(tenantId: string, siteId: string): Promise<SolarSite | null> {
    if (!tenantId || !siteId) return null;
    const site = await this.resolveStore().getSiteById(siteId);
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
    const sites = await this.resolveStore().listSitesByTenant(tenantId);
    return sites.filter((s) => s.tenantId === tenantId);
  }

  /**
   * Clears internal state (useful in test lifecycle).
   */
  public clear(): void {
    const store = this.resolveStore();
    if (typeof store.clear === 'function') {
      void store.clear();
    }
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
