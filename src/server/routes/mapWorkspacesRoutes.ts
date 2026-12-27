/**
 * ============================================================
 * FILE: src/server/routes/mapWorkspacesRoutes.ts
 * PURPOSE:
 *   Express route handler factories for shared map workspaces, role-based
 *   collaborator invites, revocable shareable map links, workspace activity
 *   logging, and location-pinned spatial comment threads.
 *
 * RESPONSIBILITIES:
 *   - Enforce workspace role permissions (view, comment, edit) server-side
 *   - Enforce tenant and workspace isolation so unauthorized callers cannot
 *     enumerate or read private shared maps or comments
 *   - Persist shared map snapshots, collaborator invites, member rosters,
 *     activity events, and threaded spatial comments in Firestore
 *   - Validate spatial comment WGS84 coordinates (rejecting Null Island and
 *     out-of-range Mercator latitudes)
 *
 * ARCHITECTURE ROLE:
 *   Backend route module consumed by server.ts, which owns Express route
 *   registration, rate limiting, and inline requireAuth() middleware.
 *
 * KEY ELEMENTS:
 *   - WorkspaceRole, SharedMapWorkspace, SpatialComment types
 *   - resolveWorkspaceRole, hasMinimumRole authorization helpers
 *   - createMapWorkspacesHandlers(deps)
 *
 * DEPENDENCIES:
 *   - node:crypto (randomBytes, randomUUID)
 *   - express (type-only: RequestHandler)
 *   - ../authGuard.ts (type-only: AuthedRequest, RequesterIdentity)
 *   - ../http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated Express requests with req.auth populated
 *          by requireAuth().
 *   Output: JSON envelopes for workspaces, invites, members, activity, and
 *           spatial comment threads; 400/403/404/500 on validation or authz errors.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial implementation for shared map workspaces with
 *     view/comment/edit RBAC and location-pinned spatial comment threads.
 *
 * AI AGENT NOTES:
 *   - Keep requireAuth() and rateLimit() inline at registration sites in server.ts.
 *   - Never write undefined values to Firestore documents.
 *   - Never allow View-only users to post comments, reply, resolve threads,
 *     or modify workspace settings/invites.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, RequestHandler } from 'express';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export type WorkspaceRole = 'view' | 'comment' | 'edit';

const VALID_ROLES = new Set<WorkspaceRole>(['view', 'comment', 'edit']);
const ROLE_RANK: Record<WorkspaceRole, number> = {
  view: 1,
  comment: 2,
  edit: 3,
};

const MAX_MERCATOR_LAT = 85.0511;
const MAX_LAYERS = 10;
const ALLOWED_BASE_MAPS = new Set<string>([
  'satellite',
  'roadmap',
  'hybrid',
  'terrain',
  'none',
  'dark',
  'streets',
  'outdoor',
  'navigation',
  'mapbox',
]);

export interface WorkspaceViewportSnapshot {
  lat: number;
  lng: number;
  zoom: number;
  activeLayers: string[];
  baseMap: string;
}

export interface WorkspaceMember {
  uid: string;
  email: string;
  role: WorkspaceRole;
  addedAt: string;
}

export interface WorkspaceInvite {
  id: string;
  email: string;
  role: WorkspaceRole;
  invitedByUid: string;
  invitedByEmail: string;
  status: 'pending' | 'accepted' | 'revoked';
  createdAt: string;
}

export interface WorkspaceActivityItem {
  id: string;
  type: 'meet_created' | 'invite_sent' | 'share_updated' | 'member_updated';
  message: string;
  url: string | null;
  actorUid: string;
  actorEmail: string;
  createdAt: string;
}

export interface SharedMapWorkspace {
  id: string;
  name: string;
  tenantId: string;
  ownerUid: string;
  ownerEmail: string;
  viewport: WorkspaceViewportSnapshot;
  shareToken: string | null;
  shareRole: WorkspaceRole;
  members: Record<string, WorkspaceMember>;
  memberUids: string[];
  invites: WorkspaceInvite[];
  activity: WorkspaceActivityItem[];
  createdAt: string;
  updatedAt: string;
}

export interface SpatialCommentReply {
  id: string;
  authorUid: string;
  authorEmail: string;
  body: string;
  createdAt: string;
}

export interface SpatialComment {
  id: string;
  workspaceId: string;
  tenantId: string;
  ownerUid: string;
  authorEmail: string;
  body: string;
  lat: number;
  lng: number;
  viewport: WorkspaceViewportSnapshot;
  status: 'open' | 'resolved';
  resolvedByUid: string | null;
  resolvedAt: string | null;
  replies: SpatialCommentReply[];
  createdAt: string;
  updatedAt: string;
}

export interface FirestoreDocSnapshotLike {
  id: string;
  exists?: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface FirestoreQuerySnapshotLike {
  docs: FirestoreDocSnapshotLike[];
}

export interface FirestoreQueryLike {
  where: (field: string, op: '==' | 'array-contains', value: unknown) => FirestoreQueryLike;
  limit: (n: number) => FirestoreQueryLike;
  get: () => Promise<FirestoreQuerySnapshotLike>;
}

export interface FirestoreDocRefLike {
  get: () => Promise<FirestoreDocSnapshotLike>;
  set: (data: SharedMapWorkspace | SpatialComment) => Promise<unknown>;
}

export interface FirestoreCollectionLike {
  doc: (id: string) => FirestoreDocRefLike;
  where: (field: string, op: '==' | 'array-contains', value: unknown) => FirestoreQueryLike;
  limit: (n: number) => FirestoreQueryLike;
}

export interface FirestoreLike {
  collection: (name: string) => FirestoreCollectionLike;
}

export interface MapWorkspacesRouteDependencies {
  getDb: () => FirestoreLike | null | undefined;
}

export function isValidWorkspaceRole(value: unknown): value is WorkspaceRole {
  return typeof value === 'string' && VALID_ROLES.has(value as WorkspaceRole);
}

export function hasMinimumRole(
  actual: WorkspaceRole | null,
  required: WorkspaceRole,
): boolean {
  if (!actual) return false;
  return ROLE_RANK[actual] >= ROLE_RANK[required];
}

export function isValidWgs84Coord(lat: unknown, lng: unknown): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > MAX_MERCATOR_LAT || Math.abs(lng) > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function sanitizeViewport(raw: unknown): WorkspaceViewportSnapshot {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const latNum = typeof input.lat === 'number' && Number.isFinite(input.lat) ? input.lat : -33.9249;
  const lngNum = typeof input.lng === 'number' && Number.isFinite(input.lng) ? input.lng : 18.4241;
  const validCoord = isValidWgs84Coord(latNum, lngNum);
  const lat = validCoord ? latNum : -33.9249;
  const lng = validCoord ? lngNum : 18.4241;
  const rawZoom = typeof input.zoom === 'number' && Number.isFinite(input.zoom) ? input.zoom : 13;
  const zoom = Math.min(22, Math.max(0, rawZoom));
  const rawLayers = Array.isArray(input.activeLayers) ? input.activeLayers : [];
  const activeLayers = Array.from(
    new Set(
      rawLayers
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim()),
    ),
  ).slice(0, MAX_LAYERS);
  const rawBase = typeof input.baseMap === 'string' ? input.baseMap.trim().toLowerCase() : 'roadmap';
  const baseMap = ALLOWED_BASE_MAPS.has(rawBase) ? rawBase : 'roadmap';

  return { lat, lng, zoom, activeLayers, baseMap };
}

function generateShareToken(): string {
  return crypto.randomBytes(18).toString('base64url');
}

function normalizeEmail(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

const FORBIDDEN_MEMBER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SAFE_MEMBER_UID_RE = /^[A-Za-z0-9_.:-]{1,128}$/;

function isSafeMemberUid(uid: string): boolean {
  return SAFE_MEMBER_UID_RE.test(uid) && !FORBIDDEN_MEMBER_KEYS.has(uid);
}

function isValidEmail(email: string): boolean {
  if (email.length < 5 || email.length > 254) return false;
  if (/\s/.test(email)) return false;
  const atIndex = email.indexOf('@');
  if (atIndex <= 0 || atIndex !== email.lastIndexOf('@')) return false;
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  if (local.length > 64 || domain.length < 3) return false;
  const dotIndex = domain.indexOf('.');
  if (dotIndex <= 0 || dotIndex === domain.length - 1) return false;
  return !domain.includes('..');
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Resolves the caller's effective role on a shared map workspace.
 * Enforces strict tenant/workspace isolation:
 * - super_admin -> 'edit'
 * - workspace owner -> 'edit'
 * - explicit member in workspace.members[uid] -> member.role
 * - matching non-revoked shareToken -> workspace.shareRole
 * - otherwise -> null (no access)
 */
export function resolveWorkspaceRole(
  workspace: SharedMapWorkspace,
  identity: RequesterIdentity,
  uid: string,
  shareTokenParam: string | null,
): WorkspaceRole | null {
  if (identity.isSuperAdmin) return 'edit';
  if (workspace.ownerUid === uid) return 'edit';

  const member = workspace.members?.[uid];
  if (member && isValidWorkspaceRole(member.role)) {
    return member.role;
  }

  if (
    shareTokenParam &&
    workspace.shareToken &&
    safeTimingEqual(shareTokenParam, workspace.shareToken) &&
    isValidWorkspaceRole(workspace.shareRole)
  ) {
    return workspace.shareRole;
  }

  return null;
}

function extractShareToken(req: Pick<Request, 'query' | 'headers'>): string | null {
  const fromQuery = typeof req.query?.shareToken === 'string' ? req.query.shareToken.trim() : '';
  if (fromQuery) return fromQuery;
  const fromHeader = typeof req.headers?.['x-workspace-share-token'] === 'string'
    ? String(req.headers['x-workspace-share-token']).trim()
    : '';
  return fromHeader || null;
}

function toClientWorkspace(
  workspace: SharedMapWorkspace,
  effectiveRole: WorkspaceRole,
) {
  const canEdit = hasMinimumRole(effectiveRole, 'edit');
  return {
    ...workspace,
    // Only edit-role collaborators can inspect or manage the share token and pending invites
    shareToken: canEdit ? workspace.shareToken : null,
    invites: canEdit ? workspace.invites : [],
    effectiveRole,
  };
}

export interface MapWorkspacesHandlers {
  listWorkspaces: RequestHandler;
  createWorkspace: RequestHandler;
  getWorkspace: RequestHandler;
  updateWorkspace: RequestHandler;
  inviteCollaborator: RequestHandler;
  revokeInvite: RequestHandler;
  updateMember: RequestHandler;
  addActivity: RequestHandler;
  listComments: RequestHandler;
  createComment: RequestHandler;
  addCommentReply: RequestHandler;
  updateCommentStatus: RequestHandler;
}

export function createMapWorkspacesHandlers(
  deps: MapWorkspacesRouteDependencies,
): MapWorkspacesHandlers {
  const loadWorkspace = async (db: FirestoreLike, workspaceId: string): Promise<SharedMapWorkspace | null> => {
    const doc = await db.collection('shared_map_workspaces').doc(workspaceId).get();
    if (!doc.exists) return null;
    const data = doc.data() || {};
    return {
      id: doc.id,
      name: String(data.name || 'Untitled Map Workspace'),
      tenantId: String(data.tenantId || ''),
      ownerUid: String(data.ownerUid || ''),
      ownerEmail: String(data.ownerEmail || ''),
      viewport: sanitizeViewport(data.viewport),
      shareToken: typeof data.shareToken === 'string' ? data.shareToken : null,
      shareRole: isValidWorkspaceRole(data.shareRole) ? data.shareRole : 'view',
      members: data.members && typeof data.members === 'object' ? (data.members as Record<string, WorkspaceMember>) : {},
      memberUids: Array.isArray(data.memberUids) ? (data.memberUids as string[]) : [],
      invites: Array.isArray(data.invites) ? (data.invites as WorkspaceInvite[]) : [],
      activity: Array.isArray(data.activity) ? (data.activity as WorkspaceActivityItem[]) : [],
      createdAt: String(data.createdAt || new Date().toISOString()),
      updatedAt: String(data.updatedAt || new Date().toISOString()),
    };
  };

  /** GET /api/workspaces/maps */
  const listWorkspaces: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;

    try {
      const byId = new Map<string, SharedMapWorkspace>();

      if (identity.isSuperAdmin) {
        const snap = await db.collection('shared_map_workspaces').limit(100).get();
        for (const doc of snap.docs || []) {
          const data = doc.data() || {};
          byId.set(doc.id, {
            id: doc.id,
            name: String(data.name || 'Untitled Map Workspace'),
            tenantId: String(data.tenantId || ''),
            ownerUid: String(data.ownerUid || ''),
            ownerEmail: String(data.ownerEmail || ''),
            viewport: sanitizeViewport(data.viewport),
            shareToken: typeof data.shareToken === 'string' ? data.shareToken : null,
            shareRole: isValidWorkspaceRole(data.shareRole) ? data.shareRole : 'view',
            members: data.members && typeof data.members === 'object' ? (data.members as Record<string, WorkspaceMember>) : {},
            memberUids: Array.isArray(data.memberUids) ? (data.memberUids as string[]) : [],
            invites: Array.isArray(data.invites) ? (data.invites as WorkspaceInvite[]) : [],
            activity: Array.isArray(data.activity) ? (data.activity as WorkspaceActivityItem[]) : [],
            createdAt: String(data.createdAt || ''),
            updatedAt: String(data.updatedAt || ''),
          });
        }
      } else {
        // Query workspaces where caller is owner or an explicit member (strict workspace isolation)
        const [ownedSnap, memberSnap] = await Promise.all([
          db.collection('shared_map_workspaces').where('ownerUid', '==', uid).limit(50).get(),
          db.collection('shared_map_workspaces').where('memberUids', 'array-contains', uid).limit(50).get(),
        ]);

        for (const snap of [ownedSnap, memberSnap]) {
          for (const doc of snap?.docs || []) {
            const data = doc.data() || {};
            byId.set(doc.id, {
              id: doc.id,
              name: String(data.name || 'Untitled Map Workspace'),
              tenantId: String(data.tenantId || ''),
              ownerUid: String(data.ownerUid || ''),
              ownerEmail: String(data.ownerEmail || ''),
              viewport: sanitizeViewport(data.viewport),
              shareToken: typeof data.shareToken === 'string' ? data.shareToken : null,
              shareRole: isValidWorkspaceRole(data.shareRole) ? data.shareRole : 'view',
              members: data.members && typeof data.members === 'object' ? (data.members as Record<string, WorkspaceMember>) : {},
              memberUids: Array.isArray(data.memberUids) ? (data.memberUids as string[]) : [],
              invites: Array.isArray(data.invites) ? (data.invites as WorkspaceInvite[]) : [],
              activity: Array.isArray(data.activity) ? (data.activity as WorkspaceActivityItem[]) : [],
              createdAt: String(data.createdAt || ''),
              updatedAt: String(data.updatedAt || ''),
            });
          }
        }
      }

      const workspaces = Array.from(byId.values())
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map((ws) => {
          const role = resolveWorkspaceRole(ws, identity, uid, null) || 'view';
          return toClientWorkspace(ws, role);
        });

      res.json({ success: true, workspaces });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to list shared map workspaces.' });
    }
  };

  /** POST /api/workspaces/maps */
  const createWorkspace: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const email = normalizeEmail(decodedToken.email || identity.email || '');
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const rawName = typeof body.name === 'string' ? body.name.trim() : '';

    if (!rawName || rawName.length > 120) {
      res.status(400).json({ success: false, error: 'Workspace name must be between 1 and 120 characters.', code: 'INVALID_NAME' });
      return;
    }

    const shareRole: WorkspaceRole = isValidWorkspaceRole(body.shareRole) ? body.shareRole : 'view';
    const tenantId = typeof identity.tenantId === 'string' && identity.tenantId.trim()
      ? identity.tenantId.trim()
      : uid;
    const now = new Date().toISOString();
    const id = `mapws_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;

    const workspace: SharedMapWorkspace = {
      id,
      name: rawName,
      tenantId,
      ownerUid: uid,
      ownerEmail: email,
      viewport: sanitizeViewport(body.viewport),
      shareToken: generateShareToken(),
      shareRole,
      members: {
        [uid]: {
          uid,
          email,
          role: 'edit',
          addedAt: now,
        },
      },
      memberUids: [uid],
      invites: [],
      activity: [],
      createdAt: now,
      updatedAt: now,
    };

    try {
      await db.collection('shared_map_workspaces').doc(id).set(workspace);
      res.status(201).json({ success: true, workspace: toClientWorkspace(workspace, 'edit') });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to create shared map workspace.' });
    }
  };

  /** GET /api/workspaces/maps/:workspaceId */
  const getWorkspace: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    if (!workspaceId) {
      res.status(400).json({ success: false, error: 'Workspace ID is required.', code: 'INVALID_ID' });
      return;
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const shareTokenParam = extractShareToken(req);

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const role = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!role) {
        res.status(403).json({ success: false, error: 'You do not have permission to access this workspace.', code: 'FORBIDDEN' });
        return;
      }

      res.json({ success: true, workspace: toClientWorkspace(workspace, role) });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to load shared map workspace.' });
    }
  };

  /** PATCH /api/workspaces/maps/:workspaceId */
  const updateWorkspace: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const email = normalizeEmail(decodedToken.email || identity.email || '');
    const shareTokenParam = extractShareToken(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const role = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(role, 'edit')) {
        res.status(403).json({ success: false, error: 'Edit permission is required to modify workspace settings.', code: 'FORBIDDEN' });
        return;
      }

      const now = new Date().toISOString();
      const updated: SharedMapWorkspace = {
        ...workspace,
        updatedAt: now,
      };

      if (typeof body.name === 'string') {
        const trimmed = body.name.trim();
        if (!trimmed || trimmed.length > 120) {
          res.status(400).json({ success: false, error: 'Workspace name must be between 1 and 120 characters.', code: 'INVALID_NAME' });
          return;
        }
        updated.name = trimmed;
      }

      if (body.viewport && typeof body.viewport === 'object') {
        updated.viewport = sanitizeViewport(body.viewport);
      }

      if (body.shareRole !== undefined) {
        if (!isValidWorkspaceRole(body.shareRole)) {
          res.status(400).json({ success: false, error: 'Invalid share role. Use view, comment, or edit.', code: 'INVALID_ROLE' });
          return;
        }
        updated.shareRole = body.shareRole;
      }

      let shareEventMessage: string | null = null;
      if (body.revokeShareLink === true) {
        updated.shareToken = null;
        shareEventMessage = 'Revoked shareable workspace link.';
      } else if (body.regenerateShareToken === true) {
        updated.shareToken = generateShareToken();
        shareEventMessage = `Generated a new ${updated.shareRole} share link.`;
      }

      if (shareEventMessage) {
        updated.activity = [
          {
            id: `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            type: 'share_updated' as const,
            message: shareEventMessage,
            url: null,
            actorUid: uid,
            actorEmail: email,
            createdAt: now,
          },
          ...updated.activity,
        ].slice(0, 50);
      }

      await db.collection('shared_map_workspaces').doc(workspaceId).set(updated);
      res.json({ success: true, workspace: toClientWorkspace(updated, role!) });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to update shared map workspace.' });
    }
  };

  /** POST /api/workspaces/maps/:workspaceId/invites */
  const inviteCollaborator: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const actorEmail = normalizeEmail(decodedToken.email || identity.email || '');
    const shareTokenParam = extractShareToken(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    const targetEmail = normalizeEmail(body.email);
    const targetRole = body.role;
    const targetUid = typeof body.uid === 'string' && body.uid.trim() ? body.uid.trim() : null;

    if (!isValidEmail(targetEmail)) {
      res.status(400).json({ success: false, error: 'A valid collaborator email address is required.', code: 'INVALID_EMAIL' });
      return;
    }
    if (!isValidWorkspaceRole(targetRole)) {
      res.status(400).json({ success: false, error: 'Role must be view, comment, or edit.', code: 'INVALID_ROLE' });
      return;
    }

    if (targetUid && !isSafeMemberUid(targetUid)) {
      res.status(400).json({ success: false, error: 'A valid collaborator user identifier is required.', code: 'INVALID_UID' });
      return;
    }

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'edit')) {
        res.status(403).json({ success: false, error: 'Edit permission is required to invite collaborators.', code: 'FORBIDDEN' });
        return;
      }

      const now = new Date().toISOString();
      const updatedMemberMap = new Map<string, WorkspaceMember>(
        Object.entries(workspace.members || {}).filter(([key]) => isSafeMemberUid(key)),
      );
      const updatedMemberUids = new Set<string>(workspace.memberUids);

      // If a targetUid was provided (or resolved within the same tenant), add directly to members roster
      let resolvedUid = targetUid;
      if (!resolvedUid && typeof db.collection === 'function') {
        try {
          const userSnap = await db
            .collection('users')
            .where('email', '==', targetEmail)
            .limit(1)
            .get();
          const matchedDoc = userSnap?.docs?.[0];
          if (matchedDoc) {
            const matchedData = matchedDoc.data() || {};
            const matchedTenant = String(matchedData.tenantId || '');
            if (!workspace.tenantId || !matchedTenant || matchedTenant === workspace.tenantId || identity.isSuperAdmin) {
              resolvedUid = matchedDoc.id;
            }
          }
        } catch {
          // Optional lookup; continue with pending invite if users query is unavailable
        }
      }

      const inviteId = `inv_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
      const invite: WorkspaceInvite = {
        id: inviteId,
        email: targetEmail,
        role: targetRole,
        invitedByUid: uid,
        invitedByEmail: actorEmail,
        status: resolvedUid ? 'accepted' : 'pending',
        createdAt: now,
      };

      if (resolvedUid && isSafeMemberUid(resolvedUid)) {
        updatedMemberMap.set(resolvedUid, {
          uid: resolvedUid,
          email: targetEmail,
          role: targetRole,
          addedAt: now,
        });
        updatedMemberUids.add(resolvedUid);
      }

      // Replace any previous pending invite for the same email
      const filteredInvites = workspace.invites.filter(
        (existing) => !(existing.email === targetEmail && existing.status === 'pending'),
      );
      const nextInvites = resolvedUid ? filteredInvites : [invite, ...filteredInvites];

      const updated: SharedMapWorkspace = {
        ...workspace,
        members: Object.fromEntries(updatedMemberMap),
        memberUids: Array.from(updatedMemberUids),
        invites: nextInvites,
        activity: [
          {
            id: `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            type: 'invite_sent' as const,
            message: `Invited ${targetEmail} with ${targetRole} access.`,
            url: null,
            actorUid: uid,
            actorEmail,
            createdAt: now,
          },
          ...workspace.activity,
        ].slice(0, 50),
        updatedAt: now,
      };

      await db.collection('shared_map_workspaces').doc(workspaceId).set(updated);
      res.status(201).json({
        success: true,
        invite,
        workspace: toClientWorkspace(updated, callerRole!),
      });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to invite collaborator.' });
    }
  };

  /** DELETE /api/workspaces/maps/:workspaceId/invites/:inviteId */
  const revokeInvite: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const inviteId = String(req.params.inviteId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const shareTokenParam = extractShareToken(req);

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'edit')) {
        res.status(403).json({ success: false, error: 'Edit permission is required to revoke invites.', code: 'FORBIDDEN' });
        return;
      }

      const nextInvites = workspace.invites.filter((inv) => inv.id !== inviteId);
      const updated: SharedMapWorkspace = {
        ...workspace,
        invites: nextInvites,
        updatedAt: new Date().toISOString(),
      };

      await db.collection('shared_map_workspaces').doc(workspaceId).set(updated);
      res.json({ success: true, workspace: toClientWorkspace(updated, callerRole!) });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to revoke collaborator invite.' });
    }
  };

  /** PATCH /api/workspaces/maps/:workspaceId/members/:memberUid */
  const updateMember: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const memberUid = String(req.params.memberUid || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const actorEmail = normalizeEmail(decodedToken.email || identity.email || '');
    const shareTokenParam = extractShareToken(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'edit')) {
        res.status(403).json({ success: false, error: 'Edit permission is required to manage members.', code: 'FORBIDDEN' });
        return;
      }

      if (!isSafeMemberUid(memberUid)) {
        res.status(400).json({ success: false, error: 'A valid collaborator user identifier is required.', code: 'INVALID_UID' });
        return;
      }

      if (memberUid === workspace.ownerUid) {
        res.status(400).json({ success: false, error: 'The workspace owner role cannot be modified or removed.', code: 'OWNER_IMMUTABLE' });
        return;
      }

      const now = new Date().toISOString();
      const updatedMemberMap = new Map<string, WorkspaceMember>(
        Object.entries(workspace.members || {}).filter(([key]) => isSafeMemberUid(key)),
      );
      const updatedMemberUids = new Set<string>(workspace.memberUids);

      let message = '';
      if (body.remove === true) {
        const existing = updatedMemberMap.get(memberUid);
        updatedMemberMap.delete(memberUid);
        updatedMemberUids.delete(memberUid);
        message = `Removed ${existing?.email || memberUid} from workspace.`;
      } else {
        if (!isValidWorkspaceRole(body.role)) {
          res.status(400).json({ success: false, error: 'Role must be view, comment, or edit.', code: 'INVALID_ROLE' });
          return;
        }
        const existing = updatedMemberMap.get(memberUid);
        if (!existing) {
          res.status(404).json({ success: false, error: 'Collaborator not found in workspace.', code: 'MEMBER_NOT_FOUND' });
          return;
        }
        updatedMemberMap.set(memberUid, {
          ...existing,
          role: body.role,
        });
        updatedMemberUids.add(memberUid);
        message = `Updated ${existing.email || memberUid} to ${body.role} access.`;
      }

      const updated: SharedMapWorkspace = {
        ...workspace,
        members: Object.fromEntries(updatedMemberMap),
        memberUids: Array.from(updatedMemberUids),
        activity: [
          {
            id: `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
            type: 'member_updated' as const,
            message,
            url: null,
            actorUid: uid,
            actorEmail,
            createdAt: now,
          },
          ...workspace.activity,
        ].slice(0, 50),
        updatedAt: now,
      };

      await db.collection('shared_map_workspaces').doc(workspaceId).set(updated);
      res.json({ success: true, workspace: toClientWorkspace(updated, callerRole!) });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to update workspace member.' });
    }
  };

  /** POST /api/workspaces/maps/:workspaceId/activity */
  const addActivity: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const actorEmail = normalizeEmail(decodedToken.email || identity.email || '');
    const shareTokenParam = extractShareToken(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!message || message.length > 500) {
      res.status(400).json({ success: false, error: 'Activity message must be between 1 and 500 characters.', code: 'INVALID_MESSAGE' });
      return;
    }

    const rawUrl = typeof body.url === 'string' && body.url.trim().startsWith('https://')
      ? body.url.trim()
      : null;

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'comment')) {
        res.status(403).json({ success: false, error: 'Comment or Edit permission is required to post workspace activity.', code: 'FORBIDDEN' });
        return;
      }

      const now = new Date().toISOString();
      const item: WorkspaceActivityItem = {
        id: `act_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        type: 'meet_created',
        message,
        url: rawUrl,
        actorUid: uid,
        actorEmail,
        createdAt: now,
      };

      const updated: SharedMapWorkspace = {
        ...workspace,
        activity: [item, ...workspace.activity].slice(0, 50),
        updatedAt: now,
      };

      await db.collection('shared_map_workspaces').doc(workspaceId).set(updated);
      res.status(201).json({ success: true, activity: item, workspace: toClientWorkspace(updated, callerRole!) });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to log workspace activity.' });
    }
  };

  /** GET /api/workspaces/maps/:workspaceId/comments */
  const listComments: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const shareTokenParam = extractShareToken(req);

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'view')) {
        res.status(403).json({ success: false, error: 'You do not have permission to view comments in this workspace.', code: 'FORBIDDEN' });
        return;
      }

      const snap = await db
        .collection('spatial_comments')
        .where('workspaceId', '==', workspaceId)
        .limit(200)
        .get();

      const comments: SpatialComment[] = (snap?.docs || [])
        .map((doc: FirestoreDocSnapshotLike): SpatialComment => {
          const data = doc.data() || {};
          return {
            id: doc.id,
            workspaceId: String(data.workspaceId || workspaceId),
            tenantId: String(data.tenantId || workspace.tenantId),
            ownerUid: String(data.ownerUid || ''),
            authorEmail: String(data.authorEmail || ''),
            body: String(data.body || ''),
            lat: Number(data.lat),
            lng: Number(data.lng),
            viewport: sanitizeViewport(data.viewport),
            status: data.status === 'resolved' ? 'resolved' : 'open',
            resolvedByUid: typeof data.resolvedByUid === 'string' ? data.resolvedByUid : null,
            resolvedAt: typeof data.resolvedAt === 'string' ? data.resolvedAt : null,
            replies: Array.isArray(data.replies) ? (data.replies as SpatialCommentReply[]) : [],
            createdAt: String(data.createdAt || ''),
            updatedAt: String(data.updatedAt || ''),
          };
        })
        .sort((a: SpatialComment, b: SpatialComment) => b.createdAt.localeCompare(a.createdAt));

      res.json({ success: true, comments, effectiveRole: callerRole });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to load spatial comments.' });
    }
  };

  /** POST /api/workspaces/maps/:workspaceId/comments */
  const createComment: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const authorEmail = normalizeEmail(decodedToken.email || identity.email || '');
    const shareTokenParam = extractShareToken(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;

    const text = typeof body.body === 'string' ? body.body.trim() : '';
    const lat = typeof body.lat === 'number' ? body.lat : Number(body.lat);
    const lng = typeof body.lng === 'number' ? body.lng : Number(body.lng);

    if (!text || text.length > 2000) {
      res.status(400).json({ success: false, error: 'Comment text must be between 1 and 2000 characters.', code: 'INVALID_COMMENT' });
      return;
    }

    if (!isValidWgs84Coord(lat, lng)) {
      res.status(400).json({ success: false, error: 'Valid WGS84 latitude and longitude coordinates are required.', code: 'INVALID_COORDINATES' });
      return;
    }

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'comment')) {
        res.status(403).json({ success: false, error: 'Comment or Edit permission is required to post pinned comments.', code: 'FORBIDDEN' });
        return;
      }

      const now = new Date().toISOString();
      const id = `sc_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
      const viewport = sanitizeViewport(
        body.viewport && typeof body.viewport === 'object'
          ? { ...(body.viewport as Record<string, unknown>), lat, lng }
          : { ...workspace.viewport, lat, lng },
      );

      const comment: SpatialComment = {
        id,
        workspaceId,
        tenantId: workspace.tenantId,
        ownerUid: uid,
        authorEmail,
        body: text,
        lat,
        lng,
        viewport,
        status: 'open',
        resolvedByUid: null,
        resolvedAt: null,
        replies: [],
        createdAt: now,
        updatedAt: now,
      };

      await db.collection('spatial_comments').doc(id).set(comment);
      res.status(201).json({ success: true, comment });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to save spatial comment.' });
    }
  };

  /** POST /api/workspaces/maps/:workspaceId/comments/:commentId/replies */
  const addCommentReply: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const commentId = String(req.params.commentId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const authorEmail = normalizeEmail(decodedToken.email || identity.email || '');
    const shareTokenParam = extractShareToken(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const text = typeof body.body === 'string' ? body.body.trim() : '';

    if (!text || text.length > 2000) {
      res.status(400).json({ success: false, error: 'Reply text must be between 1 and 2000 characters.', code: 'INVALID_REPLY' });
      return;
    }

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'comment')) {
        res.status(403).json({ success: false, error: 'Comment or Edit permission is required to reply to threads.', code: 'FORBIDDEN' });
        return;
      }

      const commentDoc = await db.collection('spatial_comments').doc(commentId).get();
      if (!commentDoc.exists) {
        res.status(404).json({ success: false, error: 'Comment thread not found.', code: 'NOT_FOUND' });
        return;
      }

      const existing = commentDoc.data() || {};
      if (String(existing.workspaceId || '') !== workspaceId) {
        res.status(404).json({ success: false, error: 'Comment thread not found in this workspace.', code: 'NOT_FOUND' });
        return;
      }

      const now = new Date().toISOString();
      const reply: SpatialCommentReply = {
        id: `rep_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        authorUid: uid,
        authorEmail,
        body: text,
        createdAt: now,
      };

      const nextReplies = [...(Array.isArray(existing.replies) ? (existing.replies as SpatialCommentReply[]) : []), reply];
      const updatedComment: SpatialComment = {
        id: commentId,
        workspaceId,
        tenantId: String(existing.tenantId || workspace.tenantId),
        ownerUid: String(existing.ownerUid || ''),
        authorEmail: String(existing.authorEmail || ''),
        body: String(existing.body || ''),
        lat: Number(existing.lat),
        lng: Number(existing.lng),
        viewport: sanitizeViewport(existing.viewport),
        status: existing.status === 'resolved' ? 'resolved' : 'open',
        resolvedByUid: typeof existing.resolvedByUid === 'string' ? existing.resolvedByUid : null,
        resolvedAt: typeof existing.resolvedAt === 'string' ? existing.resolvedAt : null,
        replies: nextReplies,
        createdAt: String(existing.createdAt || now),
        updatedAt: now,
      };

      await db.collection('spatial_comments').doc(commentId).set(updatedComment);
      res.status(201).json({ success: true, reply, comment: updatedComment });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to add reply to comment thread.' });
    }
  };

  /** PATCH /api/workspaces/maps/:workspaceId/comments/:commentId */
  const updateCommentStatus: RequestHandler = async (req, res) => {
    const db = deps.getDb();
    if (!db) {
      res.status(503).json({ success: false, error: 'Database unavailable', code: 'DB_UNAVAILABLE' });
      return;
    }

    const workspaceId = String(req.params.workspaceId || '').trim();
    const commentId = String(req.params.commentId || '').trim();
    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const uid = decodedToken.uid;
    const shareTokenParam = extractShareToken(req);
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const status = body.status;

    if (status !== 'open' && status !== 'resolved') {
      res.status(400).json({ success: false, error: 'Status must be open or resolved.', code: 'INVALID_STATUS' });
      return;
    }

    try {
      const workspace = await loadWorkspace(db, workspaceId);
      if (!workspace) {
        res.status(404).json({ success: false, error: 'Shared map workspace not found.', code: 'NOT_FOUND' });
        return;
      }

      const callerRole = resolveWorkspaceRole(workspace, identity, uid, shareTokenParam);
      if (!hasMinimumRole(callerRole, 'comment')) {
        res.status(403).json({ success: false, error: 'Comment or Edit permission is required to resolve or reopen threads.', code: 'FORBIDDEN' });
        return;
      }

      const commentDoc = await db.collection('spatial_comments').doc(commentId).get();
      if (!commentDoc.exists) {
        res.status(404).json({ success: false, error: 'Comment thread not found.', code: 'NOT_FOUND' });
        return;
      }

      const existing = commentDoc.data() || {};
      if (String(existing.workspaceId || '') !== workspaceId) {
        res.status(404).json({ success: false, error: 'Comment thread not found in this workspace.', code: 'NOT_FOUND' });
        return;
      }

      const now = new Date().toISOString();
      const updatedComment: SpatialComment = {
        id: commentId,
        workspaceId,
        tenantId: String(existing.tenantId || workspace.tenantId),
        ownerUid: String(existing.ownerUid || ''),
        authorEmail: String(existing.authorEmail || ''),
        body: String(existing.body || ''),
        lat: Number(existing.lat),
        lng: Number(existing.lng),
        viewport: sanitizeViewport(existing.viewport),
        status,
        resolvedByUid: status === 'resolved' ? uid : null,
        resolvedAt: status === 'resolved' ? now : null,
        replies: Array.isArray(existing.replies) ? (existing.replies as SpatialCommentReply[]) : [],
        createdAt: String(existing.createdAt || now),
        updatedAt: now,
      };

      await db.collection('spatial_comments').doc(commentId).set(updatedComment);
      res.json({ success: true, comment: updatedComment });
    } catch (err) {
      sendSafeError(res, err, { message: 'Failed to update comment thread status.' });
    }
  };

  return {
    listWorkspaces,
    createWorkspace,
    getWorkspace,
    updateWorkspace,
    inviteCollaborator,
    revokeInvite,
    updateMember,
    addActivity,
    listComments,
    createComment,
    addCommentReply,
    updateCommentStatus,
  };
}
