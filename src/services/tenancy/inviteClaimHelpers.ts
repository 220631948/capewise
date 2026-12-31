/**
 * ============================================================
 * FILE: src/services/tenancy/inviteClaimHelpers.ts
 * PURPOSE:
 *   Pure helper utilities for public invite preview sanitization,
 *   masked email hints, and server-side personal-workspace upgrade
 *   eligibility checks.
 *
 * RESPONSIBILITIES:
 *   - Mask invited email addresses for unauthenticated preview responses
 *   - Verify single-owner personal workspace eligibility strictly from
 *     server-side Firestore tenant records (personal_{uid} / tenant_personal_{uid})
 *   - Build minimal, POPIA-safe invite preview payloads without exposing
 *     sensitive tenant identifiers or full email addresses
 *
 * ARCHITECTURE ROLE:
 *   Shared tenancy domain helper consumed by server.ts (/api/invite/preview,
 *   /api/invite/validate) and TenantInviteService.
 *
 * KEY ELEMENTS:
 *   - maskEmailHint
 *   - isPersonalTenantIdForUser
 *   - isEligiblePersonalWorkspaceUpgrade
 *   - InvitePreviewStatus, InvitePreviewResponse, buildInvitePreviewResponse
 *
 * DEPENDENCIES:
 *   - ./TenantInviteService (CanonicalRole, TenantInviteRecord)
 *
 * DATA FLOW:
 *   Input:
 *     TenantInviteRecord, user uid, existingTenantId, Firestore tenant document
 *   Output:
 *     Sanitized preview payloads and boolean upgrade eligibility decisions
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to support /join invite claim preview and controlled
 *     personal-to-organization workspace upgrades.
 *
 * AI AGENT NOTES:
 *   - Never return raw tenantId, claimedBy, createdByUid, or full email addresses
 *     in unauthenticated invite preview responses.
 *   - Never trust client-provided workspaceType flags; always evaluate from
 *     Firestore tenant documents on the server.
 * ============================================================
 */

import type { CanonicalRole, TenantInviteRecord } from './TenantInviteService';

export type InvitePreviewStatus =
  | 'valid'
  | 'missing'
  | 'invalid'
  | 'expired'
  | 'revoked'
  | 'exhausted';

export interface InvitePreviewResponse {
  valid: boolean;
  status: InvitePreviewStatus;
  code?: string;
  tenantName?: string;
  role?: CanonicalRole;
  customRoleName?: string | null;
  emailHint?: string | null;
  expiresAt?: string;
  error?: string;
}

/**
 * Masks an email address for unauthenticated display (e.g. "alice.smith@acme.co.za" -> "a***h@acme.co.za").
 * Returns null if the input is empty or not a valid email shape.
 */
export function maskEmailHint(email?: string | null): string | null {
  if (!email || typeof email !== 'string') return null;
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return null;

  const localPart = trimmed.slice(0, atIndex);
  const domainPart = trimmed.slice(atIndex + 1);
  if (!domainPart || domainPart.includes('@')) return null;

  if (localPart.length <= 1) {
    return `${localPart[0]}***@${domainPart}`;
  }
  if (localPart.length === 2) {
    return `${localPart[0]}***@${domainPart}`;
  }
  return `${localPart[0]}***${localPart[localPart.length - 1]}@${domainPart}`;
}

/**
 * Returns true if and only if tenantId matches one of the deterministic single-owner
 * personal workspace IDs provisioned for the exact given uid.
 */
export function isPersonalTenantIdForUser(
  tenantId: string | null | undefined,
  uid: string | null | undefined,
): boolean {
  if (!tenantId || !uid) return false;
  const cleanTenant = tenantId.trim();
  const cleanUid = uid.trim();
  if (!cleanTenant || !cleanUid) return false;
  return cleanTenant === `personal_${cleanUid}` || cleanTenant === `tenant_personal_${cleanUid}`;
}

/**
 * Server-side eligibility check for upgrading a user's existing personal workspace
 * into an invited organization workspace.
 *
 * Strictly enforces:
 *   1. existingTenantId matches personal_{uid} or tenant_personal_{uid} for this exact uid
 *   2. Firestore tenant document exists and has workspaceType === 'personal'
 *   3. Owner fields (ownerId / ownerUid), when present, match this exact uid
 *   4. Seat counts (currentUsers / maxUsers), when numeric, confirm single-owner (<= 1)
 */
export function isEligiblePersonalWorkspaceUpgrade(
  uid: string,
  existingTenantId: string | null | undefined,
  tenantDoc: Record<string, unknown> | null | undefined,
): boolean {
  if (!isPersonalTenantIdForUser(existingTenantId, uid)) {
    return false;
  }
  if (!tenantDoc || typeof tenantDoc !== 'object') {
    return false;
  }
  if (tenantDoc.workspaceType !== 'personal') {
    return false;
  }
  if (typeof tenantDoc.ownerId === 'string' && tenantDoc.ownerId !== uid) {
    return false;
  }
  if (typeof tenantDoc.ownerUid === 'string' && tenantDoc.ownerUid !== uid) {
    return false;
  }
  if (typeof tenantDoc.currentUsers === 'number' && tenantDoc.currentUsers > 1) {
    return false;
  }
  if (typeof tenantDoc.maxUsers === 'number' && tenantDoc.maxUsers > 1) {
    return false;
  }
  return true;
}

/**
 * Builds a minimal, sanitized preview payload for GET /api/invite/preview.
 * Never exposes tenantId, claimedBy, createdByUid, or raw email addresses.
 */
export function buildInvitePreviewResponse(
  invite: TenantInviteRecord | null,
  nowMs: number = Date.now(),
): { httpStatus: number; body: InvitePreviewResponse } {
  if (!invite) {
    return {
      httpStatus: 404,
      body: {
        valid: false,
        status: 'invalid',
        code: 'INVITE_NOT_FOUND',
        error: 'This invitation link is invalid or could not be found.',
      },
    };
  }

  const tenantName =
    typeof invite.tenantName === 'string' && invite.tenantName.trim()
      ? invite.tenantName.trim()
      : 'Organization Workspace';

  if (invite.revokedAt) {
    return {
      httpStatus: 410,
      body: {
        valid: false,
        status: 'revoked',
        code: 'INVITE_EXPIRED_OR_REVOKED',
        tenantName,
        error: 'This invitation has been revoked by an administrator.',
      },
    };
  }

  if (invite.expiresAt && Number.isFinite(Date.parse(invite.expiresAt)) && Date.parse(invite.expiresAt) <= nowMs) {
    return {
      httpStatus: 410,
      body: {
        valid: false,
        status: 'expired',
        code: 'INVITE_EXPIRED_OR_REVOKED',
        tenantName,
        error: 'This invitation link has expired.',
      },
    };
  }

  const effectiveUsedCount =
    typeof invite.usedCount === 'number'
      ? invite.usedCount
      : ((invite as unknown as { claimsCount?: number }).claimsCount ?? 0);
  const effectiveMaxUses =
    typeof invite.maxUses === 'number'
      ? invite.maxUses
      : ((invite as unknown as { maxClaims?: number }).maxClaims ?? 1);

  if (effectiveUsedCount >= effectiveMaxUses || !invite.active) {
    return {
      httpStatus: 409,
      body: {
        valid: false,
        status: 'exhausted',
        code: 'INVITE_EXHAUSTED',
        tenantName,
        error: 'This invitation has already been used.',
      },
    };
  }

  return {
    httpStatus: 200,
    body: {
      valid: true,
      status: 'valid',
      tenantName,
      role: invite.role,
      ...(invite.customRoleName ? { customRoleName: invite.customRoleName } : {}),
      emailHint: maskEmailHint(invite.targetEmail || invite.email),
      expiresAt: invite.expiresAt,
    },
  };
}
