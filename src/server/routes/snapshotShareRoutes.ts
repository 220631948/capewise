/**
 * ============================================================
 * FILE: src/server/routes/snapshotShareRoutes.ts
 * PURPOSE:
 *   Express route handlers for creating, listing, revoking (authenticated),
 *   and publicly resolving (read-only) signed snapshot share links.
 *
 * RESPONSIBILITIES:
 *   - POST /api/share/snapshots (auth-gated): mint signed expiring snapshot link
 *   - GET /api/share/snapshots (auth-gated): list tenant-owned snapshot links
 *   - POST /api/share/snapshots/:snapshotId/revoke (auth-gated): revoke snapshot
 *   - GET /api/share/snapshots/:token (public read-only): verify signature,
 *     expiry, and revocation state; emit X-Robots-Tag: noindex, nofollow
 *
 * ARCHITECTURE ROLE:
 *   Modular Express handler factory mounted in server.ts behind rate limiters
 *   and (for write/list endpoints) requireAuth().
 *
 * KEY ELEMENTS:
 *   - SnapshotShareRouteDeps
 *   - createCreateSnapshotHandler
 *   - createListSnapshotsHandler
 *   - createRevokeSnapshotHandler
 *   - createResolvePublicSnapshotHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../services/share/snapshotShareService.ts
 *   - ../../services/share/snapshotShareTypes.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial route handlers for read-only tokenized snapshot links.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import {
  SnapshotShareError,
  createSnapshotRecord,
  listTenantSnapshots,
  resolvePublicSnapshotRecord,
  revokeSnapshotRecord,
} from '../../services/share/snapshotShareService.ts';
import type { CreateSnapshotInput, SnapshotKind } from '../../services/share/snapshotShareTypes.ts';

export interface SnapshotShareRouteDeps {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  signingSecret?: string;
  now?: () => Date;
}

function resolveVerifiedActor(req: any): { uid: string; tenantId: string; isSuperAdmin: boolean } | null {
  const identity = req.auth?.identity;
  const uid = typeof identity?.uid === 'string' ? identity.uid.trim() : '';
  const tenantId =
    typeof identity?.tenantId === 'string' && identity.tenantId.trim()
      ? identity.tenantId.trim()
      : '';
  if (!uid) return null;
  return {
    uid,
    tenantId,
    isSuperAdmin: Boolean(identity?.isSuperAdmin),
  };
}

export function createCreateSnapshotHandler(deps: SnapshotShareRouteDeps): RequestHandler {
  const { getDb, sanitizeAgentText, signingSecret, now } = deps;

  return async (req, res) => {
    try {
      const actor = resolveVerifiedActor(req);
      if (!actor || !actor.tenantId) {
        return res.status(403).json({
          error: 'Missing tenant context.',
          code: 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Service temporarily unavailable.',
          code: 'DB_UNAVAILABLE',
        });
      }

      const body = (req.body ?? {}) as CreateSnapshotInput;
      const result = await createSnapshotRecord(
        { db, sanitizeText: sanitizeAgentText, signingSecret, now },
        { uid: actor.uid, tenantId: actor.tenantId },
        body
      );

      return res.status(201).json(result);
    } catch (err: unknown) {
      if (err instanceof SnapshotShareError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      return res.status(500).json({
        error: 'Failed to create snapshot share link.',
        code: 'SNAPSHOT_CREATE_FAILED',
      });
    }
  };
}

export function createListSnapshotsHandler(deps: SnapshotShareRouteDeps): RequestHandler {
  const { getDb, sanitizeAgentText, signingSecret, now } = deps;

  return async (req, res) => {
    try {
      const actor = resolveVerifiedActor(req);
      if (!actor || !actor.tenantId) {
        return res.status(403).json({
          error: 'Missing tenant context.',
          code: 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Service temporarily unavailable.',
          code: 'DB_UNAVAILABLE',
        });
      }

      const rawKind = typeof req.query?.kind === 'string' ? req.query.kind.trim().toLowerCase() : '';
      const kind: SnapshotKind | undefined =
        rawKind === 'compare' || rawKind === 'map' ? rawKind : undefined;

      const snapshots = await listTenantSnapshots(
        { db, sanitizeText: sanitizeAgentText, signingSecret, now },
        { tenantId: actor.tenantId },
        { kind }
      );

      return res.json({ success: true, snapshots });
    } catch (err: unknown) {
      if (err instanceof SnapshotShareError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      return res.status(500).json({
        error: 'Failed to load snapshot links.',
        code: 'SNAPSHOT_LIST_FAILED',
      });
    }
  };
}

export function createRevokeSnapshotHandler(deps: SnapshotShareRouteDeps): RequestHandler {
  const { getDb, sanitizeAgentText, signingSecret, now } = deps;

  return async (req, res) => {
    try {
      const actor = resolveVerifiedActor(req);
      if (!actor || (!actor.tenantId && !actor.isSuperAdmin)) {
        return res.status(403).json({
          error: 'Missing tenant context.',
          code: 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Service temporarily unavailable.',
          code: 'DB_UNAVAILABLE',
        });
      }

      const snapshotId = typeof req.params?.snapshotId === 'string' ? req.params.snapshotId : '';
      const result = await revokeSnapshotRecord(
        { db, sanitizeText: sanitizeAgentText, signingSecret, now },
        actor,
        snapshotId
      );

      return res.json({ success: true, ...result });
    } catch (err: unknown) {
      if (err instanceof SnapshotShareError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      return res.status(500).json({
        error: 'Failed to revoke snapshot link.',
        code: 'SNAPSHOT_REVOKE_FAILED',
      });
    }
  };
}

export function createResolvePublicSnapshotHandler(deps: SnapshotShareRouteDeps): RequestHandler {
  const { getDb, sanitizeAgentText, signingSecret, now } = deps;

  return async (req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');

    try {
      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Service temporarily unavailable.',
          code: 'DB_UNAVAILABLE',
        });
      }

      const token = typeof req.params?.token === 'string' ? req.params.token : '';
      const rawKind = typeof req.query?.kind === 'string' ? req.query.kind.trim().toLowerCase() : '';
      const expectedKind: SnapshotKind | undefined =
        rawKind === 'compare' || rawKind === 'map' ? rawKind : undefined;

      const snapshot = await resolvePublicSnapshotRecord(
        { db, sanitizeText: sanitizeAgentText, signingSecret, now },
        token,
        expectedKind
      );

      return res.json({ success: true, snapshot });
    } catch (err: unknown) {
      if (err instanceof SnapshotShareError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      return res.status(500).json({
        error: 'Unable to load shared snapshot.',
        code: 'SNAPSHOT_RESOLVE_FAILED',
      });
    }
  };
}
