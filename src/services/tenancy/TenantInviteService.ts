/**
 * ============================================================
 * FILE: src/services/tenancy/TenantInviteService.ts
 * PURPOSE:
 *   Multi-seat organization invitation service for CapeWise (FEAT-ADM-002 / PBI-019 / SEC-002).
 *   Provides transactional invite creation, enumeration, revocation, and atomic redemption
 *   with cross-tenant rebind protection and role ceiling enforcement.
 *
 * RESPONSIBILITIES:
 *   - Mint CSPRNG invitation codes locked to tenant and role.
 *   - Enforce role escalation restrictions (tenant_admin cannot grant super_admin).
 *   - Prevent cross-tenant rebinding (CROSS_TENANT_REBIND_FORBIDDEN).
 *   - Enforce transactional atomic check-and-increment on seat quotas.
 *   - Ensure idempotent replay for already-claimed callers.
 *
 * ARCHITECTURE ROLE:
 *   Tenancy domain service connecting Express admin routes, Cloud Functions, and Firestore.
 *
 * KEY ELEMENTS:
 *   - CanonicalRole, TenantInviteRecord, TenantInviteError
 *   - TenantInviteStore, InMemoryTenantInviteStore, FirestoreTenantInviteStore
 *   - TenantInviteService
 *
 * DEPENDENCIES:
 *   - node:crypto (randomBytes)
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added optional customRoleId/customRoleName on invite records and
 *     tenant-scoped custom role validation via TenantCustomRoleResolver while
 *     preserving canonical security tiers and server-side role ceilings.
 *   - 2026-12-25: Require emailVerified === true for email-locked invite redemption and redact raw targetEmail from INVITE_EMAIL_MISMATCH errors.
 *   - 2026-11-12: FirestoreTenantInviteStore.listInvites now chains .orderBy('createdAt','desc').limit(50) to bound reads; InMemoryTenantInviteStore unaffected (no query ordering).
 * ============================================================
 */

import { randomBytes } from 'node:crypto';
import { isPersonalTenantIdForUser } from './inviteClaimHelpers';

export type CanonicalRole = 'standard_user' | 'tenant_admin' | 'super_admin';

export interface TenantInviteRecord {
  code: string;
  tenantId: string;
  tenantName: string;
  role: CanonicalRole;
  customRoleId?: string | null;
  customRoleName?: string | null;
  email?: string | null;
  targetEmail?: string | null;
  active: boolean;
  usedCount: number;
  maxUses: number;
  claimedBy: string[];
  createdByUid: string;
  createdAt: string;
  expiresAt: string;
  lastUsedAt?: string | null;
  revokedAt?: string | null;
  revokedByUid?: string | null;
}

export interface ResolvedTenantCustomRole {
  id: string;
  name: string;
  permissions: string[];
  tenantId: string;
  isSystem?: boolean;
}

export type TenantCustomRoleResolver = (
  tenantId: string,
  roleId: string
) => Promise<ResolvedTenantCustomRole | null>;

export interface FirestoreCustomRoleDb {
  collection: (name: string) => {
    doc: (id: string) => {
      collection: (sub: string) => {
        doc: (subId: string) => {
          get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
        };
      };
    };
  };
}

export function createFirestoreCustomRoleResolver(
  db: FirestoreCustomRoleDb | null | undefined
): TenantCustomRoleResolver {
  return async (tenantId: string, roleId: string): Promise<ResolvedTenantCustomRole | null> => {
    if (!db || !tenantId || !roleId) return null;
    const cleanRoleId = roleId.trim();
    if (!cleanRoleId || cleanRoleId.includes('/')) return null;
    const snap = await db.collection('tenants').doc(tenantId).collection('roles').doc(cleanRoleId).get();
    if (!snap.exists) return null;
    const data = snap.data() || {};
    if (data.isSystem === true) return null;
    const permissions = Array.isArray(data.permissions)
      ? data.permissions.filter((p: unknown): p is string => typeof p === 'string')
      : [];
    const name =
      typeof data.name === 'string' && data.name.trim()
        ? data.name.trim()
        : cleanRoleId;
    return {
      id: cleanRoleId,
      name,
      permissions,
      tenantId,
      isSystem: false,
    };
  };
}

export class TenantInviteError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, code = 'INVALID_INVITE', statusCode = 400) {
    super(message);
    this.name = 'TenantInviteError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export interface TenantInviteStore {
  getInvite(code: string): Promise<TenantInviteRecord | null>;
  createInvite(invite: TenantInviteRecord): Promise<void>;
  listInvites(tenantId?: string): Promise<TenantInviteRecord[]>;
  revokeInvite(code: string, revokedByUid: string): Promise<TenantInviteRecord>;
  redeemInviteTransaction(
    code: string,
    user: {
      uid: string;
      email?: string;
      emailVerified?: boolean;
      existingTenantId?: string;
      allowPersonalWorkspaceUpgrade?: boolean;
    }
  ): Promise<{ invite: TenantInviteRecord; alreadyClaimed: boolean }>;
}

export class InMemoryTenantInviteStore implements TenantInviteStore {
  private readonly invites = new Map<string, TenantInviteRecord>();
  private readonly locks = new Map<string, Promise<void>>();

  private async acquireLock(key: string): Promise<() => void> {
    while (this.locks.has(key)) {
      await this.locks.get(key);
    }
    let release!: () => void;
    const p = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.locks.set(key, p);
    return () => {
      this.locks.delete(key);
      release();
    };
  }

  async getInvite(code: string): Promise<TenantInviteRecord | null> {
    return this.invites.get(code.trim().toUpperCase()) ?? null;
  }

  async createInvite(invite: TenantInviteRecord): Promise<void> {
    this.invites.set(invite.code.trim().toUpperCase(), { ...invite, claimedBy: [...invite.claimedBy] });
  }

  async listInvites(tenantId?: string): Promise<TenantInviteRecord[]> {
    const all = Array.from(this.invites.values());
    if (tenantId) {
      return all.filter((inv) => inv.tenantId === tenantId);
    }
    return all;
  }

  async revokeInvite(code: string, revokedByUid: string): Promise<TenantInviteRecord> {
    const clean = code.trim().toUpperCase();
    const inv = this.invites.get(clean);
    if (!inv) {
      throw new TenantInviteError('Invite not found', 'INVITE_NOT_FOUND', 404);
    }
    inv.active = false;
    inv.revokedAt = new Date().toISOString();
    inv.revokedByUid = revokedByUid;
    return inv;
  }

  async redeemInviteTransaction(
    code: string,
    user: {
      uid: string;
      email?: string;
      emailVerified?: boolean;
      existingTenantId?: string;
      allowPersonalWorkspaceUpgrade?: boolean;
    }
  ): Promise<{ invite: TenantInviteRecord; alreadyClaimed: boolean }> {
    const clean = code.trim().toUpperCase();
    const release = await this.acquireLock(clean);
    try {
      const inv = this.invites.get(clean);
      if (!inv) {
        throw new TenantInviteError(`Invite code "${clean}" not found`, 'INVITE_NOT_FOUND', 404);
      }

      if (inv.revokedAt) {
        throw new TenantInviteError('This invitation code has been revoked', 'INVITE_EXPIRED_OR_REVOKED', 410);
      }

      if (inv.expiresAt && new Date(inv.expiresAt).getTime() <= Date.now()) {
        throw new TenantInviteError('This invitation code has expired', 'INVITE_EXPIRED_OR_REVOKED', 410);
      }

      const targetEmail = (inv.targetEmail || inv.email || '').trim();
      if (targetEmail) {
        if (user.emailVerified !== true) {
          throw new TenantInviteError(
            'Please verify your email address before redeeming this invitation.',
            'INVITE_EMAIL_UNVERIFIED',
            403
          );
        }
        if (!user.email || targetEmail.toLowerCase() !== user.email.toLowerCase()) {
          throw new TenantInviteError(
            'This invite is restricted to a different email address.',
            'INVITE_EMAIL_MISMATCH',
            403
          );
        }
      }

      const canUpgradePersonalWorkspace =
        user.allowPersonalWorkspaceUpgrade === true &&
        isPersonalTenantIdForUser(user.existingTenantId, user.uid);

      if (user.existingTenantId && user.existingTenantId !== inv.tenantId && !canUpgradePersonalWorkspace) {
        throw new TenantInviteError(
          `User belongs to tenant "${user.existingTenantId}". Multi-tenant rebinding is prohibited.`,
          'CROSS_TENANT_REBIND_FORBIDDEN',
          409
        );
      }

      // Idempotency: same user already claimed
      if (inv.claimedBy.includes(user.uid)) {
        return { invite: { ...inv }, alreadyClaimed: true };
      }

      if (inv.usedCount >= inv.maxUses || !inv.active) {
        throw new TenantInviteError(
          'This invite code has reached its maximum utilization threshold',
          'INVITE_EXHAUSTED',
          409
        );
      }

      inv.usedCount += 1;
      inv.claimedBy.push(user.uid);
      inv.lastUsedAt = new Date().toISOString();
      if (inv.usedCount >= inv.maxUses) {
        inv.active = false;
      }

      return { invite: { ...inv }, alreadyClaimed: false };
    } finally {
      release();
    }
  }
}

export class FirestoreTenantInviteStore implements TenantInviteStore {
  constructor(private readonly db: any) {}

  async getInvite(code: string): Promise<TenantInviteRecord | null> {
    if (!this.db) return null;
    const clean = code.trim().toUpperCase();
    const snap = await this.db.collection('tenant_invites').doc(clean).get();
    if (!snap.exists) return null;
    return snap.data() as TenantInviteRecord;
  }

  async createInvite(invite: TenantInviteRecord): Promise<void> {
    if (!this.db) return;
    const clean = invite.code.trim().toUpperCase();
    const docRef = this.db.collection('tenant_invites').doc(clean);
    if (typeof docRef.create === 'function') {
      await docRef.create(invite);
    } else {
      const existing = await docRef.get();
      if (existing.exists) {
        throw new TenantInviteError('Invite code collision detected; retry creation', 'INVITE_CODE_COLLISION', 409);
      }
      await docRef.set(invite);
    }
  }

  async listInvites(tenantId?: string): Promise<TenantInviteRecord[]> {
    if (!this.db) return [];
    let q = this.db.collection('tenant_invites');
    if (tenantId) {
      q = q.where('tenantId', '==', tenantId);
    }
    q = q.orderBy('createdAt', 'desc').limit(50);
    const snap = await q.get();
    return snap.docs.map((d: any) => ({ code: d.id, ...d.data() } as TenantInviteRecord));
  }

  async revokeInvite(code: string, revokedByUid: string): Promise<TenantInviteRecord> {
    if (!this.db) throw new TenantInviteError('Firestore down', 'STORE_UNAVAILABLE', 500);
    const clean = code.trim().toUpperCase();
    const docRef = this.db.collection('tenant_invites').doc(clean);
    const snap = await docRef.get();
    if (!snap.exists) {
      throw new TenantInviteError('Invite not found', 'INVITE_NOT_FOUND', 404);
    }
    const data = snap.data();
    const now = new Date().toISOString();
    await docRef.update({
      active: false,
      revokedAt: now,
      revokedByUid,
    });
    return { ...data, active: false, revokedAt: now, revokedByUid };
  }

  async redeemInviteTransaction(
    code: string,
    user: {
      uid: string;
      email?: string;
      emailVerified?: boolean;
      existingTenantId?: string;
      allowPersonalWorkspaceUpgrade?: boolean;
    }
  ): Promise<{ invite: TenantInviteRecord; alreadyClaimed: boolean }> {
    if (!this.db) throw new TenantInviteError('Firestore down', 'STORE_UNAVAILABLE', 500);
    const clean = code.trim().toUpperCase();
    const docRef = this.db.collection('tenant_invites').doc(clean);

    return this.db.runTransaction(async (tx: any) => {
      const snap = await tx.get(docRef);
      if (!snap.exists) {
        throw new TenantInviteError(`Invite code "${clean}" not found`, 'INVITE_NOT_FOUND', 404);
      }
      const data = snap.data() as TenantInviteRecord;

      if (data.revokedAt) {
        throw new TenantInviteError('This invitation code has been revoked', 'INVITE_EXPIRED_OR_REVOKED', 410);
      }

      if (data.expiresAt && new Date(data.expiresAt).getTime() <= Date.now()) {
        throw new TenantInviteError('This invitation code has expired', 'INVITE_EXPIRED_OR_REVOKED', 410);
      }

      const targetEmail = (data.targetEmail || data.email || '').trim();
      if (targetEmail) {
        if (user.emailVerified !== true) {
          throw new TenantInviteError(
            'Please verify your email address before redeeming this invitation.',
            'INVITE_EMAIL_UNVERIFIED',
            403
          );
        }
        if (!user.email || targetEmail.toLowerCase() !== user.email.toLowerCase()) {
          throw new TenantInviteError(
            'This invite is restricted to a different email address.',
            'INVITE_EMAIL_MISMATCH',
            403
          );
        }
      }

      const canUpgradePersonalWorkspace =
        user.allowPersonalWorkspaceUpgrade === true &&
        isPersonalTenantIdForUser(user.existingTenantId, user.uid);

      if (user.existingTenantId && user.existingTenantId !== data.tenantId && !canUpgradePersonalWorkspace) {
        throw new TenantInviteError(
          `User belongs to tenant "${user.existingTenantId}". Multi-tenant rebinding is prohibited.`,
          'CROSS_TENANT_REBIND_FORBIDDEN',
          409
        );
      }

      const claimedBy = Array.isArray(data.claimedBy) ? data.claimedBy : [];
      if (claimedBy.includes(user.uid)) {
        return { invite: data, alreadyClaimed: true };
      }

      const effectiveUsedCount = typeof data.usedCount === 'number' ? data.usedCount : ((data as any).claimsCount ?? 0);
      const effectiveMaxUses = typeof data.maxUses === 'number' ? data.maxUses : ((data as any).maxClaims ?? 1);

      if (effectiveUsedCount >= effectiveMaxUses || !data.active) {
        throw new TenantInviteError(
          'This invite code has reached its maximum utilization threshold',
          'INVITE_EXHAUSTED',
          409
        );
      }

      const nextUsedCount = effectiveUsedCount + 1;
      const nextClaimedBy = [...claimedBy, user.uid];
      const now = new Date().toISOString();
      const nextActive = nextUsedCount < effectiveMaxUses;

      tx.update(docRef, {
        usedCount: nextUsedCount,
        claimedBy: nextClaimedBy,
        lastUsedAt: now,
        active: nextActive,
      });

      return {
        invite: {
          ...data,
          usedCount: nextUsedCount,
          claimedBy: nextClaimedBy,
          lastUsedAt: now,
          active: nextActive,
        },
        alreadyClaimed: false,
      };
    });
  }
}

const CANONICAL_ROLES: readonly CanonicalRole[] = ['standard_user', 'tenant_admin', 'super_admin'];

export class TenantInviteService {
  constructor(
    private readonly store: TenantInviteStore,
    private readonly customRoleResolver?: TenantCustomRoleResolver
  ) {}

  async createInvite(
    requester: { uid: string; role: string; tenantId?: string },
    params: {
      tenantId?: string;
      tenantName?: string;
      role?: CanonicalRole | string;
      maxUses?: number;
      expiresInHours?: number;
      targetEmail?: string;
    }
  ): Promise<TenantInviteRecord> {
    const isSuper = requester.role === 'super_admin';
    const isTenantAdmin = requester.role === 'tenant_admin';

    if (!isSuper && !isTenantAdmin) {
      throw new TenantInviteError('Only tenant administrators or platform admins can mint invitations', 'PERMISSION_DENIED', 403);
    }

    const callerTenantId = typeof requester.tenantId === 'string' ? requester.tenantId.trim() : '';
    if (!isSuper && !callerTenantId) {
      throw new TenantInviteError(
        'Tenant administrator must be bound to a valid tenantId to mint invitations',
        'TENANT_REQUIRED',
        403
      );
    }

    const effectiveTenantId = isSuper ? (params.tenantId || callerTenantId || 'default') : callerTenantId;
    if (!isSuper && params.tenantId && params.tenantId !== callerTenantId) {
      throw new TenantInviteError(
        `Cannot mint invitations for other tenants (requested: ${params.tenantId})`,
        'TENANT_MISMATCH',
        403
      );
    }

    const rawRole =
      typeof params.role === 'string' && params.role.trim() !== ''
        ? params.role.trim()
        : 'standard_user';

    let assignedRole: CanonicalRole;
    let customRoleId: string | null = null;
    let customRoleName: string | null = null;

    if (CANONICAL_ROLES.includes(rawRole as CanonicalRole)) {
      assignedRole = rawRole as CanonicalRole;
      if (!isSuper && assignedRole === 'super_admin') {
        throw new TenantInviteError(
          'Tenant administrators cannot mint super_admin invitations',
          'ROLE_ESCALATION_FORBIDDEN',
          403
        );
      }
    } else {
      const resolvedCustomRole = this.customRoleResolver
        ? await this.customRoleResolver(effectiveTenantId, rawRole)
        : null;

      if (
        !resolvedCustomRole ||
        resolvedCustomRole.tenantId !== effectiveTenantId ||
        resolvedCustomRole.isSystem === true ||
        CANONICAL_ROLES.includes(resolvedCustomRole.id as CanonicalRole)
      ) {
        throw new TenantInviteError(
          `Invalid role "${String(rawRole)}". Allowed: ${CANONICAL_ROLES.join(', ')} or an active workspace custom role`,
          'INVALID_ROLE',
          400
        );
      }

      if (!isSuper && resolvedCustomRole.permissions.includes('*:*:*')) {
        throw new TenantInviteError(
          'Tenant administrators cannot mint invitations with platform super admin permissions',
          'ROLE_ESCALATION_FORBIDDEN',
          403
        );
      }

      assignedRole = 'standard_user';
      customRoleId = resolvedCustomRole.id;
      customRoleName = resolvedCustomRole.name;
    }

    const maxUses = params.maxUses ?? 1;
    if (typeof maxUses !== 'number' || !Number.isInteger(maxUses) || maxUses < 1 || maxUses > 100) {
      throw new TenantInviteError('maxUses must be an integer between 1 and 100', 'INVALID_INVITE_PARAMS', 400);
    }

    const expiresInHours = params.expiresInHours ?? 72;
    if (typeof expiresInHours !== 'number' || expiresInHours < 1 || expiresInHours > 720) {
      throw new TenantInviteError('expiresInHours must be between 1 and 720 (30 days)', 'INVALID_INVITE_PARAMS', 400);
    }

    const rawHex = randomBytes(6).toString('hex').toUpperCase();
    const code = `INV-${rawHex}`;
    const now = new Date();
    const expiresAt = new Date(now.getTime() + expiresInHours * 3600 * 1000).toISOString();

    const record: TenantInviteRecord = {
      code,
      tenantId: effectiveTenantId,
      tenantName: params.tenantName || effectiveTenantId,
      role: assignedRole,
      ...(customRoleId ? { customRoleId, customRoleName } : {}),
      email: params.targetEmail ? params.targetEmail.trim() : null,
      targetEmail: params.targetEmail ? params.targetEmail.trim() : null,
      active: true,
      usedCount: 0,
      maxUses,
      claimedBy: [],
      createdByUid: requester.uid,
      createdAt: now.toISOString(),
      expiresAt,
    };

    await this.store.createInvite(record);
    return record;
  }

  async getInvite(code: string): Promise<TenantInviteRecord | null> {
    if (!code || typeof code !== 'string' || code.trim() === '') {
      return null;
    }
    return this.store.getInvite(code.trim());
  }

  async redeemInvite(
    code: string,
    user: {
      uid: string;
      email?: string;
      emailVerified?: boolean;
      existingTenantId?: string;
      allowPersonalWorkspaceUpgrade?: boolean;
    }
  ): Promise<{ invite: TenantInviteRecord; alreadyClaimed: boolean }> {
    if (!code || typeof code !== 'string' || code.trim() === '') {
      throw new TenantInviteError('Missing invite code', 'INVALID_INVITE', 400);
    }
    return this.store.redeemInviteTransaction(code, user);
  }

  async listInvites(
    requester: { role: string; tenantId?: string },
    targetTenantId?: string
  ): Promise<TenantInviteRecord[]> {
    const isSuper = requester.role === 'super_admin';
    const isTenantAdmin = requester.role === 'tenant_admin';
    if (!isSuper && !isTenantAdmin) {
      throw new TenantInviteError('Only tenant administrators or platform admins can list invitations', 'PERMISSION_DENIED', 403);
    }
    if (!isSuper) {
      const callerTenantId = typeof requester.tenantId === 'string' ? requester.tenantId.trim() : '';
      if (!callerTenantId) {
        throw new TenantInviteError(
          'Tenant administrator must be bound to a valid tenantId to list invitations',
          'TENANT_REQUIRED',
          403
        );
      }
      if (targetTenantId && targetTenantId !== callerTenantId) {
        throw new TenantInviteError(
          `Cannot list invitations belonging to another tenant (requested: ${targetTenantId})`,
          'TENANT_MISMATCH',
          403
        );
      }
      return this.store.listInvites(callerTenantId);
    }
    return this.store.listInvites(targetTenantId);
  }

  async revokeInvite(
    requester: { uid: string; role: string; tenantId?: string },
    code: string
  ): Promise<TenantInviteRecord> {
    const isSuper = requester.role === 'super_admin';
    const isTenantAdmin = requester.role === 'tenant_admin';
    if (!isSuper && !isTenantAdmin) {
      throw new TenantInviteError('Only tenant administrators or platform admins can revoke invitations', 'PERMISSION_DENIED', 403);
    }
    const callerTenantId = typeof requester.tenantId === 'string' ? requester.tenantId.trim() : '';
    if (!isSuper && !callerTenantId) {
      throw new TenantInviteError(
        'Tenant administrator must be bound to a valid tenantId to revoke invitations',
        'TENANT_REQUIRED',
        403
      );
    }
    const existing = await this.store.getInvite(code);
    if (!existing) {
      throw new TenantInviteError('Invite not found', 'INVITE_NOT_FOUND', 404);
    }

    if (!isSuper && existing.tenantId !== callerTenantId) {
      throw new TenantInviteError(
        'Cannot revoke invitations belonging to another tenant',
        'TENANT_MISMATCH',
        403
      );
    }

    return this.store.revokeInvite(code, requester.uid);
  }
}
