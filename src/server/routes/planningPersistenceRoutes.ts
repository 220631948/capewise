/**
 * ============================================================
 * FILE: src/server/routes/planningPersistenceRoutes.ts
 * PURPOSE:
 *   Authenticated, tenant-scoped Express route handlers for persisting
 *   Civic Voice participatory submissions/upvotes and Urban Change
 *   Detection planner verifications in Firestore.
 *
 * RESPONSIBILITIES:
 *   - Enforce fail-closed Firebase Admin / Firestore availability checks
 *   - Derive tenantId and uid strictly from verified Firebase Auth claims
 *   - Enforce POPIA PII stripping, Resident #XXX anonymised author tags,
 *     and EPSG:4326 / Null-Island coordinate validation on Civic Voice creates
 *   - Prevent cross-tenant reads, upvotes, or verification mutations
 *
 * ARCHITECTURE ROLE:
 *   Backend route module under src/server/routes modeled on
 *   fieldObservationsRoutes.ts. server.ts keeps registration and
 *   requireAuth() inline so scripts/route-auth-parity.test.ts verifies
 *   the auth posture beside every route path.
 *
 * KEY ELEMENTS:
 *   - PlanningPersistenceRouteDependencies
 *   - createListParticipatorySubmissionsHandler(deps)
 *   - createCreateParticipatorySubmissionHandler(deps)
 *   - createUpvoteParticipatorySubmissionHandler(deps)
 *   - createListUrbanChangesHandler(deps)
 *   - createVerifyUrbanChangeHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (type-only: RequestHandler)
 *   - firebase-admin/app (type-only: App)
 *   - ../authGuard.ts (type-only: AuthedRequest)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *   - ../../services/planning/CommunityMappingService.ts (stripPii, validateSubmissionData)
 *   - ../../services/planning/UrbanChangeDetectionService.ts (UrbanChangeDetectionService)
 *   - ../../types/planning.ts (ParticipatorySubmission, VerificationStatus)
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated Express requests scoped to caller's verified tenantId
 *   Output: Tenant-scoped Firestore records for participatory_submissions and urban_change_verifications
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation for tenant-scoped studio persistence on /app/planning.
 *
 * AI AGENT NOTES:
 *   - Never move requireAuth() into this module — registration in server.ts owns it.
 *   - Never trust tenantId or userId from req.body or client headers.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { stripPii, validateSubmissionData } from '../../services/planning/CommunityMappingService.ts';
import { UrbanChangeDetectionService } from '../../services/planning/UrbanChangeDetectionService.ts';
import type {
  ModerationState,
  ParticipatorySubmission,
  VerificationStatus,
} from '../../types/planning.ts';

export interface PlanningPersistenceRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
}

const VALID_VERIFICATION_STATUSES = new Set<VerificationStatus>([
  'unverified',
  'confirmed_by_planner',
  'false_positive',
  'flagged_for_fieldwork',
]);

const PLANNING_ID_RE = /^[A-Za-z0-9][A-Za-z0-9\-_:.]{0,127}$/;

function resolveCallerTenant(req: AuthedRequest): { tenantId: string; uid: string; isSuperAdmin: boolean } {
  const { decodedToken, identity } = req.auth;
  const tenantId = identity.tenantId || (typeof decodedToken.tenantId === 'string' ? decodedToken.tenantId : '') || '';
  return {
    tenantId,
    uid: decodedToken.uid,
    isSuperAdmin: identity.isSuperAdmin === true,
  };
}

function sanitizeText(value: unknown, maxLen: number): string {
  return stripPii(String(value ?? '')).trim().slice(0, maxLen);
}

/**
 * GET /api/planning/participatory/submissions
 * Lists Civic Voice participatory submissions scoped to the authenticated tenant.
 */
export function createListParticipatorySubmissionsHandler(
  deps: PlanningPersistenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ success: false, error: 'Firebase Admin not initialized' });
    }

    try {
      const { tenantId } = resolveCallerTenant(req as AuthedRequest);
      if (!tenantId) {
        return res.status(403).json({ success: false, error: 'Tenant scope required to list civic submissions.' });
      }

      const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim().slice(0, 128) : undefined;
      const snapshot = await db
        .collection('participatory_submissions')
        .where('tenantId', '==', tenantId)
        .get();

      let submissions: ParticipatorySubmission[] = [];
      snapshot.forEach((docSnap: any) => {
        const data = docSnap.data() || {};
        submissions.push({
          ...data,
          id: docSnap.id,
          tenantId: data.tenantId || tenantId,
          upvotes: typeof data.upvotes === 'number' ? data.upvotes : 0,
        } as ParticipatorySubmission);
      });

      if (projectId) {
        submissions = submissions.filter((s) => s.projectId === projectId);
      }

      submissions.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      res.json({ success: true, count: submissions.length, submissions });
    } catch (err: unknown) {
      console.error('[API] Listing participatory submissions failed:', err);
      sendSafeError(res, err, { message: 'Failed to load civic submissions.' });
    }
  };
}

/**
 * POST /api/planning/participatory/submissions
 * Validates, POPIA-anonymises, and persists a Civic Voice submission under the caller's tenant.
 */
export function createCreateParticipatorySubmissionHandler(
  deps: PlanningPersistenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ success: false, error: 'Firebase Admin not initialized' });
    }

    try {
      const { tenantId } = resolveCallerTenant(req as AuthedRequest);
      if (!tenantId) {
        return res.status(403).json({ success: false, error: 'Tenant scope required to create civic submissions.' });
      }

      const raw = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      // POPIA: never persist raw author identity; tenantId comes exclusively from verified token
      const {
        authorName: _authorName,
        authorEmail: _authorEmail,
        authorPhone: _authorPhone,
        tenantId: _ignoredTenantId,
        ...rest
      } = raw;
      void _authorName;
      void _authorEmail;
      void _authorPhone;
      void _ignoredTenantId;

      const candidate = {
        ...rest,
        tenantId,
        projectId: typeof rest.projectId === 'string' && rest.projectId.trim() ? rest.projectId.trim().slice(0, 128) : null,
        category: typeof rest.category === 'string' ? rest.category : 'community_facility_need',
        title: sanitizeText(rest.title, 140),
        description: sanitizeText(rest.description, 2000),
        geometryType: typeof rest.geometryType === 'string' ? rest.geometryType : 'Point',
        coordinates: rest.coordinates,
      };

      if (!candidate.title) {
        return res.status(400).json({ success: false, error: 'Submission title is required.' });
      }

      try {
        validateSubmissionData(candidate);
      } catch (validationErr) {
        return res.status(400).json({
          success: false,
          error: validationErr instanceof Error ? validationErr.message : 'Invalid submission payload.',
        });
      }

      const docRef = db.collection('participatory_submissions').doc();
      const submission: ParticipatorySubmission = {
        id: docRef.id,
        tenantId,
        projectId: candidate.projectId,
        category: candidate.category as ParticipatorySubmission['category'],
        title: candidate.title,
        description: candidate.description,
        geometryType: candidate.geometryType as ParticipatorySubmission['geometryType'],
        coordinates: candidate.coordinates as ParticipatorySubmission['coordinates'],
        moderationState: 'pending_review' as ModerationState,
        upvotes: 1,
        anonymisedAuthorTag: `Resident #${Math.floor(100 + Math.random() * 900)}`,
        createdAt: new Date().toISOString(),
        ...(typeof rest.attachmentUrl === 'string' ? { attachmentUrl: rest.attachmentUrl } : {}),
      };

      await docRef.set(submission);
      res.status(201).json({ success: true, submission });
    } catch (err: unknown) {
      console.error('[API] Creating participatory submission failed:', err);
      sendSafeError(res, err, { message: 'Failed to save civic submission.' });
    }
  };
}

/**
 * POST /api/planning/participatory/submissions/:id/upvote
 * Increments the upvote counter on a tenant-scoped Civic Voice submission.
 */
export function createUpvoteParticipatorySubmissionHandler(
  deps: PlanningPersistenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ success: false, error: 'Firebase Admin not initialized' });
    }

    const submissionId = String(req.params.id || '').trim();
    if (!PLANNING_ID_RE.test(submissionId)) {
      return res.status(400).json({ success: false, error: 'Invalid submission identifier.' });
    }

    try {
      const { tenantId, isSuperAdmin } = resolveCallerTenant(req as AuthedRequest);
      if (!tenantId && !isSuperAdmin) {
        return res.status(403).json({ success: false, error: 'Tenant scope required to upvote submissions.' });
      }

      const docRef = db.collection('participatory_submissions').doc(submissionId);
      const snap = await docRef.get();
      if (!snap.exists) {
        return res.status(404).json({ success: false, error: 'Submission not found.' });
      }

      const data = snap.data() || {};
      if (!isSuperAdmin && data.tenantId !== tenantId) {
        return res.status(403).json({ success: false, error: 'Forbidden: submission belongs to another tenant.' });
      }

      const nextUpvotes = (typeof data.upvotes === 'number' ? data.upvotes : 0) + 1;
      await docRef.update({ upvotes: nextUpvotes });

      res.json({
        success: true,
        submission: {
          ...data,
          id: docRef.id,
          upvotes: nextUpvotes,
        },
      });
    } catch (err: unknown) {
      console.error('[API] Upvoting participatory submission failed:', err);
      sendSafeError(res, err, { message: 'Failed to record upvote.' });
    }
  };
}

/**
 * GET /api/planning/changes
 * Returns suburb-filtered Urban Change observations merged with tenant-scoped
 * Firestore verification statuses.
 */
export function createListUrbanChangesHandler(
  deps: PlanningPersistenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ success: false, error: 'Firebase Admin not initialized' });
    }

    try {
      const { tenantId } = resolveCallerTenant(req as AuthedRequest);
      const suburb = typeof req.query.suburb === 'string' ? sanitizeText(req.query.suburb, 120) || undefined : undefined;
      const verificationRaw = typeof req.query.verification === 'string' ? req.query.verification.trim() : undefined;

      if (verificationRaw && !VALID_VERIFICATION_STATUSES.has(verificationRaw as VerificationStatus)) {
        return res.status(400).json({ success: false, error: 'Invalid verification filter.' });
      }

      const baseObservations = await UrbanChangeDetectionService.getObservations(suburb);

      const persistedByObsId = new Map<string, { verificationStatus: VerificationStatus; verifiedBy?: string; verifiedAt?: string }>();
      if (tenantId) {
        const snapshot = await db
          .collection('urban_change_verifications')
          .where('tenantId', '==', tenantId)
          .get();
        snapshot.forEach((docSnap: any) => {
          const data = docSnap.data() || {};
          if (typeof data.observationId === 'string' && VALID_VERIFICATION_STATUSES.has(data.verificationStatus)) {
            persistedByObsId.set(data.observationId, {
              verificationStatus: data.verificationStatus,
              verifiedBy: typeof data.verifiedBy === 'string' ? data.verifiedBy : undefined,
              verifiedAt: typeof data.verifiedAt === 'string' ? data.verifiedAt : undefined,
            });
          }
        });
      }

      let merged = baseObservations.map((obs) => {
        const persisted = persistedByObsId.get(obs.id);
        return persisted ? { ...obs, ...persisted } : obs;
      });

      if (verificationRaw) {
        merged = merged.filter((o) => o.verificationStatus === verificationRaw);
      }

      res.json({ success: true, count: merged.length, observations: merged });
    } catch (err: unknown) {
      console.error('[API] Loading urban change observations failed:', err);
      sendSafeError(res, err, { message: 'Failed to load urban change observations.' });
    }
  };
}

/**
 * POST /api/planning/changes/:id/verify
 * Persists a planner's verification decision for an Urban Change observation
 * under the authenticated tenant scope.
 */
export function createVerifyUrbanChangeHandler(
  deps: PlanningPersistenceRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ success: false, error: 'Firebase Admin not initialized' });
    }

    const observationId = String(req.params.id || '').trim();
    if (!PLANNING_ID_RE.test(observationId)) {
      return res.status(400).json({ success: false, error: 'Invalid observation identifier.' });
    }

    try {
      const { tenantId, uid } = resolveCallerTenant(req as AuthedRequest);
      if (!tenantId) {
        return res.status(403).json({ success: false, error: 'Tenant scope required to verify observations.' });
      }

      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const status = String(body.verificationStatus || 'confirmed_by_planner') as VerificationStatus;
      if (!VALID_VERIFICATION_STATUSES.has(status)) {
        return res.status(400).json({ success: false, error: 'Invalid verificationStatus value.' });
      }

      const known = await UrbanChangeDetectionService.getObservations();
      const base = known.find((o) => o.id === observationId);
      if (!base) {
        return res.status(404).json({ success: false, error: 'Observation not found.' });
      }

      const verifiedAt = new Date().toISOString();
      const docId = `${tenantId}__${observationId}`;
      const record = {
        id: docId,
        observationId,
        tenantId,
        verificationStatus: status,
        verifiedBy: uid,
        verifiedAt,
      };

      await db.collection('urban_change_verifications').doc(docId).set(record, { merge: true });

      res.json({
        success: true,
        observation: {
          ...base,
          verificationStatus: status,
          verifiedBy: uid,
          verifiedAt,
        },
      });
    } catch (err: unknown) {
      console.error('[API] Verifying urban change observation failed:', err);
      sendSafeError(res, err, { message: 'Failed to persist observation verification.' });
    }
  };
}
