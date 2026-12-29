/**
 * ============================================================
 * FILE: src/server/routes/statutoryDossiersRoutes.ts
 * PURPOSE:
 *   Auth- and tenant-scoped Express route handlers for persisting and
 *   retrieving versioned statutory due-diligence dossiers (rezoning
 *   applications, heritage screenings, and MPRA valuation appeals) linked
 *   to a project, `erfNumber`, and `parcelId`.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable.
 *   - Enforce tenant and user ownership isolation on every read and write.
 *   - Validate projectId, dossierId, dossierType, provenance, and payload size.
 *   - Persist versioned JSON records in `statutory_dossiers` without undefined
 *     Firestore fields, incrementing `version` on authorized updates.
 *
 * ARCHITECTURE ROLE:
 *   Backend route module mounted by server.ts with inline `requireAuth()`
 *   and `planningLimiter`. Uses explicit dependency injection so integration
 *   tests run cleanly without live Firebase credentials.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  computeSection54Countdown,
  type MpraLifecycleStage,
  type Section53DecisionOutcome,
  type StatutoryDossierProvenance,
  type StatutoryDossierRecord,
  type StatutoryDossierType,
  type StatutoryHeritageSource,
  type StatutoryParcelSource,
} from '../../types/statutoryDossier.ts';

export interface StatutoryDossiersRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
  now?: () => Date;
  generateId?: () => string;
}

const COLLECTION_NAME = 'statutory_dossiers';
const PROJECTS_COLLECTION = 'saved_projects';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;
const MAX_PAYLOAD_BYTES = 100_000;

const VALID_DOSSIER_TYPES = new Set<StatutoryDossierType>([
  'rezoning',
  'heritage',
  'valuation_appeal',
]);

const VALID_PARCEL_SOURCES = new Set<StatutoryParcelSource>([
  'live-cadastre',
  'DEMO_FIXTURE_CADASTRE',
]);

const VALID_HERITAGE_SOURCES = new Set<StatutoryHeritageSource>([
  'cct-odp-split3-live',
  'cct-hpoz-static-seed',
]);

const VALID_MPRA_STAGES = new Set<MpraLifecycleStage>([
  'DRAFT',
  'SECTION_49_LODGED',
  'SECTION_53_DECIDED',
  'SECTION_54_VAB_APPEAL',
  'SECTION_78_SUPPLEMENTARY',
  'CLOSED',
]);

const VALID_SECTION_53_OUTCOMES = new Set<Section53DecisionOutcome>([
  'PENDING',
  'UPHELD',
  'PARTIALLY_UPHELD',
  'DISMISSED',
]);

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeOptionalIsoDate(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().slice(0, 10);
  if (!ISO_DATE_RE.test(trimmed)) return undefined;
  const parsed = Date.parse(`${trimmed}T00:00:00.000Z`);
  return Number.isFinite(parsed) ? trimmed : undefined;
}

function normalizeOptionalShortString(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : null;
}

function validateAndNormalizeMpraLifecycle(
  raw: unknown,
  nowDate: Date
): { normalized: Record<string, unknown> | null; error: string | null } {
  if (raw === undefined || raw === null) {
    return { normalized: null, error: null };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { normalized: null, error: 'mpraLifecycle must be a structured object.' };
  }

  const obj = raw as Record<string, unknown>;
  const stage = obj.stage;
  if (typeof stage !== 'string' || !VALID_MPRA_STAGES.has(stage as MpraLifecycleStage)) {
    return {
      normalized: null,
      error:
        'Invalid mpraLifecycle.stage. Expected DRAFT, SECTION_49_LODGED, SECTION_53_DECIDED, SECTION_54_VAB_APPEAL, SECTION_78_SUPPLEMENTARY, or CLOSED.',
    };
  }

  const section49LodgedDate = normalizeOptionalIsoDate(obj.section49LodgedDate);
  const section53DecisionDate = normalizeOptionalIsoDate(obj.section53DecisionDate);
  const section54LodgedDate = normalizeOptionalIsoDate(obj.section54LodgedDate);
  const section78ReviewRequestedDate = normalizeOptionalIsoDate(obj.section78ReviewRequestedDate);

  if (
    section49LodgedDate === undefined ||
    section53DecisionDate === undefined ||
    section54LodgedDate === undefined ||
    section78ReviewRequestedDate === undefined
  ) {
    return {
      normalized: null,
      error: 'MPRA lifecycle dates must use valid YYYY-MM-DD format.',
    };
  }

  let section53Outcome: Section53DecisionOutcome | null = null;
  if (obj.section53Outcome !== null && obj.section53Outcome !== undefined && obj.section53Outcome !== '') {
    if (
      typeof obj.section53Outcome !== 'string' ||
      !VALID_SECTION_53_OUTCOMES.has(obj.section53Outcome as Section53DecisionOutcome)
    ) {
      return {
        normalized: null,
        error: 'Invalid section53Outcome. Expected PENDING, UPHELD, PARTIALLY_UPHELD, or DISMISSED.',
      };
    }
    section53Outcome = obj.section53Outcome as Section53DecisionOutcome;
  }

  let section53AdjustedValueZar: number | null = null;
  if (
    obj.section53AdjustedValueZar !== null &&
    obj.section53AdjustedValueZar !== undefined &&
    obj.section53AdjustedValueZar !== ''
  ) {
    const val = Number(obj.section53AdjustedValueZar);
    if (!Number.isFinite(val) || val < 0) {
      return {
        normalized: null,
        error: 'section53AdjustedValueZar must be a non-negative number.',
      };
    }
    section53AdjustedValueZar = Math.round(val);
  }

  const countdown = computeSection54Countdown(section53DecisionDate, nowDate);

  return {
    normalized: {
      stage,
      section49LodgedDate,
      section49ObjectionNumber: normalizeOptionalShortString(obj.section49ObjectionNumber, 64),
      section53DecisionDate,
      section53Outcome,
      section53AdjustedValueZar,
      section53DecisionRef: normalizeOptionalShortString(obj.section53DecisionRef, 64),
      section54AppealDeadline: countdown.deadlineIso,
      section54LodgedDate,
      section54VabCaseNumber: normalizeOptionalShortString(obj.section54VabCaseNumber, 64),
      section78ReviewRequestedDate,
      section78TriggerReason: normalizeOptionalShortString(obj.section78TriggerReason, 240),
      notes: normalizeOptionalShortString(obj.notes, 1000),
    },
    error: null,
  };
}

function canAccessRecord(
  record: { ownerUid?: unknown; tenantId?: unknown } | undefined,
  uid: string,
  tenantId: string | null,
  isSuperAdmin: boolean
): boolean {
  if (isSuperAdmin) return true;
  if (!record) return false;
  if (typeof record.ownerUid === 'string' && record.ownerUid === uid) return true;
  if (
    tenantId &&
    typeof record.tenantId === 'string' &&
    record.tenantId.length > 0 &&
    record.tenantId === tenantId
  ) {
    return true;
  }
  return false;
}

async function verifyProjectAccess(
  db: any,
  projectId: string,
  uid: string,
  tenantId: string | null,
  isSuperAdmin: boolean
): Promise<{ allowed: boolean; projectTenantId: string | null }> {
  const projectDoc = await db.collection(PROJECTS_COLLECTION).doc(projectId).get();
  if (!projectDoc.exists) {
    return { allowed: true, projectTenantId: tenantId };
  }
  const data = projectDoc.data() as { ownerUid?: unknown; tenantId?: unknown } | undefined;
  const allowed = canAccessRecord(data, uid, tenantId, isSuperAdmin);
  const resolvedTenant =
    typeof data?.tenantId === 'string' && data.tenantId.trim().length > 0
      ? data.tenantId.trim()
      : tenantId;
  return { allowed, projectTenantId: resolvedTenant };
}

const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeJsonForFirestore(value: unknown): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeJsonForFirestore(item));
  }
  if (typeof value === 'object') {
    const entries: Array<[string, unknown]> = [];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined && !FORBIDDEN_OBJECT_KEYS.has(k)) {
        entries.push([k, sanitizeJsonForFirestore(v)]);
      }
    }
    return Object.fromEntries(entries);
  }
  return null;
}

function parseProvenance(raw: unknown, nowIso: string): StatutoryDossierProvenance | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const parcelSource = obj.parcelSource;
  if (typeof parcelSource !== 'string' || !VALID_PARCEL_SOURCES.has(parcelSource as StatutoryParcelSource)) {
    return null;
  }

  let heritageSource: StatutoryHeritageSource | null = null;
  if (obj.heritageSource !== null && obj.heritageSource !== undefined) {
    if (
      typeof obj.heritageSource !== 'string' ||
      !VALID_HERITAGE_SOURCES.has(obj.heritageSource as StatutoryHeritageSource)
    ) {
      return null;
    }
    heritageSource = obj.heritageSource as StatutoryHeritageSource;
  }

  const datasetId =
    typeof obj.datasetId === 'string' && obj.datasetId.trim().length > 0
      ? obj.datasetId.trim().slice(0, 128)
      : null;

  const retrievedAt =
    typeof obj.retrievedAt === 'string' && obj.retrievedAt.trim().length > 0
      ? obj.retrievedAt.trim().slice(0, 64)
      : nowIso;

  return {
    parcelSource: parcelSource as StatutoryParcelSource,
    heritageSource,
    datasetId,
    retrievedAt,
  };
}

/** GET /api/projects/:projectId/statutory-dossiers */
export function createListStatutoryDossiersHandler(
  deps: StatutoryDossiersRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({
        error: 'Statutory dossier persistence is unavailable (Firebase Admin not initialized).',
        code: 'PERSISTENCE_UNAVAILABLE',
      });
    }

    const projectId = String(req.params.projectId || '').trim();
    if (!ID_RE.test(projectId)) {
      return res.status(400).json({ error: 'Invalid projectId format.', code: 'INVALID_ID' });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const tenantId = typeof identity.tenantId === 'string' && identity.tenantId.trim() ? identity.tenantId.trim() : null;
      const isSuperAdmin = Boolean(identity.isSuperAdmin);

      const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Forbidden: Cannot access statutory dossiers for another workspace project.',
          code: 'FORBIDDEN',
        });
      }

      const snap = await db.collection(COLLECTION_NAME).where('projectId', '==', projectId).get();
      const filterErf = typeof req.query.erfNumber === 'string' ? req.query.erfNumber.trim() : '';
      const filterType = typeof req.query.dossierType === 'string' ? req.query.dossierType.trim() : '';

      const dossiers: StatutoryDossierRecord[] = [];
      for (const doc of snap.docs) {
        const data = doc.data() as StatutoryDossierRecord;
        if (!canAccessRecord(data, uid, tenantId, isSuperAdmin)) continue;
        if (filterErf && data.erfNumber !== filterErf) continue;
        if (filterType && data.dossierType !== filterType) continue;
        dossiers.push({ ...data, id: data.id || doc.id });
      }

      dossiers.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      return res.status(200).json({ success: true, dossiers });
    } catch (err: unknown) {
      console.error('[API] Listing statutory dossiers failed:', err);
      sendSafeError(res, err, { message: 'Failed to load statutory dossiers.' });
    }
  };
}

/** GET /api/projects/:projectId/statutory-dossiers/:dossierId */
export function createGetStatutoryDossierHandler(
  deps: StatutoryDossiersRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({
        error: 'Statutory dossier persistence is unavailable (Firebase Admin not initialized).',
        code: 'PERSISTENCE_UNAVAILABLE',
      });
    }

    const projectId = String(req.params.projectId || '').trim();
    const dossierId = String(req.params.dossierId || '').trim();
    if (!ID_RE.test(projectId) || !ID_RE.test(dossierId)) {
      return res.status(400).json({ error: 'Invalid projectId or dossierId format.', code: 'INVALID_ID' });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const tenantId = typeof identity.tenantId === 'string' && identity.tenantId.trim() ? identity.tenantId.trim() : null;
      const isSuperAdmin = Boolean(identity.isSuperAdmin);

      const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Forbidden: Cannot access statutory dossier for another workspace project.',
          code: 'FORBIDDEN',
        });
      }

      const doc = await db.collection(COLLECTION_NAME).doc(dossierId).get();
      if (!doc.exists) {
        return res.status(404).json({ error: 'Statutory dossier not found.', code: 'NOT_FOUND' });
      }

      const data = doc.data() as StatutoryDossierRecord;
      if (data.projectId !== projectId) {
        return res.status(404).json({ error: 'Statutory dossier not found in this project.', code: 'NOT_FOUND' });
      }
      if (!canAccessRecord(data, uid, tenantId, isSuperAdmin)) {
        return res.status(403).json({
          error: 'Forbidden: Cannot access statutory dossier belonging to another user or tenant.',
          code: 'FORBIDDEN',
        });
      }

      return res.status(200).json({ success: true, dossier: { ...data, id: data.id || doc.id } });
    } catch (err: unknown) {
      console.error('[API] Fetching statutory dossier failed:', err);
      sendSafeError(res, err, { message: 'Failed to load statutory dossier.' });
    }
  };
}

/** POST /api/projects/:projectId/statutory-dossiers */
export function createSaveStatutoryDossierHandler(
  deps: StatutoryDossiersRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({
        error: 'Statutory dossier persistence is unavailable (Firebase Admin not initialized).',
        code: 'PERSISTENCE_UNAVAILABLE',
      });
    }

    const projectId = String(req.params.projectId || '').trim();
    if (!ID_RE.test(projectId)) {
      return res.status(400).json({ error: 'Invalid projectId format.', code: 'INVALID_ID' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const dossierType = body.dossierType;
    if (typeof dossierType !== 'string' || !VALID_DOSSIER_TYPES.has(dossierType as StatutoryDossierType)) {
      return res.status(400).json({
        error: 'Invalid dossierType. Expected rezoning, heritage, or valuation_appeal.',
        code: 'INVALID_PAYLOAD',
      });
    }

    const erfNumber = typeof body.erfNumber === 'string' ? body.erfNumber.trim() : '';
    const parcelId = typeof body.parcelId === 'string' ? body.parcelId.trim() : '';
    if (!erfNumber || erfNumber.length > 64 || !parcelId || parcelId.length > 128) {
      return res.status(400).json({
        error: 'Valid erfNumber and parcelId are required.',
        code: 'INVALID_PAYLOAD',
      });
    }

    const rawPayload = body.payload;
    if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
      return res.status(400).json({
        error: 'A structured JSON payload object is required.',
        code: 'INVALID_PAYLOAD',
      });
    }

    const serializedPayload = JSON.stringify(rawPayload);
    if (Buffer.byteLength(serializedPayload, 'utf8') > MAX_PAYLOAD_BYTES) {
      return res.status(400).json({
        error: 'Dossier payload exceeds maximum size limit (100 KB).',
        code: 'PAYLOAD_TOO_LARGE',
      });
    }

    const nowDate = (deps.now ?? (() => new Date()))();
    const nowIso = nowDate.toISOString();
    const provenance = parseProvenance(body.provenance, nowIso);
    if (!provenance) {
      return res.status(400).json({
        error: 'Valid provenance metadata (parcelSource) is required.',
        code: 'INVALID_PROVENANCE',
      });
    }

    let normalizedPayload = rawPayload as Record<string, unknown>;
    if (dossierType === 'valuation_appeal' && 'mpraLifecycle' in normalizedPayload) {
      const lifecycleCheck = validateAndNormalizeMpraLifecycle(
        normalizedPayload.mpraLifecycle,
        nowDate
      );
      if (lifecycleCheck.error) {
        return res.status(400).json({
          error: lifecycleCheck.error,
          code: 'INVALID_MPRA_LIFECYCLE',
        });
      }
      if (lifecycleCheck.normalized) {
        normalizedPayload = {
          ...normalizedPayload,
          mpraLifecycle: lifecycleCheck.normalized,
        };
      }
    }

    const existingIdRaw =
      typeof body.dossierId === 'string' && body.dossierId.trim().length > 0
        ? body.dossierId.trim()
        : null;
    if (existingIdRaw && !ID_RE.test(existingIdRaw)) {
      return res.status(400).json({ error: 'Invalid dossierId format.', code: 'INVALID_ID' });
    }

    const suburb =
      typeof body.suburb === 'string' && body.suburb.trim().length > 0
        ? body.suburb.trim().slice(0, 128)
        : 'Cape Town';
    const defaultTitle =
      dossierType === 'rezoning'
        ? `Rezoning Dossier — Erf ${erfNumber}`
        : dossierType === 'heritage'
          ? `Heritage Screening — Erf ${erfNumber}`
          : `Valuation Appeal — Erf ${erfNumber}`;
    const title =
      typeof body.title === 'string' && body.title.trim().length > 0
        ? body.title.trim().slice(0, 200)
        : defaultTitle;

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const tenantId = typeof identity.tenantId === 'string' && identity.tenantId.trim() ? identity.tenantId.trim() : null;
      const isSuperAdmin = Boolean(identity.isSuperAdmin);

      const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Forbidden: Cannot save statutory dossier to another workspace project.',
          code: 'FORBIDDEN',
        });
      }

      let id = existingIdRaw || (deps.generateId ? deps.generateId() : `sd-${crypto.randomUUID()}`);
      let version = 1;
      let createdAt = nowIso;
      let statusCode = 201;

      if (existingIdRaw) {
        const existingDoc = await db.collection(COLLECTION_NAME).doc(existingIdRaw).get();
        if (existingDoc.exists) {
          const existingData = existingDoc.data() as StatutoryDossierRecord;
          if (!canAccessRecord(existingData, uid, tenantId, isSuperAdmin)) {
            return res.status(403).json({
              error: 'Forbidden: Cannot overwrite statutory dossier belonging to another user or tenant.',
              code: 'FORBIDDEN',
            });
          }
          if (existingData.projectId !== projectId) {
            return res.status(403).json({
              error: 'Forbidden: Dossier belongs to a different project.',
              code: 'FORBIDDEN',
            });
          }
          id = existingIdRaw;
          version = (typeof existingData.version === 'number' && existingData.version >= 1 ? existingData.version : 1) + 1;
          createdAt = existingData.createdAt || nowIso;
          statusCode = 200;
        }
      }

      const record: StatutoryDossierRecord = {
        id,
        projectId,
        ownerUid: uid,
        tenantId: access.projectTenantId ?? tenantId,
        dossierType: dossierType as StatutoryDossierType,
        erfNumber,
        parcelId,
        suburb,
        title,
        version,
        provenance,
        payload: sanitizeJsonForFirestore(normalizedPayload) as Record<string, unknown>,
        createdAt,
        updatedAt: nowIso,
      };

      await db.collection(COLLECTION_NAME).doc(id).set(record);
      return res.status(statusCode).json({ success: true, dossier: record });
    } catch (err: unknown) {
      console.error('[API] Saving statutory dossier failed:', err);
      sendSafeError(res, err, { message: 'Failed to save statutory dossier.' });
    }
  };
}
