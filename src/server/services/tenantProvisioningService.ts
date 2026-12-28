/**
 * ============================================================
 * FILE: src/server/services/tenantProvisioningService.ts
 * PURPOSE:
 *   Shared transactional organization provisioning service and Express
 *   handler factories used by both POST /api/register-tenant and
 *   POST /api/onboard.
 *
 * RESPONSIBILITIES:
 *   - Verify inside a single Firestore transaction that the caller has no
 *     existing tenantId in /users/{uid}, /user_profiles/{uid}, or Auth claims
 *   - Generate cryptographically random organization IDs via crypto.randomUUID()
 *     or validate/reserve caller-requested slugs with HTTP 409 conflict rejection
 *   - Atomically write canonical tenant, user, user_profile, and initial free
 *     subscription documents (plus optional layer_preferences for /api/onboard)
 *   - Check the canonical superadmin claim and preserve super_admin privileges
 *     when a super-admin provisions a tenant
 *   - Support reading legacy ownerUid fields during migration
 *   - Record every provisioning event via AuditLogService
 *
 * ARCHITECTURE ROLE:
 *   Consumed by server.ts for POST /api/register-tenant and POST /api/onboard.
 *   Pure dependency injection allows unit and concurrency tests to run without
 *   live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - ProvisioningError
 *   - provisionOrganizationTenant
 *   - createRegisterTenantHandler
 *   - createOnboardHandler
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - express (type imports)
 *   - firebase-admin/auth (type imports)
 *   - ../authGuard.ts (AuthedRequest, isSuperAdminClaims)
 *   - ../http/sendSafeError.ts (sendSafeError)
 *   - ../../services/billing/planCatalog.ts (PLAN_CATALOG)
 *   - ../../services/billing/types.ts (SubscriptionRecord)
 *   - ../../services/audit/AuditLogService.ts (AuditLogService)
 *
 * DATA FLOW:
 *   Input: Verified AuthedRequest + tenantName (+ optional tenantId slug, role)
 *   Output: Atomic Firestore writes, refreshed custom claims + customToken,
 *           audit log entry, and JSON response (200 or 400/403/409/500)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to consolidate POST /api/register-tenant and
 *     POST /api/onboard into one transactional provisioning service.
 *
 * AI AGENT NOTES:
 *   - Keep all Firestore reads inside db.runTransaction() before any writes.
 *   - Never use Math.random() for tenant IDs; always use crypto.randomUUID().
 *   - Always preserve canonical superadmin claims when caller is a super-admin.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { Auth, DecodedIdToken } from 'firebase-admin/auth';
import type { Firestore } from 'firebase-admin/firestore';
import { isSuperAdminClaims, type AuthedRequest } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';
import { PLAN_CATALOG } from '../../services/billing/planCatalog.ts';
import type { SubscriptionRecord } from '../../services/billing/types.ts';
import type { AuditLogService } from '../../services/audit/AuditLogService.ts';

export const ASSIGNABLE_PROVISIONING_ROLES = [
  'standard_user',
  'tenant_admin',
  'super_admin',
] as const;

export type AssignableProvisioningRole = (typeof ASSIGNABLE_PROVISIONING_ROLES)[number];

export class ProvisioningError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ProvisioningError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface TenantProvisioningDependencies {
  getDb: () => Firestore | null;
  getAdminAuth: () => Auth | null;
  getAuditLogService?: () => Pick<AuditLogService, 'logEvent'> | null;
  generateId?: () => string;
}

export interface ProvisionOrganizationInput {
  decodedToken: DecodedIdToken;
  tenantName: string;
  requestedTenantId?: string;
  requestedRole?: string;
  includeLayerPreferences?: boolean;
  auditAction: 'tenant.create' | 'auth.onboard';
  rawIp?: string;
}

export interface ProvisionOrganizationResult {
  tenantId: string;
  tenantName: string;
  role: AssignableProvisioningRole;
  workspaceType: 'organization';
  customToken: string;
  isSuperAdmin: boolean;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function sanitizeTenantSlug(raw: unknown): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '');
}

export function resolveTenantOwnerId(tenantData: Record<string, unknown> | null | undefined): string | null {
  if (!tenantData || typeof tenantData !== 'object') return null;
  return nonEmptyString(tenantData.ownerId) || nonEmptyString(tenantData.ownerUid);
}

/**
 * Atomically provisions a new organization tenant, binds the caller's user and
 * profile records, initializes a free subscription document, updates Firebase
 * Auth custom claims (preserving superadmin privileges), and logs an audit event.
 */
export async function provisionOrganizationTenant(
  deps: TenantProvisioningDependencies,
  input: ProvisionOrganizationInput,
): Promise<ProvisionOrganizationResult> {
  const db = deps.getDb();
  const adminAuth = deps.getAdminAuth();
  if (!adminAuth || !db) {
    throw new ProvisioningError(500, 'ADMIN_NOT_INITIALIZED', 'Firebase Admin not initialized');
  }

  const cleanTenantName = nonEmptyString(input.tenantName);
  if (!cleanTenantName) {
    throw new ProvisioningError(400, 'MISSING_TENANT_NAME', 'Missing tenantName');
  }

  let tenantId: string;
  if (input.requestedTenantId !== undefined) {
    const sanitized = sanitizeTenantSlug(input.requestedTenantId);
    if (!sanitized || sanitized.length < 3) {
      throw new ProvisioningError(
        400,
        'INVALID_TENANT_ID',
        'Invalid tenantId: must be at least 3 alphanumeric characters',
      );
    }
    tenantId = sanitized;
  } else {
    const id = deps.generateId ? deps.generateId() : randomUUID();
    tenantId = `tenant_${id}`;
  }

  const { decodedToken } = input;
  const uid = decodedToken.uid;
  const email = decodedToken.email || '';
  const displayName =
    nonEmptyString((decodedToken as Record<string, unknown>).name) ||
    (email ? email.split('@')[0] : null) ||
    'Cape Analyst';
  const photoURL = nonEmptyString((decodedToken as Record<string, unknown>).picture) || null;

  // Read live Firebase Auth custom claims to check canonical superadmin & existing tenantId.
  let existingAuthClaims: Record<string, unknown> = {};
  if (typeof adminAuth.getUser === 'function') {
    try {
      const authUser = await adminAuth.getUser(uid);
      if (authUser?.customClaims && typeof authUser.customClaims === 'object') {
        existingAuthClaims = { ...authUser.customClaims };
      }
    } catch {
      // Fallback to verified ID token claims if getUser is unavailable.
      if (decodedToken.role) existingAuthClaims.role = decodedToken.role;
      if (decodedToken.tenantId) existingAuthClaims.tenantId = decodedToken.tenantId;
      if (decodedToken.superadmin === true) existingAuthClaims.superadmin = true;
      if (decodedToken.isSuperAdmin === true) existingAuthClaims.isSuperAdmin = true;
    }
  } else {
    if (decodedToken.role) existingAuthClaims.role = decodedToken.role;
    if (decodedToken.tenantId) existingAuthClaims.tenantId = decodedToken.tenantId;
    if (decodedToken.superadmin === true) existingAuthClaims.superadmin = true;
    if (decodedToken.isSuperAdmin === true) existingAuthClaims.isSuperAdmin = true;
  }

  const isSuperFromAuth =
    existingAuthClaims.superadmin === true ||
    decodedToken.superadmin === true ||
    isSuperAdminClaims(existingAuthClaims) ||
    isSuperAdminClaims(decodedToken as Record<string, unknown>);

  const authClaimTenantId =
    nonEmptyString(existingAuthClaims.tenantId) || nonEmptyString(decodedToken.tenantId);

  if (input.requestedRole !== undefined && input.requestedRole !== '') {
    if (
      !(ASSIGNABLE_PROVISIONING_ROLES as readonly string[]).includes(input.requestedRole)
    ) {
      throw new ProvisioningError(
        400,
        'INVALID_ROLE',
        'Invalid role: must be standard_user, tenant_admin, or super_admin',
      );
    }
    if (input.requestedRole === 'super_admin' && !isSuperFromAuth) {
      throw new ProvisioningError(
        403,
        'FORBIDDEN_ROLE_ASSIGNMENT',
        'Forbidden: Only super_admin can assign super_admin role',
      );
    }
  }

  const tenantRef = db.collection('tenants').doc(tenantId);
  const userRef = db.collection('users').doc(uid);
  const profileRef = db.collection('user_profiles').doc(uid);
  const subscriptionRef = db.collection('subscriptions').doc(tenantId);
  const layerPrefsRef = input.includeLayerPreferences
    ? db.collection('layer_preferences').doc(uid)
    : null;

  const freePlan = PLAN_CATALOG.free;
  const nowIso = new Date().toISOString();
  const periodEndIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

  const txResult = await db.runTransaction(async (tx) => {
    // Firestore requires all reads before any writes in a transaction.
    const [userSnap, profileSnap, tenantSnap, subscriptionSnap] = await Promise.all([
      tx.get(userRef),
      tx.get(profileRef),
      tx.get(tenantRef),
      tx.get(subscriptionRef),
    ]);

    const userData = userSnap?.exists ? (userSnap.data() || {}) : null;
    const profileData = profileSnap?.exists ? (profileSnap.data() || {}) : null;

    const isSuperAdmin =
      isSuperFromAuth ||
      userData?.isSuperAdmin === true ||
      userData?.superadmin === true ||
      userData?.role === 'super_admin' ||
      profileData?.role === 'super_admin';

    // Invariant 1: Verify caller has no existing tenantId across users, user_profiles, or Auth claims.
    const existingTenantId =
      nonEmptyString(userData?.tenantId) ||
      nonEmptyString(profileData?.tenantId) ||
      authClaimTenantId;

    if (existingTenantId) {
      throw new ProvisioningError(
        409,
        'TENANT_REBIND_FORBIDDEN',
        `User is already bound to tenant "${existingTenantId}". Multi-tenant rebinding is prohibited.`,
      );
    }

    // Invariant 2: Reject concurrent or duplicate creation of an existing tenant slug.
    if (tenantSnap?.exists) {
      const existingOwner = resolveTenantOwnerId(tenantSnap.data());
      throw new ProvisioningError(
        409,
        'TENANT_ALREADY_EXISTS',
        existingOwner
          ? `Tenant "${tenantId}" already exists. Joining an existing tenant requires an invitation code.`
          : `Tenant "${tenantId}" already exists. Joining an existing tenant requires an invitation code.`,
      );
    }

    // Preserve super_admin role for super-admin callers; otherwise assign tenant_admin.
    const resolvedRole: AssignableProvisioningRole = isSuperAdmin
      ? ((input.requestedRole as AssignableProvisioningRole | undefined) || 'super_admin')
      : 'tenant_admin';

    // 1. Canonical Tenant Document
    tx.set(tenantRef, {
      id: tenantId,
      tenantId,
      name: cleanTenantName,
      ownerId: uid,
      workspaceType: 'organization',
      maxUsers: freePlan.maxUsers,
      currentUsers: 1,
      status: 'active',
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    // 2. Canonical User Document
    tx.set(
      userRef,
      {
        uid,
        email,
        displayName,
        photoURL,
        role: resolvedRole,
        roles: [resolvedRole],
        tenantId,
        workspaceType: 'organization',
        isSuperAdmin,
        status: 'active',
        lastLoginAt: nowIso,
        updatedAt: nowIso,
      },
      { merge: true },
    );

    // 3. Canonical User Profile Document
    tx.set(
      profileRef,
      {
        uid,
        fullName:
          nonEmptyString(profileData?.fullName) || displayName,
        role: resolvedRole,
        tenantId,
        tenantName: cleanTenantName,
        workspaceType: 'organization',
        defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
        defaultZoom: 12,
        defaultBasemap: 'hybrid',
        theme: 'analyst-neutral',
        createdAt: profileData?.createdAt ?? nowIso,
        updatedAt: nowIso,
      },
      { merge: true },
    );

    // 4. Initial Subscription Document
    if (!subscriptionSnap?.exists) {
      const initialSubscription: SubscriptionRecord = {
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
      tx.set(subscriptionRef, initialSubscription);
    }

    // 5. Optional Layer Preferences Document (used by /api/onboard)
    if (layerPrefsRef) {
      tx.set(
        layerPrefsRef,
        {
          ownerUid: uid,
          tenantId,
          lastBasemap: 'hybrid',
          opacityOverrides: {},
          layerOrder: ['osm', 'parcels', 'zoning'],
          updatedAt: nowIso,
        },
        { merge: true },
      );
    }

    return { resolvedRole, isSuperAdmin };
  });

  // Preserve existing custom claims and guarantee canonical superadmin claim stays intact.
  const nextClaims: Record<string, unknown> = {
    ...existingAuthClaims,
    role: txResult.resolvedRole,
    tenantId,
  };
  if (txResult.isSuperAdmin) {
    nextClaims.superadmin = true;
    nextClaims.isSuperAdmin = true;
  }

  await adminAuth.setCustomUserClaims(uid, nextClaims);
  const customToken = await adminAuth.createCustomToken(uid, nextClaims);

  // Audit log every provisioning action (best-effort so logging never blocks onboarding).
  const auditService = deps.getAuditLogService?.();
  if (auditService) {
    try {
      await auditService.logEvent({
        tenantId,
        action: input.auditAction,
        outcome: 'success',
        actor: {
          uid,
          email: email || undefined,
          role: txResult.resolvedRole,
          rawIp: input.rawIp,
        },
        resourceType: 'tenant',
        resourceId: tenantId,
        metadata: {
          tenantName: cleanTenantName,
          role: txResult.resolvedRole,
          workspaceType: 'organization',
        },
      });
    } catch (auditErr) {
      console.warn('[TenantProvisioning] Failed to record audit log:', auditErr);
    }
  }

  return {
    tenantId,
    tenantName: cleanTenantName,
    role: txResult.resolvedRole,
    workspaceType: 'organization',
    customToken,
    isSuperAdmin: txResult.isSuperAdmin,
  };
}

/**
 * POST /api/register-tenant handler factory using shared transactional provisioning.
 */
export function createRegisterTenantHandler(
  deps: TenantProvisioningDependencies,
): RequestHandler {
  return async (req, res) => {
    const { tenantName } = req.body ?? {};
    if (!nonEmptyString(tenantName)) {
      return res.status(400).json({ error: 'Missing tenantName' });
    }

    try {
      const { decodedToken } = (req as AuthedRequest).auth;
      const result = await provisionOrganizationTenant(deps, {
        decodedToken,
        tenantName: String(tenantName),
        auditAction: 'tenant.create',
        rawIp: req.ip,
      });

      return res.json({
        message: 'Tenant registered successfully',
        tenantId: result.tenantId,
        tenantName: result.tenantName,
        workspaceType: result.workspaceType,
        customToken: result.customToken,
      });
    } catch (err: unknown) {
      if (err instanceof ProvisioningError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      console.error('REGISTER_TENANT_ERROR', (err as Error)?.stack || err);
      return sendSafeError(res, err);
    }
  };
}

/**
 * POST /api/onboard handler factory using shared transactional provisioning.
 */
export function createOnboardHandler(
  deps: TenantProvisioningDependencies,
  options?: { auditAction?: 'auth.onboard' | 'tenant.create' },
): RequestHandler {
  return async (req, res) => {
    const { tenantId, tenantName, role } = req.body ?? {};
    if (!tenantId || !tenantName) {
      return res.status(400).json({ error: 'Missing tenantId or tenantName' });
    }

    try {
      const { decodedToken } = (req as AuthedRequest).auth;
      const result = await provisionOrganizationTenant(deps, {
        decodedToken,
        tenantName: String(tenantName),
        requestedTenantId: String(tenantId),
        requestedRole: typeof role === 'string' ? role : undefined,
        includeLayerPreferences: true,
        auditAction: options?.auditAction ?? 'auth.onboard',
        rawIp: req.ip,
      });

      return res.json({
        success: true,
        message: 'Onboarded successfully',
        tenantId: result.tenantId,
        tenantName: result.tenantName,
        workspaceType: result.workspaceType,
        customToken: result.customToken,
      });
    } catch (err: unknown) {
      if (err instanceof ProvisioningError) {
        return res.status(err.statusCode).json({
          error: err.message,
          code: err.code,
        });
      }
      console.error('[API] Onboard error:', err);
      return sendSafeError(res, err, { message: 'Failed to onboard user' });
    }
  };
}
