/**
 * ============================================================
 * FILE: src/server/routes/popiaDsarRoutes.ts
 * PURPOSE:
 *   Tenant-admin POPIA compliance and DSAR (Data Subject Access Request)
 *   API router. Exposes search, export, rectification, Section 69 marketing
 *   suppression, cross-store erasure, immutable audit log listing, and
 *   on-demand retention cleanup strictly scoped to the caller's verified
 *   `tenantId`.
 *
 * RESPONSIBILITIES:
 *   - POST /api/popia/dsar/search  — locate subject leads, import audits & consent events
 *   - POST /api/popia/dsar/export  — export JSON DSAR bundle + immutable audit receipt
 *   - POST /api/popia/dsar/rectify — rectify lead contact details across Firestore & PostgreSQL
 *   - POST /api/popia/dsar/opt-out — record POPIA Section 69 marketing suppression
 *   - POST /api/popia/dsar/erase   — erase personal data across Firestore & PostgreSQL
 *   - GET  /api/popia/audit        — list recent tenant compliance audit events
 *   - POST /api/popia/retention/run — trigger tenant retention cleanup & return metrics
 *
 * ARCHITECTURE ROLE:
 *   Mounted in server.ts behind rate limiting, `requireAuth()`, and
 *   `adminRequireRole(['tenant_admin', 'super_admin'])`.
 *
 * KEY ELEMENTS:
 *   - PopiaDsarRouteDependencies
 *   - createPopiaDsarRouter(deps)
 *
 * DEPENDENCIES:
 *   - express (Router, Request, Response)
 *   - zod (z) for request validation
 *   - ../services/popiaComplianceService.ts
 *   - ../services/retentionCleanupService.ts
 *
 * DATA FLOW:
 *   Input: Verified tenant_admin / super_admin Bearer request
 *   Output: Tenant-scoped DSAR payloads and immutable audit receipts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for POPIA DSAR & retention console.
 *
 * AI AGENT NOTES:
 *   - Never accept `tenantId` from req.body or req.query; derive strictly
 *     from `(req as AuthedRequest).auth.identity.tenantId`.
 *   - Never log raw contact identifiers in server console output.
 * ============================================================
 */

import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import type { App } from 'firebase-admin/app';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  searchTenantDataSubject,
  exportTenantDataSubject,
  rectifyTenantLead,
  suppressTenantMarketing,
  eraseTenantDataSubject,
  listTenantPopiaAuditEvents,
} from '../services/popiaComplianceService.ts';
import { runRetentionCleanup } from '../services/retentionCleanupService.ts';

export interface PopiaDsarRouteDependencies {
  getDb: () => any;
  getAdminApp: () => App | null;
}

const identifierSchema = z.object({
  identifier: z.string().trim().min(2, 'Contact identifier is required').max(200),
});

const rectifySchema = z.object({
  leadId: z.string().trim().min(1).max(120),
  clientName: z.string().trim().min(1).max(200).optional(),
  clientContact: z.string().trim().min(1).max(200).optional(),
  notes: z.string().max(2000).optional(),
});

function resolveVerifiedTenantAdmin(req: Request): {
  tenantId: string;
  actor: { uid: string; email: string };
  isSuperAdmin: boolean;
} | null {
  const auth = (req as AuthedRequest).auth;
  if (!auth?.identity?.uid) return null;
  const role = auth.identity.role;
  const isAllowed = role === 'tenant_admin' || role === 'super_admin' || auth.identity.isSuperAdmin;
  if (!isAllowed) return null;
  const tenantId = (auth.identity.tenantId || '').trim();
  if (!tenantId && !auth.identity.isSuperAdmin) return null;
  return {
    tenantId: tenantId || auth.identity.uid,
    actor: {
      uid: auth.decodedToken.uid,
      email: auth.decodedToken.email || '',
    },
    isSuperAdmin: Boolean(auth.identity.isSuperAdmin),
  };
}

export function createPopiaDsarRouter(deps: PopiaDsarRouteDependencies): Router {
  const router = Router();

  router.post('/api/popia/dsar/search', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
    const caller = resolveVerifiedTenantAdmin(req);
    if (!caller) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant administrator access is required.' } });
    }

    const parse = identifierSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'A valid contact identifier is required.', details: parse.error.issues },
      });
    }

    try {
      const result = await searchTenantDataSubject(caller.tenantId, parse.data.identifier, db);
      return res.json(result);
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to search data subject records.' });
    }
  });

  router.post('/api/popia/dsar/export', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
    const caller = resolveVerifiedTenantAdmin(req);
    if (!caller) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant administrator access is required.' } });
    }

    const parse = identifierSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'A valid contact identifier is required.', details: parse.error.issues },
      });
    }

    try {
      const exported = await exportTenantDataSubject(caller.tenantId, parse.data.identifier, caller.actor, db);
      return res.json(exported);
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to export data subject records.' });
    }
  });

  router.post('/api/popia/dsar/rectify', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
    const caller = resolveVerifiedTenantAdmin(req);
    if (!caller) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant administrator access is required.' } });
    }

    const parse = rectifySchema.safeParse(req.body ?? {});
    if (
      !parse.success ||
      (parse.data.clientName === undefined &&
        parse.data.clientContact === undefined &&
        parse.data.notes === undefined)
    ) {
      return res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Specify leadId and at least one field to rectify.',
        },
      });
    }

    try {
      const result = await rectifyTenantLead(caller.tenantId, parse.data, caller.actor, db);
      return res.json(result);
    } catch (err: unknown) {
      if (err instanceof Error && err.message === 'FORBIDDEN_CROSS_TENANT') {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Cross-tenant access denied.' } });
      }
      return sendSafeError(res, err, { message: 'Failed to rectify data subject record.' });
    }
  });

  router.post('/api/popia/dsar/opt-out', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
    const caller = resolveVerifiedTenantAdmin(req);
    if (!caller) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant administrator access is required.' } });
    }

    const parse = identifierSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'A valid contact identifier is required.', details: parse.error.issues },
      });
    }

    try {
      const result = await suppressTenantMarketing(caller.tenantId, parse.data.identifier, caller.actor, db);
      return res.json(result);
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to record marketing opt-out.' });
    }
  });

  router.post('/api/popia/dsar/erase', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
    const caller = resolveVerifiedTenantAdmin(req);
    if (!caller) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant administrator access is required.' } });
    }

    const parse = identifierSchema.safeParse(req.body ?? {});
    if (!parse.success) {
      return res.status(400).json({
        error: { code: 'VALIDATION_ERROR', message: 'A valid contact identifier is required.', details: parse.error.issues },
      });
    }

    try {
      const result = await eraseTenantDataSubject(caller.tenantId, parse.data.identifier, caller.actor, db);
      return res.json(result);
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to erase data subject records.' });
    }
  });

  router.get('/api/popia/audit', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
    const caller = resolveVerifiedTenantAdmin(req);
    if (!caller) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant administrator access is required.' } });
    }

    const limit = Number(req.query.limit ?? 50);
    try {
      const events = await listTenantPopiaAuditEvents(caller.tenantId, db, Number.isFinite(limit) ? limit : 50);
      return res.json({ tenantId: caller.tenantId, events });
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to load compliance audit events.' });
    }
  });

  router.post('/api/popia/retention/run', async (req: Request, res: Response) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: { code: 'DB_UNAVAILABLE', message: 'Database unavailable' } });
    }
    const caller = resolveVerifiedTenantAdmin(req);
    if (!caller) {
      return res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Tenant administrator access is required.' } });
    }

    try {
      const metrics = await runRetentionCleanup(db, {
        tenantId: caller.tenantId,
        actorUid: caller.actor.uid,
      });
      return res.json({ success: true, metrics });
    } catch (err) {
      return sendSafeError(res, err, { message: 'Failed to execute retention cleanup.' });
    }
  });

  return router;
}
