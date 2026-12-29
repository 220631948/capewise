/**
 * ============================================================
 * FILE: src/server/routes/heritageSubmissionsRoutes.ts
 * PURPOSE:
 *   Auth- and tenant-scoped Express route handlers for persisting and
 *   retrieving Heritage Western Cape (HWC) NID and Section 34 submission
 *   checklists and registered conservation-body consultation logs under
 *   `/api/projects/:projectId/heritage-submissions`.
 *
 * RESPONSIBILITIES:
 *   - Fail closed with HTTP 500 when Firestore persistence is unavailable.
 *   - Enforce strict tenant and user ownership isolation (HTTP 403) on every
 *     read and write, with canonical super_admin override.
 *   - Validate projectId, submissionId, submissionType, checklist items,
 *     conservation-body consultations, and payload size bounds.
 *   - Sanitize Firestore writes to strip undefined fields and block prototype
 *     pollution keys.
 *
 * ARCHITECTURE ROLE:
 *   Backend route module mounted in server.ts with `planningLimiter` and
 *   `requireAuth()`. Uses explicit dependency injection so unit tests run
 *   without live credentials.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  computeThirtyDayCommentDeadline,
  type ConservationBodyConsultation,
  type ConservationConsultationStatus,
  type HwcChecklistItem,
  type HwcSubmissionRecord,
  type HwcSubmissionStatus,
  type HwcSubmissionType,
} from '../../types/heritageSubmission.ts';

export interface FirestoreDocSnapshotLike {
  exists: boolean;
  id?: string;
  data: () => unknown;
}

export interface FirestoreQuerySnapshotLike {
  docs: Array<{ id: string; data: () => unknown }>;
}

export interface FirestoreLike {
  collection: (name: string) => {
    doc: (id: string) => {
      get: () => Promise<FirestoreDocSnapshotLike>;
      set: (data: Record<string, unknown>) => Promise<unknown>;
    };
    where: (
      field: string,
      op: '==',
      value: string
    ) => {
      get: () => Promise<FirestoreQuerySnapshotLike>;
    };
  };
}

export interface HeritageSubmissionsRouteDependencies {
  getDb: () => FirestoreLike | null;
  getAdminApp: () => App | null;
  now?: () => Date;
  generateId?: () => string;
}

const COLLECTION_NAME = 'heritage_submissions';
const PROJECTS_COLLECTION = 'saved_projects';
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;
const MAX_PAYLOAD_BYTES = 100_000;
const MAX_CHECKLIST_ITEMS = 50;
const MAX_CONSULTATIONS = 50;

const VALID_SUBMISSION_TYPES = new Set<HwcSubmissionType>(['nid', 'section_34']);
const VALID_STATUSES = new Set<HwcSubmissionStatus>([
  'draft',
  'in_review',
  'ready_for_hwc',
  'submitted_offline',
]);
const VALID_CONSULTATION_STATUSES = new Set<ConservationConsultationStatus>([
  'pending',
  'comment_received',
  'no_objection',
  'objection',
  'lapsed',
]);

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
  db: FirestoreLike,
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

function sanitizeChecklist(raw: unknown): HwcChecklistItem[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_CHECKLIST_ITEMS) return null;
  const out: HwcChecklistItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const obj = item as Record<string, unknown>;
    const id =
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id.trim().slice(0, 64)
        : `item-${i + 1}`;
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 240) : '';
    if (!label) return null;
    const statutoryRef =
      typeof obj.statutoryRef === 'string' ? obj.statutoryRef.trim().slice(0, 120) : '';
    const notes = typeof obj.notes === 'string' ? obj.notes.trim().slice(0, 1000) : '';
    const updatedAt =
      typeof obj.updatedAt === 'string' && obj.updatedAt.trim().length > 0
        ? obj.updatedAt.trim().slice(0, 64)
        : null;
    out.push({
      id,
      label,
      statutoryRef,
      required: Boolean(obj.required),
      completed: Boolean(obj.completed),
      notes,
      updatedAt,
    });
  }
  return out;
}

function sanitizeConsultations(raw: unknown): ConservationBodyConsultation[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_CONSULTATIONS) return null;
  const out: ConservationBodyConsultation[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const obj = item as Record<string, unknown>;
    const id =
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id.trim().slice(0, 64)
        : `consult-${i + 1}`;
    const bodyName = typeof obj.bodyName === 'string' ? obj.bodyName.trim().slice(0, 180) : '';
    if (!bodyName) return null;
    const contactEmail =
      typeof obj.contactEmail === 'string' ? obj.contactEmail.trim().slice(0, 160) : '';
    const noticeDate =
      typeof obj.noticeDate === 'string' ? obj.noticeDate.trim().slice(0, 32) : '';
    const suppliedDeadline =
      typeof obj.commentDeadlineDate === 'string' ? obj.commentDeadlineDate.trim().slice(0, 32) : '';
    const commentDeadlineDate =
      suppliedDeadline || computeThirtyDayCommentDeadline(noticeDate);
    const rawStatus = typeof obj.responseStatus === 'string' ? obj.responseStatus.trim() : 'pending';
    const responseStatus: ConservationConsultationStatus = VALID_CONSULTATION_STATUSES.has(
      rawStatus as ConservationConsultationStatus
    )
      ? (rawStatus as ConservationConsultationStatus)
      : 'pending';
    const responseSummary =
      typeof obj.responseSummary === 'string' ? obj.responseSummary.trim().slice(0, 1500) : '';

    out.push({
      id,
      bodyName,
      contactEmail,
      noticeDate,
      commentDeadlineDate,
      responseStatus,
      responseSummary,
    });
  }
  return out;
}

/** GET /api/projects/:projectId/heritage-submissions */
export function createListHeritageSubmissionsHandler(
  deps: HeritageSubmissionsRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({
        error: 'Heritage submission persistence is currently unavailable.',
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
      const tenantId =
        typeof identity.tenantId === 'string' && identity.tenantId.trim()
          ? identity.tenantId.trim()
          : null;
      const isSuperAdmin = Boolean(identity.isSuperAdmin);

      const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Forbidden: Cannot access heritage submissions for another workspace project.',
          code: 'FORBIDDEN',
        });
      }

      const snap = await db.collection(COLLECTION_NAME).where('projectId', '==', projectId).get();
      const filterErf = typeof req.query.erfNumber === 'string' ? req.query.erfNumber.trim() : '';
      const filterType =
        typeof req.query.submissionType === 'string' ? req.query.submissionType.trim() : '';

      const submissions: HwcSubmissionRecord[] = [];
      for (const doc of snap.docs) {
        const data = doc.data() as HwcSubmissionRecord;
        if (!canAccessRecord(data, uid, tenantId, isSuperAdmin)) continue;
        if (filterErf && data.erfNumber !== filterErf) continue;
        if (filterType && data.submissionType !== filterType) continue;
        submissions.push({ ...data, id: data.id || doc.id });
      }

      submissions.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      return res.status(200).json({ success: true, submissions });
    } catch (err: unknown) {
      console.error('[API] Listing heritage submissions failed:', err);
      sendSafeError(res, err, { message: 'Failed to load heritage submissions.' });
    }
  };
}

/** GET /api/projects/:projectId/heritage-submissions/:submissionId */
export function createGetHeritageSubmissionHandler(
  deps: HeritageSubmissionsRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({
        error: 'Heritage submission persistence is currently unavailable.',
        code: 'PERSISTENCE_UNAVAILABLE',
      });
    }

    const projectId = String(req.params.projectId || '').trim();
    const submissionId = String(req.params.submissionId || '').trim();
    if (!ID_RE.test(projectId) || !ID_RE.test(submissionId)) {
      return res.status(400).json({ error: 'Invalid projectId or submissionId format.', code: 'INVALID_ID' });
    }

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const tenantId =
        typeof identity.tenantId === 'string' && identity.tenantId.trim()
          ? identity.tenantId.trim()
          : null;
      const isSuperAdmin = Boolean(identity.isSuperAdmin);

      const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Forbidden: Cannot access heritage submission for another workspace project.',
          code: 'FORBIDDEN',
        });
      }

      const doc = await db.collection(COLLECTION_NAME).doc(submissionId).get();
      if (!doc.exists) {
        return res.status(404).json({ error: 'Heritage submission not found.', code: 'NOT_FOUND' });
      }

      const data = doc.data() as HwcSubmissionRecord;
      if (data.projectId !== projectId) {
        return res.status(404).json({ error: 'Heritage submission not found in this project.', code: 'NOT_FOUND' });
      }
      if (!canAccessRecord(data, uid, tenantId, isSuperAdmin)) {
        return res.status(403).json({
          error: 'Forbidden: Cannot access heritage submission belonging to another user or tenant.',
          code: 'FORBIDDEN',
        });
      }

      return res.status(200).json({ success: true, submission: { ...data, id: data.id || doc.id } });
    } catch (err: unknown) {
      console.error('[API] Fetching heritage submission failed:', err);
      sendSafeError(res, err, { message: 'Failed to load heritage submission.' });
    }
  };
}

/** POST /api/projects/:projectId/heritage-submissions & PATCH /api/projects/:projectId/heritage-submissions/:submissionId */
export function createSaveHeritageSubmissionHandler(
  deps: HeritageSubmissionsRouteDependencies
): RequestHandler {
  return async (req, res, _next) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({
        error: 'Heritage submission persistence is currently unavailable.',
        code: 'PERSISTENCE_UNAVAILABLE',
      });
    }

    const projectId = String(req.params.projectId || '').trim();
    if (!ID_RE.test(projectId)) {
      return res.status(400).json({ error: 'Invalid projectId format.', code: 'INVALID_ID' });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawSize = Buffer.byteLength(JSON.stringify(body), 'utf8');
    if (rawSize > MAX_PAYLOAD_BYTES) {
      return res.status(400).json({
        error: 'Heritage submission payload exceeds maximum size limit (100 KB).',
        code: 'PAYLOAD_TOO_LARGE',
      });
    }

    const submissionType = body.submissionType;
    if (typeof submissionType !== 'string' || !VALID_SUBMISSION_TYPES.has(submissionType as HwcSubmissionType)) {
      return res.status(400).json({
        error: 'Invalid submissionType. Expected nid or section_34.',
        code: 'INVALID_PAYLOAD',
      });
    }

    const rawStatus = typeof body.status === 'string' ? body.status : 'draft';
    if (!VALID_STATUSES.has(rawStatus as HwcSubmissionStatus)) {
      return res.status(400).json({
        error: 'Invalid submission status.',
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

    const checklist = sanitizeChecklist(body.checklist ?? []);
    if (!checklist) {
      return res.status(400).json({
        error: 'Invalid HWC checklist items array.',
        code: 'INVALID_PAYLOAD',
      });
    }

    const consultations = sanitizeConsultations(body.consultations ?? []);
    if (!consultations) {
      return res.status(400).json({
        error: 'Invalid conservation-body consultation records array.',
        code: 'INVALID_PAYLOAD',
      });
    }

    const paramSubmissionId =
      typeof req.params.submissionId === 'string' && req.params.submissionId.trim().length > 0
        ? req.params.submissionId.trim()
        : null;
    const bodySubmissionId =
      typeof body.submissionId === 'string' && body.submissionId.trim().length > 0
        ? body.submissionId.trim()
        : null;
    const existingIdRaw = paramSubmissionId || bodySubmissionId;
    if (existingIdRaw && !ID_RE.test(existingIdRaw)) {
      return res.status(400).json({ error: 'Invalid submissionId format.', code: 'INVALID_ID' });
    }

    const suburb =
      typeof body.suburb === 'string' && body.suburb.trim().length > 0
        ? body.suburb.trim().slice(0, 128)
        : 'Cape Town';
    const defaultTitle =
      submissionType === 'nid'
        ? `HWC NID Package — Erf ${erfNumber}`
        : `HWC Section 34 Permit Package — Erf ${erfNumber}`;
    const title =
      typeof body.title === 'string' && body.title.trim().length > 0
        ? body.title.trim().slice(0, 200)
        : defaultTitle;
    const notes = typeof body.notes === 'string' ? body.notes.trim().slice(0, 4000) : '';
    const nowIso = (deps.now ?? (() => new Date()))().toISOString();

    try {
      const { decodedToken, identity } = (req as AuthedRequest).auth;
      const uid = decodedToken.uid;
      const tenantId =
        typeof identity.tenantId === 'string' && identity.tenantId.trim()
          ? identity.tenantId.trim()
          : null;
      const isSuperAdmin = Boolean(identity.isSuperAdmin);

      const access = await verifyProjectAccess(db, projectId, uid, tenantId, isSuperAdmin);
      if (!access.allowed) {
        return res.status(403).json({
          error: 'Forbidden: Cannot save heritage submission to another workspace project.',
          code: 'FORBIDDEN',
        });
      }

      let id = existingIdRaw || (deps.generateId ? deps.generateId() : `hwc-${crypto.randomUUID()}`);
      let version = 1;
      let createdAt = nowIso;
      let statusCode = 201;

      if (existingIdRaw) {
        const existingDoc = await db.collection(COLLECTION_NAME).doc(existingIdRaw).get();
        if (existingDoc.exists) {
          const existingData = existingDoc.data() as HwcSubmissionRecord;
          if (!canAccessRecord(existingData, uid, tenantId, isSuperAdmin)) {
            return res.status(403).json({
              error: 'Forbidden: Cannot overwrite heritage submission belonging to another user or tenant.',
              code: 'FORBIDDEN',
            });
          }
          if (existingData.projectId !== projectId) {
            return res.status(403).json({
              error: 'Forbidden: Heritage submission belongs to a different project.',
              code: 'FORBIDDEN',
            });
          }
          id = existingIdRaw;
          version =
            (typeof existingData.version === 'number' && existingData.version >= 1
              ? existingData.version
              : 1) + 1;
          createdAt = existingData.createdAt || nowIso;
          statusCode = 200;
        }
      }

      const record: HwcSubmissionRecord = {
        id,
        projectId,
        ownerUid: uid,
        tenantId: access.projectTenantId ?? tenantId,
        erfNumber,
        parcelId,
        suburb,
        submissionType: submissionType as HwcSubmissionType,
        status: rawStatus as HwcSubmissionStatus,
        version,
        title,
        checklist,
        consultations,
        notes,
        createdAt,
        updatedAt: nowIso,
      };

      await db.collection(COLLECTION_NAME).doc(id).set(record as unknown as Record<string, unknown>);
      return res.status(statusCode).json({ success: true, submission: record });
    } catch (err: unknown) {
      console.error('[API] Saving heritage submission failed:', err);
      sendSafeError(res, err, { message: 'Failed to save heritage submission.' });
    }
  };
}
