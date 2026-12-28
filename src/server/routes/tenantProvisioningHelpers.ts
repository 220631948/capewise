/**
 * ============================================================
 * FILE: src/server/routes/tenantProvisioningHelpers.ts
 * PURPOSE:
 *   Transactional provisioning helpers for POST /api/register-tenant and
 *   POST /api/onboard. Enforces atomic membership checks, concurrent slug
 *   race protection, superadmin claim preservation, initial free subscription
 *   creation, and canonical user/tenant field schemas.
 *
 * RESPONSIBILITIES:
 *   - Resolve existing Firebase Auth custom claims safely with token fallback
 *   - Preserve superadmin claims across tenant provisioning flows
 *   - Build canonical initial free SubscriptionRecord from PLAN_CATALOG.free
 *   - Execute atomic Firestore transactions for /api/register-tenant and /api/onboard
 *     that reject cross-tenant rebinding and slug races with HTTP 409
 *
 * ARCHITECTURE ROLE:
 *   Shared server helper consumed by server.ts route handlers so both
 *   endpoints keep distinct route semantics while remaining unit-testable
 *   against in-memory Firestore/Auth mocks.
 *
 * KEY ELEMENTS:
 *   - ProvisioningConflictError (typed 409 error with machine-readable code)
 *   - resolveExistingAuthClaims, buildProvisionedClaims
 *   - buildInitialFreeSubscription
 *   - provisionRegisteredTenantTx, provisionOnboardTx
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - firebase-admin/auth (Auth type)
 *   - ../../services/billing/planCatalog.ts (PLAN_CATALOG)
 *   - ../../services/billing/types.ts (SubscriptionRecord)
 *
 * DATA FLOW:
 *   Input:
 *     Verified decodedToken fields, existing Auth claims, tenantName/tenantId
 *   Output:
 *     Atomic Firestore writes (tenants, subscriptions, users, user_profiles,
 *     layer_preferences) and preserved custom claim payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to harden POST /api/register-tenant and POST /api/onboard
 *     in place with Firestore transactions, superadmin preservation, UUID tenant IDs,
 *     and initial free subscription creation.
 *
 * AI AGENT NOTES:
 *   - Never trust client-supplied uid or isSuperAdmin flags; derive identity
 *     strictly from verified decodedToken and Firebase Admin Auth custom claims.
 *   - Do not consolidate /api/register-tenant and /api/onboard into a single route.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Auth } from 'firebase-admin/auth';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';
import type { SubscriptionRecord } from '../../services/billing/types.ts';

export class ProvisioningConflictError extends Error {
  readonly status = 409 as const;
  readonly code: 'TENANT_REBIND_FORBIDDEN' | 'TENANT_ALREADY_EXISTS';

  constructor(
    code: 'TENANT_REBIND_FORBIDDEN' | 'TENANT_ALREADY_EXISTS',
    message: string,
  ) {
    super(message);
    this.name = 'ProvisioningConflictError';
    this.code = code;
  }
}

export function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function generateTenantId(): string {
  return `tenant_${crypto.randomUUID()}`;
}

export async function resolveExistingAuthClaims(
  adminAuth: Pick<Auth, 'getUser'> | null | undefined,
  uid: string,
  decodedToken: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const claims: Record<string, unknown> = {};
  if (adminAuth && typeof adminAuth.getUser === 'function') {
    try {
      const authUser = await adminAuth.getUser(uid);
      if (authUser?.customClaims && typeof authUser.customClaims === 'object') {
        return { ...authUser.customClaims };
      }
    } catch {
      // Fall back to verified token claims when getUser is unavailable.
    }
  }
  if (typeof decodedToken.role === 'string' && decodedToken.role) {
    claims.role = decodedToken.role;
  }
  if (typeof decodedToken.tenantId === 'string' && decodedToken.tenantId) {
    claims.tenantId = decodedToken.tenantId;
  }
  if (decodedToken.superadmin === true) {
    claims.superadmin = true;
  }
  return claims;
}

export function isCallerSuperAdmin(
  existingClaims: Record<string, unknown>,
  decodedToken: Record<string, unknown>,
  userData?: Record<string, unknown> | null,
): boolean {
  return (
    existingClaims.superadmin === true ||
    decodedToken.superadmin === true ||
    existingClaims.role === 'super_admin' ||
    decodedToken.role === 'super_admin' ||
    userData?.superadmin === true ||
    userData?.isSuperAdmin === true ||
    userData?.role === 'super_admin'
  );
}

export function buildProvisionedClaims(
  existingClaims: Record<string, unknown>,
  params: {
    role: string;
    tenantId: string;
    isSuperAdmin: boolean;
  },
): Record<string, unknown> {
  const nextClaims: Record<string, unknown> = {
    ...existingClaims,
    role: params.role,
    tenantId: params.tenantId,
  };
  if (params.isSuperAdmin) {
    nextClaims.superadmin = true;
  }
  return nextClaims;
}

export function buildInitialFreeSubscription(
  tenantId: string,
  nowIso: string = new Date().toISOString(),
): SubscriptionRecord {
  const freePlan = PLAN_CATALOG.free;
  const periodStartMs = Date.parse(nowIso);
  const periodEndIso = new Date(
    (Number.isFinite(periodStartMs) ? periodStartMs : Date.now()) + 30 * 24 * 60 * 60 * 1000,
  ).toISOString();

  return {
    tenantId,
    planId: 'free',
    status: 'active',
    currentPeriodStart: nowIso,
    currentPeriodEnd: periodEndIso,
    exportQuota: freePlan.exportQuota,
    exportsUsed: 0,
    maxUsers: freePlan.maxUsers,
    monthlyPriceZar: freePlan.monthlyPriceZar,
    updatedAt: nowIso,
  };
}

export interface RegisterTenantTxParams {
  uid: string;
  email: string;
  tenantName: string;
  tenantId: string;
  decodedToken: Record<string, unknown>;
  existingClaims: Record<string, unknown>;
  nowIso?: string;
}

export interface RegisterTenantTxResult {
  tenantId: string;
  resolvedRole: string;
  isSuperAdmin: boolean;
  claims: Record<string, unknown>;
}

export interface FirestoreDocSnapshotLike {
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface FirestoreTransactionLike {
  get: (ref: unknown) => Promise<FirestoreDocSnapshotLike>;
  set: (
    ref: unknown,
    data: object,
    options?: { merge?: boolean },
  ) => unknown;
}

export interface FirestoreDbLike {
  collection: (name: string) => {
    doc: (id: string) => unknown;
  };
  runTransaction: <T>(
    updateFunction: (tx: FirestoreTransactionLike) => Promise<T>,
  ) => Promise<T>;
}

export async function provisionRegisteredTenantTx(
  db: FirestoreDbLike,
  params: RegisterTenantTxParams,
): Promise<RegisterTenantTxResult> {
  const { uid, email, tenantName, tenantId, decodedToken, existingClaims } = params;
  const nowIso = params.nowIso ?? new Date().toISOString();
  const freePlan = PLAN_CATALOG.free;

  const tenantRef = db.collection('tenants').doc(tenantId);
  const subRef = db.collection('subscriptions').doc(tenantId);
  const userRef = db.collection('users').doc(uid);
  const profileRef = db.collection('user_profiles').doc(uid);

  return db.runTransaction(async (tx: FirestoreTransactionLike) => {
    const [userSnap, profileSnap, tenantSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(profileRef),
      tx.get(tenantRef),
    ]);

    const userData = userSnap?.exists ? (userSnap.data() || {}) : {};
    const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : {};

    const existingTenantId =
      nonEmptyString(userData.tenantId) ||
      nonEmptyString(profileData.tenantId) ||
      nonEmptyString(existingClaims.tenantId) ||
      nonEmptyString(decodedToken.tenantId);

    if (existingTenantId) {
      throw new ProvisioningConflictError(
        'TENANT_REBIND_FORBIDDEN',
        `User is already bound to tenant "${existingTenantId}". Multi-tenant rebinding is prohibited.`,
      );
    }

    if (tenantSnap?.exists) {
      throw new ProvisioningConflictError(
        'TENANT_ALREADY_EXISTS',
        `Tenant "${tenantId}" already exists.`,
      );
    }

    const superAdmin = isCallerSuperAdmin(existingClaims, decodedToken, userData);
    const resolvedRole = superAdmin ? 'super_admin' : 'tenant_admin';

    tx.set(tenantRef, {
      id: tenantId,
      tenantId,
      name: tenantName,
      ownerId: uid,
      workspaceType: 'organization',
      maxUsers: freePlan.maxUsers,
      currentUsers: 1,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    tx.set(subRef, buildInitialFreeSubscription(tenantId, nowIso));

    const userPayload: Record<string, unknown> = {
      uid,
      email,
      role: resolvedRole,
      tenantId,
      workspaceType: 'organization',
      isSuperAdmin: superAdmin,
      updatedAt: nowIso,
    };
    if (superAdmin) {
      userPayload.superadmin = true;
    }
    tx.set(userRef, userPayload, { merge: true });

    const profilePayload: Record<string, unknown> = {
      uid,
      role: resolvedRole,
      tenantId,
      tenantName,
      workspaceType: 'organization',
      updatedAt: nowIso,
    };
    if (superAdmin) {
      profilePayload.isSuperAdmin = true;
      profilePayload.superadmin = true;
    }
    tx.set(profileRef, profilePayload, { merge: true });

    const claims = buildProvisionedClaims(existingClaims, {
      role: resolvedRole,
      tenantId,
      isSuperAdmin: superAdmin,
    });

    return {
      tenantId,
      resolvedRole,
      isSuperAdmin: superAdmin,
      claims,
    };
  });
}

export interface OnboardTxParams {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string | null;
  sanitizedTenantId: string;
  tenantName: string;
  requestedRole: string | null;
  decodedToken: Record<string, unknown>;
  existingClaims: Record<string, unknown>;
  now?: Date;
}

export interface OnboardTxResult {
  tenantId: string;
  targetRole: string;
  isSuperAdmin: boolean;
  claims: Record<string, unknown>;
}

export async function provisionOnboardTx(
  db: FirestoreDbLike,
  params: OnboardTxParams,
): Promise<OnboardTxResult> {
  const {
    uid,
    email,
    displayName,
    photoURL,
    sanitizedTenantId,
    tenantName,
    requestedRole,
    decodedToken,
    existingClaims,
  } = params;
  const now = params.now ?? new Date();
  const nowIso = now.toISOString();
  const freePlan = PLAN_CATALOG.free;

  const tenantRef = db.collection('tenants').doc(sanitizedTenantId);
  const userRef = db.collection('users').doc(uid);
  const profileRef = db.collection('user_profiles').doc(uid);
  const layerPrefsRef = db.collection('layer_preferences').doc(uid);

  return db.runTransaction(async (tx: FirestoreTransactionLike) => {
    const [userSnap, profileSnap, existingTenantSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(profileRef),
      tx.get(tenantRef),
    ]);

    const userData = userSnap?.exists ? (userSnap.data() || {}) : {};
    const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : {};

    // Invariant 1: Prevent account re-binding across tenants
    const existingTenantId =
      nonEmptyString(userData.tenantId) ||
      nonEmptyString(profileData.tenantId) ||
      nonEmptyString(existingClaims.tenantId) ||
      nonEmptyString(decodedToken.tenantId);

    if (existingTenantId && existingTenantId !== sanitizedTenantId) {
      throw new ProvisioningConflictError(
        'TENANT_REBIND_FORBIDDEN',
        `User is already bound to tenant "${existingTenantId}". Multi-tenant rebinding is prohibited.`,
      );
    }

    const superAdmin = isCallerSuperAdmin(existingClaims, decodedToken, userData);

    // Invariant 2: Prevent tenant slug takeover (atomic inside transaction)
    const tenantData = existingTenantSnap?.exists ? (existingTenantSnap.data() || {}) : null;
    if (existingTenantSnap?.exists && tenantData) {
      const existingOwnerId = nonEmptyString(tenantData.ownerId) || nonEmptyString(tenantData.ownerUid);
      const isOwner = existingOwnerId === uid;
      if (!isOwner && !superAdmin) {
        throw new ProvisioningConflictError(
          'TENANT_ALREADY_EXISTS',
          `Tenant "${sanitizedTenantId}" already exists. Joining an existing tenant requires an invitation code.`,
        );
      }
    }

    const targetRole = superAdmin ? (requestedRole || 'super_admin') : 'tenant_admin';
    const workspaceType =
      tenantData?.workspaceType === 'personal' ? 'personal' : 'organization';
    const maxUsers =
      typeof tenantData?.maxUsers === 'number' && Number.isFinite(tenantData.maxUsers)
        ? tenantData.maxUsers
        : freePlan.maxUsers;
    const currentUsers =
      typeof tenantData?.currentUsers === 'number' && Number.isFinite(tenantData.currentUsers)
        ? tenantData.currentUsers
        : 1;
    const ownerId =
      nonEmptyString(tenantData?.ownerId) || nonEmptyString(tenantData?.ownerUid) || uid;

    // 1. Tenant Document (canonical schema)
    tx.set(
      tenantRef,
      {
        id: sanitizedTenantId,
        tenantId: sanitizedTenantId,
        name: tenantName,
        ownerId,
        workspaceType,
        maxUsers,
        currentUsers,
        status: nonEmptyString(tenantData?.status) || 'active',
        createdAt: existingTenantSnap?.exists ? (tenantData?.createdAt || nowIso) : nowIso,
        updatedAt: nowIso,
      },
      { merge: true },
    );

    // 2. User Mirror Document (canonical role + tenantId + workspaceType)
    const userPayload: Record<string, unknown> = {
      uid,
      email,
      displayName,
      photoURL,
      role: targetRole,
      roles: [targetRole],
      tenantId: sanitizedTenantId,
      workspaceType,
      isSuperAdmin: superAdmin,
      status: 'active',
      lastLoginAt: now,
      updatedAt: now,
    };
    if (superAdmin) {
      userPayload.superadmin = true;
    }
    tx.set(userRef, userPayload, { merge: true });

    // 3. User Profile Document
    const profilePayload: Record<string, unknown> = {
      uid,
      fullName: displayName,
      role: targetRole,
      tenantId: sanitizedTenantId,
      tenantName,
      workspaceType,
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 12,
      defaultBasemap: 'hybrid',
      theme: 'analyst-neutral',
      createdAt: profileData.createdAt || now,
      updatedAt: now,
    };
    if (superAdmin) {
      profilePayload.isSuperAdmin = true;
      profilePayload.superadmin = true;
    }
    tx.set(profileRef, profilePayload, { merge: true });

    // 4. Layer Preferences Document
    tx.set(
      layerPrefsRef,
      {
        ownerUid: uid,
        tenantId: sanitizedTenantId,
        lastBasemap: 'hybrid',
        opacityOverrides: {},
        layerOrder: ['osm', 'parcels', 'zoning'],
        updatedAt: now,
      },
      { merge: true },
    );

    const claims = buildProvisionedClaims(existingClaims, {
      role: targetRole,
      tenantId: sanitizedTenantId,
      isSuperAdmin: superAdmin,
    });

    return {
      tenantId: sanitizedTenantId,
      targetRole,
      isSuperAdmin: superAdmin,
      claims,
    };
  });
}
