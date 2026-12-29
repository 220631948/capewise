/**
 * ============================================================
 * FILE: src/server/routes/hospitalityRoutes.ts
 * PURPOSE:
 *   Authenticated Express 5 route handlers for the CapeWise STR & Hospitality
 *   Portfolio Screening Studio (/app/hospitality):
 *   - POST /api/hospitality/screen (batch screening up to 25 erven)
 *   - GET /api/hospitality/scenarios (list tenant-scoped scenarios)
 *   - POST /api/hospitality/scenarios (save tenant-scoped scenario)
 *   - DELETE /api/hospitality/scenarios/:id (delete tenant-scoped scenario)
 *   - POST /api/hospitality/export-pdf (generate & seal portfolio PDF memo)
 *
 * RESPONSIBILITIES:
 *   - Enforce canonical role authorization (super_admin, tenant_admin, standard_user)
 *   - Enforce strict server-side tenant isolation from verified claims/profile
 *     (fail closed HTTP 403 on missing tenantId or cross-tenant reads/deletes)
 *   - Validate EPSG:4326 [longitude, latitude] centroids and reject [0, 0] Null Island
 *   - Enforce 1..25 parcel batch limit with abortable bounded concurrency and
 *     explicit partial-failure reporting when individual cadastre lookups fail
 *   - Delegate all zoning, Item 137 parking, rates deltas, and yield math to
 *     HospitalityScreeningEngine (zero duplicated tariff tables)
 *
 * ARCHITECTURE ROLE:
 *   Handler factory module mounted in server.ts behind planningLimiter and
 *   inline requireAuth() middleware.
 *
 * KEY ELEMENTS:
 *   - HOSPITALITY_SCENARIOS_COLLECTION, MAX_BATCH_PARCELS
 *   - createHospitalityScreenPostHandler()
 *   - createHospitalityScenariosGetHandler()
 *   - createHospitalityScenariosPostHandler()
 *   - createHospitalityScenarioDeleteHandler()
 *   - createHospitalityExportPdfPostHandler()
 *
 * DEPENDENCIES:
 *   - express (Request, Response, RequestHandler)
 *   - node:crypto (randomUUID)
 *   - firebase-admin/firestore (Firestore)
 *   - ../authGuard.ts (AuthedRequest, normalizeRoleName)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *   - ../../services/hospitality/HospitalityScreeningEngine.ts
 *   - ../../services/hospitality/HospitalityPortfolioPdfService.ts
 *   - ../../types/hospitality.ts
 *
 * DATA FLOW:
 *   Input:  Authenticated Express requests with verified req.auth.identity
 *   Output: Deterministic JSON payloads, sealed PDF binaries, or 400/401/403/404/503 errors
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for /app/hospitality studio.
 *
 * AI AGENT NOTES:
 *   - Derive tenantId strictly from req.auth.identity / decodedToken; never read
 *     tenantId from req.body or req.query.
 *   - Keep internal governance markers out of all API error messages.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { normalizeRoleName, type AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  HOSPITALITY_STATUTORY_DISCLAIMER,
  rankScreenedParcels,
  screenHospitalityParcel,
} from '../../services/hospitality/HospitalityScreeningEngine.ts';
import {
  generateHospitalityPortfolioPdf,
} from '../../services/hospitality/HospitalityPortfolioPdfService.ts';
import type {
  HospitalityBatchPartialFailure,
  HospitalityBatchScreenResponse,
  HospitalityParcelInput,
  HospitalityScenarioRecord,
  HospitalityScreenedParcel,
  ParkingZoneCode,
  SeasonalYieldAssumptions,
} from '../../types/hospitality.ts';
import type { ReportSealStoreDeps } from '../../services/reports/ReportSealStore.ts';

export const HOSPITALITY_SCENARIOS_COLLECTION = 'hospitality_scenarios';
export const MAX_BATCH_PARCELS = 25;
export const BATCH_CONCURRENCY = 5;

const ALLOWED_HOSPITALITY_ROLES = new Set([
  'super_admin',
  'tenant_admin',
  'standard_user',
]);

const VALID_SCENARIO_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const ALLOWED_PARKING_ZONES = new Set<ParkingZoneCode>(['Standard', 'PT1', 'PT2']);

export interface CadastreParcelEnrichment {
  zoningCode?: string | null;
  marketValueZar?: number | null;
  erfAreaSqm?: number | null;
}

export interface HospitalityRouteDependencies {
  getDb: () => Firestore | null;
  enrichParcel?: (
    parcel: HospitalityParcelInput,
    signal: AbortSignal
  ) => Promise<CadastreParcelEnrichment | null>;
  now?: () => Date;
}

interface ResolvedAccessContext {
  uid: string;
  role: string;
  isSuperAdmin: boolean;
  tenantId: string | null;
}

function resolveAuthorizedContext(
  req: Request,
  res: Response,
  requireTenantId: boolean
): ResolvedAccessContext | null {
  const authed = req as Partial<AuthedRequest>;
  const identity = authed.auth?.identity;
  const decoded = authed.auth?.decodedToken;

  if (!identity || !decoded || !identity.uid) {
    res.status(401).json({
      error: 'Authentication required.',
      code: 'UNAUTHENTICATED',
    });
    return null;
  }

  const normalizedRole = normalizeRoleName(identity.role);
  const isSuperAdmin = Boolean(identity.isSuperAdmin || normalizedRole === 'super_admin');

  if (!isSuperAdmin && !ALLOWED_HOSPITALITY_ROLES.has(normalizedRole)) {
    res.status(403).json({
      error: 'Insufficient role permissions for hospitality screening workspace.',
      code: 'FORBIDDEN_ROLE',
    });
    return null;
  }

  const rawTenantId =
    (typeof decoded.tenantId === 'string' && decoded.tenantId.trim()) ||
    (typeof identity.tenantId === 'string' && identity.tenantId.trim()) ||
    null;

  if (requireTenantId && !isSuperAdmin && !rawTenantId) {
    res.status(403).json({
      error: 'Workspace tenant membership is required to access saved hospitality scenarios.',
      code: 'MISSING_TENANT_CLAIM',
    });
    return null;
  }

  return {
    uid: identity.uid,
    role: isSuperAdmin ? 'super_admin' : normalizedRole,
    isSuperAdmin,
    tenantId: rawTenantId,
  };
}

/**
 * Validates an EPSG:4326 [longitude, latitude] coordinate tuple.
 * Rejects non-finite values, out-of-range coordinates, and [0, 0] Null Island.
 */
export function isValidHospitalityCentroid(value: unknown): value is [number, number] {
  if (!Array.isArray(value) || value.length !== 2) return false;
  const [lng, lat] = value;
  if (typeof lng !== 'number' || typeof lat !== 'number') return false;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) return false;
  return true;
}

function parseAssumptions(raw: unknown): { ok: true; value: SeasonalYieldAssumptions } | { ok: false; error: string } {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, error: 'assumptions object is required.' };
  }
  const obj = raw as Record<string, unknown>;
  const guestRooms = Number(obj.guestRooms);
  if (!Number.isInteger(guestRooms) || guestRooms < 1 || guestRooms > 50) {
    return { ok: false, error: 'assumptions.guestRooms must be an integer between 1 and 50.' };
  }

  const residentOperator = Boolean(obj.residentOperator);
  const parkingZoneRaw = typeof obj.parkingZone === 'string' ? obj.parkingZone : 'Standard';
  const parkingZone: ParkingZoneCode = ALLOWED_PARKING_ZONES.has(parkingZoneRaw as ParkingZoneCode)
    ? (parkingZoneRaw as ParkingZoneCode)
    : 'Standard';

  const parseOptionalNumber = (val: unknown, min: number, max: number, label: string): number | null | 'INVALID' => {
    if (val === null || val === undefined || val === '') return null;
    const num = Number(val);
    if (!Number.isFinite(num) || num < min || num > max) return 'INVALID';
    void label;
    return num;
  };

  const adrZar = parseOptionalNumber(obj.adrZar, 1, 500_000, 'adrZar');
  if (adrZar === 'INVALID') return { ok: false, error: 'assumptions.adrZar must be a positive number or null.' };

  const peakOccupancyPct = parseOptionalNumber(obj.peakOccupancyPct, 0, 100, 'peakOccupancyPct');
  if (peakOccupancyPct === 'INVALID') return { ok: false, error: 'assumptions.peakOccupancyPct must be between 0 and 100.' };

  const shoulderOccupancyPct = parseOptionalNumber(obj.shoulderOccupancyPct, 0, 100, 'shoulderOccupancyPct');
  if (shoulderOccupancyPct === 'INVALID') return { ok: false, error: 'assumptions.shoulderOccupancyPct must be between 0 and 100.' };

  const offPeakOccupancyPct = parseOptionalNumber(obj.offPeakOccupancyPct, 0, 100, 'offPeakOccupancyPct');
  if (offPeakOccupancyPct === 'INVALID') return { ok: false, error: 'assumptions.offPeakOccupancyPct must be between 0 and 100.' };

  const opExRaw = obj.operatingExpensePct === undefined ? 30 : Number(obj.operatingExpensePct);
  if (!Number.isFinite(opExRaw) || opExRaw < 0 || opExRaw > 100) {
    return { ok: false, error: 'assumptions.operatingExpensePct must be between 0 and 100.' };
  }

  return {
    ok: true,
    value: {
      guestRooms,
      residentOperator,
      adrZar,
      peakOccupancyPct,
      shoulderOccupancyPct,
      offPeakOccupancyPct,
      operatingExpensePct: opExRaw,
      parkingZone,
    },
  };
}

function parseParcels(raw: unknown): { ok: true; value: HospitalityParcelInput[] } | { ok: false; error: string; code: string } {
  if (!Array.isArray(raw) || raw.length === 0) {
    return {
      ok: false,
      error: 'parcels must be a non-empty array of 1 to 25 candidate erven.',
      code: 'INVALID_PARCELS',
    };
  }
  if (raw.length > MAX_BATCH_PARCELS) {
    return {
      ok: false,
      error: `Batch screening is limited to ${MAX_BATCH_PARCELS} erven per request (received ${raw.length}).`,
      code: 'BATCH_LIMIT_EXCEEDED',
    };
  }

  const parsed: HospitalityParcelInput[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== 'object') {
      return { ok: false, error: `Parcel at index ${i} must be an object.`, code: 'INVALID_PARCEL' };
    }
    const obj = item as Record<string, unknown>;
    const erfId = typeof obj.erfId === 'string' ? obj.erfId.trim() : '';
    const erfNumber = typeof obj.erfNumber === 'string' ? obj.erfNumber.trim() : '';
    const suburb = typeof obj.suburb === 'string' ? obj.suburb.trim() : '';

    if (!erfId || !erfNumber) {
      return {
        ok: false,
        error: `Parcel at index ${i} must include non-empty erfId and erfNumber.`,
        code: 'INVALID_PARCEL',
      };
    }

    if (!isValidHospitalityCentroid(obj.centroid)) {
      return {
        ok: false,
        error: `Parcel ${erfNumber} has invalid EPSG:4326 [longitude, latitude] centroid (Null Island [0, 0] is rejected).`,
        code: 'INVALID_COORDINATES',
      };
    }

    const marketValueZar =
      obj.marketValueZar === null || obj.marketValueZar === undefined || obj.marketValueZar === ''
        ? null
        : Number(obj.marketValueZar);
    if (marketValueZar !== null && (!Number.isFinite(marketValueZar) || marketValueZar < 0)) {
      return {
        ok: false,
        error: `Parcel ${erfNumber} marketValueZar must be a non-negative finite number.`,
        code: 'INVALID_VALUATION',
      };
    }

    const erfAreaSqm =
      obj.erfAreaSqm === null || obj.erfAreaSqm === undefined || obj.erfAreaSqm === ''
        ? null
        : Number(obj.erfAreaSqm);
    if (erfAreaSqm !== null && (!Number.isFinite(erfAreaSqm) || erfAreaSqm < 0)) {
      return {
        ok: false,
        error: `Parcel ${erfNumber} erfAreaSqm must be a non-negative finite number.`,
        code: 'INVALID_AREA',
      };
    }

    const pZone =
      typeof obj.parkingZone === 'string' && ALLOWED_PARKING_ZONES.has(obj.parkingZone as ParkingZoneCode)
        ? (obj.parkingZone as ParkingZoneCode)
        : undefined;

    parsed.push({
      erfId: erfId.slice(0, 128),
      erfNumber: erfNumber.slice(0, 64),
      suburb: (suburb || 'Cape Town').slice(0, 120),
      centroid: [obj.centroid[0], obj.centroid[1]],
      zoningCode: typeof obj.zoningCode === 'string' ? obj.zoningCode.trim().slice(0, 80) : null,
      marketValueZar,
      erfAreaSqm,
      parkingZone: pZone,
      recentRentalsNearby: Array.isArray(obj.recentRentalsNearby)
        ? obj.recentRentalsNearby
        : undefined,
    });
  }

  return { ok: true, value: parsed };
}

/**
 * Runs async tasks with bounded concurrency and AbortSignal support.
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  signal: AbortSignal,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      if (signal.aborted) {
        throw new Error('Batch screening aborted.');
      }
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await worker(items[current], current);
    }
  }

  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

/**
 * POST /api/hospitality/screen
 * Batch-screens 1 to 25 candidate Cape Town erven with fail-closed zoning,
 * Item 137 parking, FY2026/27 & FY2025 rates deltas, and ranked seasonal yields.
 */
export function createHospitalityScreenPostHandler(
  deps: HospitalityRouteDependencies
): RequestHandler {
  return async (req: Request, res: Response) => {
    const access = resolveAuthorizedContext(req, res, false);
    if (!access) return;

    const parcelsParsed = parseParcels(req.body?.parcels);
    if ('error' in parcelsParsed) {
      res.status(400).json({ error: parcelsParsed.error, code: parcelsParsed.code });
      return;
    }

    const assumptionsParsed = parseAssumptions(req.body?.assumptions);
    if ('error' in assumptionsParsed) {
      res.status(400).json({ error: assumptionsParsed.error, code: 'INVALID_ASSUMPTIONS' });
      return;
    }

    const abortController = new AbortController();
    const onClose = () => abortController.abort();
    req.on?.('close', onClose);

    try {
      const partialFailures: HospitalityBatchPartialFailure[] = [];

      const screened = await mapWithConcurrency<HospitalityParcelInput, HospitalityScreenedParcel>(
        parcelsParsed.value,
        BATCH_CONCURRENCY,
        abortController.signal,
        async (parcel) => {
          let enrichedParcel = parcel;
          if (deps.enrichParcel && (!parcel.zoningCode || parcel.marketValueZar === null)) {
            try {
              const enrichment = await deps.enrichParcel(parcel, abortController.signal);
              if (enrichment) {
                enrichedParcel = {
                  ...parcel,
                  zoningCode: parcel.zoningCode || enrichment.zoningCode || null,
                  marketValueZar: parcel.marketValueZar ?? enrichment.marketValueZar ?? null,
                  erfAreaSqm: parcel.erfAreaSqm ?? enrichment.erfAreaSqm ?? null,
                };
              }
            } catch (err) {
              const message =
                err instanceof Error && err.message
                  ? err.message
                  : 'Cadastre lookup failed for this parcel.';
              partialFailures.push({
                erfId: parcel.erfId,
                erfNumber: parcel.erfNumber,
                code: 'CADASTRE_LOOKUP_FAILED',
                message,
              });
              return screenHospitalityParcel(parcel, assumptionsParsed.value, {
                lookupStatus: 'partial_failure',
                lookupError: message,
              });
            }
          }

          return screenHospitalityParcel(enrichedParcel, assumptionsParsed.value);
        }
      );

      const ranked = rankScreenedParcels(screened);
      const now = deps.now ? deps.now() : new Date();

      const payload: HospitalityBatchScreenResponse = {
        screenedAt: now.toISOString(),
        totalRequested: parcelsParsed.value.length,
        totalScreened: ranked.length,
        partialFailures,
        results: ranked,
        assumptions: assumptionsParsed.value,
        statutoryDisclaimer: HOSPITALITY_STATUTORY_DISCLAIMER,
      };

      res.status(200).json(payload);
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to screen hospitality parcel portfolio.' });
    } finally {
      req.off?.('close', onClose);
    }
  };
}

/**
 * GET /api/hospitality/scenarios
 * Lists saved STR underwriting scenarios strictly scoped to the caller's tenantId.
 */
export function createHospitalityScenariosGetHandler(
  deps: HospitalityRouteDependencies
): RequestHandler {
  return async (req: Request, res: Response) => {
    const access = resolveAuthorizedContext(req, res, true);
    if (!access) return;

    const db = deps.getDb();
    if (!db) {
      res.status(503).json({
        error: 'Scenario persistence store is temporarily unavailable.',
        code: 'STORE_UNAVAILABLE',
      });
      return;
    }

    try {
      const requestedTenantParam =
        typeof req.query?.tenantId === 'string' ? req.query.tenantId.trim() : null;

      // Non-super-admin callers can never query another tenant's scenarios
      if (
        requestedTenantParam &&
        !access.isSuperAdmin &&
        requestedTenantParam !== access.tenantId
      ) {
        res.status(403).json({
          error: 'Cross-tenant scenario access is forbidden.',
          code: 'TENANT_FORBIDDEN',
        });
        return;
      }

      const effectiveTenantId =
        access.isSuperAdmin && requestedTenantParam
          ? requestedTenantParam
          : access.tenantId;

      if (!effectiveTenantId) {
        res.status(403).json({
          error: 'Tenant context is required to list hospitality scenarios.',
          code: 'MISSING_TENANT_CLAIM',
        });
        return;
      }

      const snapshot = await db
        .collection(HOSPITALITY_SCENARIOS_COLLECTION)
        .where('tenantId', '==', effectiveTenantId)
        .limit(100)
        .get();

      const scenarios: HospitalityScenarioRecord[] = snapshot.docs
        .map((doc) => doc.data() as HospitalityScenarioRecord)
        .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

      res.status(200).json({
        tenantId: effectiveTenantId,
        scenarios,
      });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to load saved hospitality scenarios.' });
    }
  };
}

/**
 * POST /api/hospitality/scenarios
 * Saves a named STR underwriting scenario under the caller's verified tenantId.
 */
export function createHospitalityScenariosPostHandler(
  deps: HospitalityRouteDependencies
): RequestHandler {
  return async (req: Request, res: Response) => {
    const access = resolveAuthorizedContext(req, res, true);
    if (!access) return;

    const db = deps.getDb();
    if (!db) {
      res.status(503).json({
        error: 'Scenario persistence store is temporarily unavailable.',
        code: 'STORE_UNAVAILABLE',
      });
      return;
    }

    const effectiveTenantId = access.tenantId;
    if (!effectiveTenantId) {
      res.status(403).json({
        error: 'Tenant context is required to save hospitality scenarios.',
        code: 'MISSING_TENANT_CLAIM',
      });
      return;
    }

    const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    if (!rawName || rawName.length > 120) {
      res.status(400).json({
        error: 'Scenario name is required and must be 120 characters or fewer.',
        code: 'INVALID_SCENARIO_NAME',
      });
      return;
    }

    const parcelsParsed = parseParcels(req.body?.parcels);
    if ('error' in parcelsParsed) {
      res.status(400).json({ error: parcelsParsed.error, code: parcelsParsed.code });
      return;
    }

    const assumptionsParsed = parseAssumptions(req.body?.assumptions);
    if ('error' in assumptionsParsed) {
      res.status(400).json({ error: assumptionsParsed.error, code: 'INVALID_ASSUMPTIONS' });
      return;
    }

    const notes =
      typeof req.body?.notes === 'string' ? req.body.notes.trim().slice(0, 1000) : undefined;

    try {
      const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
      const id = `hosp_${randomUUID().replace(/-/g, '').slice(0, 16)}`;

      const record: HospitalityScenarioRecord = {
        id,
        tenantId: effectiveTenantId,
        name: rawName,
        ...(notes ? { notes } : {}),
        parcels: parcelsParsed.value,
        assumptions: assumptionsParsed.value,
        createdByUid: access.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await db
        .collection(HOSPITALITY_SCENARIOS_COLLECTION)
        .doc(id)
        .set(record);

      res.status(201).json({ scenario: record });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to save hospitality scenario.' });
    }
  };
}

/**
 * DELETE /api/hospitality/scenarios/:id
 * Deletes a saved scenario after enforcing strict tenant ownership (HTTP 403 on cross-tenant).
 */
export function createHospitalityScenarioDeleteHandler(
  deps: HospitalityRouteDependencies
): RequestHandler {
  return async (req: Request, res: Response) => {
    const access = resolveAuthorizedContext(req, res, true);
    if (!access) return;

    const db = deps.getDb();
    if (!db) {
      res.status(503).json({
        error: 'Scenario persistence store is temporarily unavailable.',
        code: 'STORE_UNAVAILABLE',
      });
      return;
    }

    const scenarioId = typeof req.params?.id === 'string' ? req.params.id.trim() : '';
    if (!VALID_SCENARIO_ID_RE.test(scenarioId)) {
      res.status(400).json({ error: 'Invalid scenario identifier.', code: 'INVALID_SCENARIO_ID' });
      return;
    }

    try {
      const docRef = db.collection(HOSPITALITY_SCENARIOS_COLLECTION).doc(scenarioId);
      const snap = await docRef.get();
      if (!snap.exists) {
        res.status(404).json({ error: 'Hospitality scenario not found.', code: 'NOT_FOUND' });
        return;
      }

      const existing = snap.data() as Partial<HospitalityScenarioRecord>;
      if (!access.isSuperAdmin && existing.tenantId !== access.tenantId) {
        res.status(403).json({
          error: 'Cross-tenant scenario deletion is forbidden.',
          code: 'TENANT_FORBIDDEN',
        });
        return;
      }

      await docRef.delete();
      res.status(200).json({ deleted: true, id: scenarioId });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to delete hospitality scenario.' });
    }
  };
}

/**
 * POST /api/hospitality/export-pdf
 * Compiles and cryptographically seals a multi-parcel STR portfolio comparison PDF memo.
 */
export function createHospitalityExportPdfPostHandler(
  deps: HospitalityRouteDependencies
): RequestHandler {
  return async (req: Request, res: Response) => {
    const access = resolveAuthorizedContext(req, res, true);
    if (!access) return;

    const scenarioName =
      typeof req.body?.scenarioName === 'string' && req.body.scenarioName.trim()
        ? req.body.scenarioName.trim().slice(0, 120)
        : 'STR Portfolio Comparison Memo';

    const parcelsParsed = parseParcels(req.body?.parcels);
    if ('error' in parcelsParsed) {
      res.status(400).json({ error: parcelsParsed.error, code: parcelsParsed.code });
      return;
    }

    const assumptionsParsed = parseAssumptions(req.body?.assumptions);
    if ('error' in assumptionsParsed) {
      res.status(400).json({ error: assumptionsParsed.error, code: 'INVALID_ASSUMPTIONS' });
      return;
    }

    try {
      const screened = parcelsParsed.value.map((parcel) =>
        screenHospitalityParcel(parcel, assumptionsParsed.value)
      );
      const ranked = rankScreenedParcels(screened);
      const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
      const db = deps.getDb();

      const { pdfBytes, sealRecord } = await generateHospitalityPortfolioPdf(
        {
          scenarioName,
          tenantId: access.tenantId ?? 'platform-admin',
          generatedAt: nowIso,
          assumptions: assumptionsParsed.value,
          results: ranked,
          focalParcelErfId:
            typeof req.body?.focalParcelErfId === 'string'
              ? req.body.focalParcelErfId.trim()
              : undefined,
        },
        {
          sealStoreDb: db ? (db as unknown as ReportSealStoreDeps['db']) : undefined,
          generatedByUserId: access.uid,
          branding: req.body?.branding ?? null,
        }
      );

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="capewise-str-portfolio-${sealRecord.shortCode}.pdf"`
      );
      res.setHeader('X-Capewise-Seal-Id', sealRecord.id);
      res.setHeader('X-Capewise-Seal-Code', sealRecord.shortCode);
      res.status(200).send(Buffer.from(pdfBytes));
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to generate sealed STR portfolio PDF memo.' });
    }
  };
}
