/**
 * ============================================================
 * FILE: src/server/routes/adminUserHandlers.ts
 * PURPOSE:
 *   Dependency-injected Express handlers and transactional seat-reservation
 *   helpers for admin user provisioning (POST /api/admin/create-user and
 *   POST /api/admin/invite).
 *
 * RESPONSIBILITIES:
 *   - Atomically check workspace seat limits (tenants/{tenantId} +
 *     subscriptions/{tenantId} via SubscriptionStore.getSubscription) and
 *     increment tenants/{tenantId}.currentUsers inside a Firestore transaction
 *   - Reject requests with HTTP 409 SEAT_LIMIT_REACHED when
 *     currentUsers >= maxUsers (matching POST /api/tenants/invites)
 *   - Roll back reserved seats via a compensating transaction if Firebase Auth
 *     user creation, custom-claim assignment, profile/invite writes, or link
 *     generation fail after reservation
 *   - Enforce tenant scoping and role allowlists before reserving seats
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for POST /api/admin/create-user and
 *   POST /api/admin/invite. Pure dependency injection allows HTTP integration
 *   tests in src/server/routes/adminUserHandlers.test.ts to exercise the exact
 *   production handlers without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - reserveTenantSeat(db, tenantId)
 *   - releaseTenantSeat(db, tenantId)
 *   - createAdminCreateUserHandler(deps)
 *   - createAdminInviteHandler(deps)
 *
 * DEPENDENCIES:
 *   - express (type imports only)
 *   - firebase-admin/firestore (FieldValue)
 *   - ../authGuard (AuthedRequest)
 *   - ../http/sendSafeError (sendSafeError)
 *   - ../../services/billing/SubscriptionStore (SubscriptionStore)
 *   - ../../services/billing/planCatalog (PLAN_CATALOG)
 *
 * DATA FLOW:
 *   Input: Authenticated Express request from tenant_admin, owner, or super_admin
 *   Output: 400/403 on validation or authorization failure, 404 TENANT_NOT_FOUND,
 *           409 SEAT_LIMIT_REACHED when full, 200 on successful provisioning
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created to enforce transactional workspace seat limits and
 *     atomic currentUsers accounting on /api/admin/create-user and
 *     /api/admin/invite with compensating rollback on downstream errors.
 *
 * AI AGENT NOTES:
 *   - Always reserve the seat transactionally before calling createUser.
 *   - Always release the reserved seat in the catch block if any downstream
 *     step fails after reservation succeeds.
 * ============================================================
 */

import type { Request, Response, RequestHandler } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import type { AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import {
  SubscriptionStore,
  type SubscriptionStoreDeps,
} from '../../services/billing/SubscriptionStore.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';

export type SeatReservationDb = SubscriptionStoreDeps['db'];

export type SeatReservationResult =
  | {
      reserved: true;
      currentUsers: number;
      maxUsers: number;
    }
  | {
      reserved: false;
      status: 404 | 409;
      body: Record<string, unknown>;
    };

export interface AdminUserAuthLike {
  createUser: (properties: {
    email: string;
    password?: string;
    displayName?: string;
    emailVerified?: boolean;
  }) => Promise<{ uid: string }>;
  setCustomUserClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
  generatePasswordResetLink?: (email: string) => Promise<string>;
}

export interface AdminUserHandlerDeps {
  isInitialized: () => boolean;
  getDb: () => SeatReservationDb | null;
  getAuth: () => AdminUserAuthLike | null;
  serverTimestamp?: () => unknown;
}

const ASSIGNABLE_ROLES = ['standard_user', 'tenant_admin', 'super_admin'] as const;

/**
 * Transactionally checks workspace seat capacity (reading tenants/{tenantId}
 * and subscriptions/{tenantId} via SubscriptionStore.getSubscription) and
 * reserves one seat by incrementing tenants/{tenantId}.currentUsers.
 */
export async function reserveTenantSeat(
  db: SeatReservationDb,
  tenantId: string
): Promise<SeatReservationResult> {
  const tenantRef = db.collection('tenants').doc(tenantId);
  const subStore = new SubscriptionStore({ db });

  return db.runTransaction(async (transaction) => {
    const tenantSnap = await transaction.get(tenantRef);
    if (!tenantSnap.exists) {
      return {
        reserved: false as const,
        status: 404 as const,
        body: { error: 'Tenant not found', code: 'TENANT_NOT_FOUND' },
      };
    }

    const tenantData = tenantSnap.data() || {};
    const subscription = await subStore.getSubscription(tenantId, transaction);
    const planMaxUsers =
      subscription?.maxUsers ??
      (subscription?.planId ? PLAN_CATALOG[subscription.planId]?.maxUsers : undefined);

    const parsedMaxUsers = Number(
      tenantData.maxUsers ?? planMaxUsers ?? PLAN_CATALOG.free.maxUsers
    );
    const maxUsers = Number.isNaN(parsedMaxUsers)
      ? PLAN_CATALOG.free.maxUsers
      : parsedMaxUsers;

    const parsedCurrentUsers = Number(tenantData.currentUsers ?? 1);
    const currentUsers = Number.isNaN(parsedCurrentUsers) ? 1 : parsedCurrentUsers;

    if (currentUsers >= maxUsers) {
      return {
        reserved: false as const,
        status: 409 as const,
        body: {
          error: `Workspace seat limit reached (${currentUsers} of ${maxUsers} seats used). Upgrade your plan to add more team members.`,
          code: 'SEAT_LIMIT_REACHED',
          upgradeRequired: true,
          upgradeUrl: '/app/settings?tab=billing',
          currentUsers,
          maxUsers,
        },
      };
    }

    const nextUsers = currentUsers + 1;
    transaction.update(tenantRef, {
      currentUsers: nextUsers,
    });

    return {
      reserved: true as const,
      currentUsers: nextUsers,
      maxUsers,
    };
  });
}

/**
 * Compensating transactional rollback that decrements
 * tenants/{tenantId}.currentUsers (clamped to >= 0) when downstream user
 * provisioning fails after a seat was reserved.
 */
export async function releaseTenantSeat(
  db: SeatReservationDb,
  tenantId: string
): Promise<void> {
  const tenantRef = db.collection('tenants').doc(tenantId);

  await db.runTransaction(async (transaction) => {
    const tenantSnap = await transaction.get(tenantRef);
    if (!tenantSnap.exists) {
      return;
    }

    const tenantData = tenantSnap.data() || {};
    const parsedCurrentUsers = Number(tenantData.currentUsers ?? 0);
    const currentUsers = Number.isNaN(parsedCurrentUsers) ? 0 : parsedCurrentUsers;
    const nextUsers = Math.max(0, currentUsers - 1);

    transaction.update(tenantRef, {
      currentUsers: nextUsers,
    });
  });
}

export function createAdminCreateUserHandler(deps: AdminUserHandlerDeps): RequestHandler {
  const getTimestamp = deps.serverTimestamp ?? (() => FieldValue.serverTimestamp());

  return async (req: Request, res: Response) => {
    const db = deps.getDb();
    const auth = deps.getAuth();
    if (!deps.isInitialized() || !db || !auth) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    // Guard-attached auth state: claims-first identity, no inline verify.
    const { identity } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin;
    const callerTenantId = identity.tenantId ?? null;

    const { email, password, displayName, role, tenantId } = req.body ?? {};
    let seatReserved = false;

    try {
      if (!isSuper && callerTenantId !== tenantId) {
        return res
          .status(403)
          .json({ error: 'Forbidden: Cannot create user for a different tenant' });
      }

      if (typeof tenantId !== 'string' || !tenantId.trim()) {
        return res.status(400).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
      }

      // Role allowlist: unknown roles are rejected outright, and only a
      // super_admin may mint super_admin.
      if (!role || !ASSIGNABLE_ROLES.includes(role)) {
        return res
          .status(400)
          .json({ error: 'Invalid role: must be standard_user, tenant_admin, or super_admin' });
      }
      if (!isSuper && role === 'super_admin') {
        return res
          .status(403)
          .json({ error: 'Forbidden: Only super_admin can assign super_admin' });
      }

      const reservation = await reserveTenantSeat(db, tenantId);
      if ('status' in reservation) {
        return res.status(reservation.status).json(reservation.body);
      }
      seatReserved = true;

      // 1. Create user with password
      const user = await auth.createUser({
        email,
        password,
        displayName,
        emailVerified: true, // Auto verify since admin is creating
      });

      // 2. Set custom claims for tenant isolation
      await auth.setCustomUserClaims(user.uid, { role, tenantId });

      // 3. Create user profile in firestore
      await db.collection('user_profiles').doc(user.uid).set({
        email,
        fullName: displayName,
        role,
        tenantId,
        createdAt: getTimestamp(),
      });

      // Keep legacy users collection synced just in case
      await db.collection('users').doc(user.uid).set({
        email,
        name: displayName,
        role,
        tenantId,
        createdAt: getTimestamp(),
      });

      return res.json({
        success: true,
        uid: user.uid,
        message: 'User created and initialized successfully',
      });
    } catch (err) {
      if (seatReserved && typeof tenantId === 'string' && tenantId.trim()) {
        try {
          await releaseTenantSeat(db, tenantId);
        } catch (rollbackErr) {
          console.error('Create User Seat Rollback Error', rollbackErr);
        }
      }
      console.error('Create User Error', err);
      return sendSafeError(res, err);
    }
  };
}

export function createAdminInviteHandler(deps: AdminUserHandlerDeps): RequestHandler {
  const getTimestamp = deps.serverTimestamp ?? (() => FieldValue.serverTimestamp());

  return async (req: Request, res: Response) => {
    const db = deps.getDb();
    const auth = deps.getAuth();
    if (!deps.isInitialized() || !db || !auth || !auth.generatePasswordResetLink) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { decodedToken, identity } = (req as AuthedRequest).auth;
    const isSuper = identity.isSuperAdmin;
    const callerTenantId = identity.tenantId ?? null;

    const { email, displayName, role, tenantId } = req.body ?? {};
    let seatReserved = false;

    try {
      if (!isSuper && callerTenantId !== tenantId) {
        return res
          .status(403)
          .json({ error: 'Forbidden: Cannot invite user for a different tenant' });
      }

      if (typeof tenantId !== 'string' || !tenantId.trim()) {
        return res.status(400).json({ error: 'Tenant context required', code: 'TENANT_REQUIRED' });
      }

      // Role allowlist: unknown roles are rejected outright, and only a
      // super_admin may mint super_admin.
      if (!role || !ASSIGNABLE_ROLES.includes(role)) {
        return res
          .status(400)
          .json({ error: 'Invalid role: must be standard_user, tenant_admin, or super_admin' });
      }
      if (!isSuper && role === 'super_admin') {
        return res
          .status(403)
          .json({ error: 'Forbidden: Only super_admin can assign super_admin' });
      }

      const reservation = await reserveTenantSeat(db, tenantId);
      if ('status' in reservation) {
        return res.status(reservation.status).json(reservation.body);
      }
      seatReserved = true;

      // 1. Create user without password
      const user = await auth.createUser({
        email,
        displayName,
        emailVerified: false,
      });

      // 2. Set custom claims for tenant isolation
      await auth.setCustomUserClaims(user.uid, { role, tenantId });

      // 3. Log invite in /adminInvites collection
      await db.collection('adminInvites').doc(user.uid).set({
        email,
        role,
        tenantId,
        invitedBy: decodedToken.uid,
        status: 'pending',
        createdAt: getTimestamp(),
      });

      // 4. Record the user in tenant mapping
      await db.collection('tenantUsers').doc(user.uid).set({
        tenantId,
        role,
        email,
        createdAt: getTimestamp(),
      });

      // 5. Generate setup link
      const inviteLink = await auth.generatePasswordResetLink(email);

      return res.json({ success: true, inviteLink, message: 'User invited successfully' });
    } catch (err) {
      if (seatReserved && typeof tenantId === 'string' && tenantId.trim()) {
        try {
          await releaseTenantSeat(db, tenantId);
        } catch (rollbackErr) {
          console.error('Invite Seat Rollback Error', rollbackErr);
        }
      }
      console.error('Invite Error', err);
      return sendSafeError(res, err);
    }
  };
}
