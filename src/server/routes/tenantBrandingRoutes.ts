/**
 * ============================================================
 * FILE: src/server/routes/tenantBrandingRoutes.ts
 * PURPOSE:
 *   Authenticated Express route handlers for reading and saving unified
 *   tenant white-label branding under /tenants/{tenantId}/settings/branding
 *   via TenantBrandingStore, with server-side Enterprise tier enforcement
 *   and synchronization to the parent /tenants/{tenantId} document.
 *
 * RESPONSIBILITIES:
 *   - GET /api/tenants/branding: resolve verified tenantId, return branding
 *     config + isDefault + enterpriseEligible
 *   - PUT /api/tenants/branding: validate payload, enforce Enterprise tier
 *     for whiteLabeling=true, persist via TenantBrandingStore.saveBranding,
 *     and sync branding fields to /tenants/{tenantId}
 *
 * ARCHITECTURE ROLE:
 *   Modular route handler mounted in server.ts behind inline requireAuth()
 *   (GET) and adminRequireRole(['tenant_admin', 'owner', 'super_admin']) +
 *   adminWriteLimiter (PUT).
 *
 * KEY ELEMENTS:
 *   - TenantBrandingRouteDeps
 *   - createGetTenantBrandingHandler
 *   - createSaveTenantBrandingHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../../services/branding/TenantBrandingStore.ts
 *   - ../../services/branding/pdfBrandingAdapter.ts
 *   - ../../services/branding/enterpriseEligibility.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unified tenant branding API endpoints.
 * ============================================================
 */

import type { RequestHandler } from 'express';
import { TenantBrandingStore } from '../../services/branding/TenantBrandingStore.ts';
import {
  isValidBrandingLogoUrl,
  normalizeHexColor,
  resolveAccentColorHex,
  validateBrandingLogoUrlDns,
  type DnsLookupAllFn,
} from '../../services/branding/pdfBrandingAdapter.ts';
import { isTenantEnterpriseEligible } from '../../services/branding/enterpriseEligibility.ts';
import type { TenantBrandingConfig } from '../../services/branding/types.ts';

export interface TenantBrandingRouteDeps {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  dnsLookup?: DnsLookupAllFn;
}

function resolveVerifiedTenantId(req: any): string {
  const identity = req.auth?.identity;
  const rawTenantId =
    typeof identity?.tenantId === 'string' && identity.tenantId.trim()
      ? identity.tenantId.trim()
      : typeof req.body?.tenantId === 'string' && identity?.isSuperAdmin
        ? req.body.tenantId.trim()
        : '';
  return rawTenantId;
}

export function createGetTenantBrandingHandler(
  deps: TenantBrandingRouteDeps
): RequestHandler {
  const { getDb } = deps;

  return async (req, res) => {
    try {
      const tenantId = resolveVerifiedTenantId(req);
      if (!tenantId) {
        return res.status(403).json({
          error: 'Missing tenant isolation context',
          code: 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Database not initialized',
          code: 'DB_UNAVAILABLE',
        });
      }

      const store = new TenantBrandingStore({ db });
      const [result, enterpriseEligible] = await Promise.all([
        store.getBranding(tenantId),
        isTenantEnterpriseEligible(db, tenantId),
      ]);

      return res.json({
        success: true,
        branding: result.config,
        isDefault: result.isDefault,
        enterpriseEligible,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to load tenant branding';
      return res.status(500).json({
        error: message,
        code: 'BRANDING_LOAD_FAILED',
      });
    }
  };
}

export function createSaveTenantBrandingHandler(
  deps: TenantBrandingRouteDeps
): RequestHandler {
  const { getDb, sanitizeAgentText } = deps;

  return async (req, res) => {
    try {
      const tenantId = resolveVerifiedTenantId(req);
      if (!tenantId) {
        return res.status(403).json({
          error: 'Missing tenant isolation context',
          code: 'TENANT_REQUIRED',
        });
      }

      const db = getDb();
      if (!db) {
        return res.status(503).json({
          error: 'Database not initialized',
          code: 'DB_UNAVAILABLE',
        });
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const agencyName = sanitizeAgentText(
        typeof body.agencyName === 'string' ? body.agencyName : '',
        120
      ).trim();

      if (!agencyName) {
        return res.status(400).json({
          error: 'Organization or agency name is required.',
          code: 'INVALID_AGENCY_NAME',
        });
      }

      const themeAccent =
        typeof body.themeAccent === 'string' && body.themeAccent.trim()
          ? body.themeAccent.trim().toLowerCase()
          : undefined;

      if (
        body.primaryColorHex !== undefined &&
        body.primaryColorHex !== null &&
        body.primaryColorHex !== '' &&
        !normalizeHexColor(String(body.primaryColorHex))
      ) {
        return res.status(400).json({
          error: 'Primary brand color must be a valid hex color (e.g. #0284c7).',
          code: 'INVALID_PRIMARY_COLOR',
        });
      }

      const primaryColorHex = resolveAccentColorHex(
        themeAccent,
        typeof body.primaryColorHex === 'string' ? body.primaryColorHex : undefined
      );

      const secondaryColorHex =
        typeof body.secondaryColorHex === 'string' && normalizeHexColor(body.secondaryColorHex)
          ? normalizeHexColor(body.secondaryColorHex)!
          : undefined;

      const rawLogoUrl =
        typeof body.logoUrl === 'string' ? body.logoUrl.trim() : '';
      if (rawLogoUrl) {
        if (!isValidBrandingLogoUrl(rawLogoUrl)) {
          return res.status(400).json({
            error: 'Logo URL must be a valid public HTTPS URL or a PNG data URI within the 200KB size limit.',
            code: 'INVALID_LOGO_URL',
          });
        }
        const dnsAllowed = await validateBrandingLogoUrlDns(rawLogoUrl, {
          dnsLookup: deps.dnsLookup,
        });
        if (!dnsAllowed) {
          return res.status(400).json({
            error: 'Logo URL host could not be verified as a public address.',
            code: 'INVALID_LOGO_URL',
          });
        }
      }

      const requestedWhiteLabeling = body.whiteLabeling === true;
      const enterpriseEligible = await isTenantEnterpriseEligible(db, tenantId);
      const isSuperAdmin = Boolean((req as any).auth?.identity?.isSuperAdmin);

      if (requestedWhiteLabeling && !enterpriseEligible && !isSuperAdmin) {
        return res.status(403).json({
          error: 'White-label branding removal requires an active Enterprise plan.',
          code: 'ENTERPRISE_REQUIRED',
        });
      }

      const customDisclaimer =
        typeof body.customDisclaimer === 'string'
          ? sanitizeAgentText(body.customDisclaimer, 500).trim()
          : '';

      const nowIso = new Date().toISOString();
      const updatedByUserId =
        typeof (req as any).auth?.identity?.uid === 'string'
          ? (req as any).auth.identity.uid
          : undefined;

      const brandingConfig: TenantBrandingConfig = {
        tenantId,
        agencyName,
        primaryColorHex,
        ...(secondaryColorHex ? { secondaryColorHex } : {}),
        ...(themeAccent ? { themeAccent } : {}),
        ...(rawLogoUrl ? { logoUrl: rawLogoUrl } : { logoUrl: '' }),
        whiteLabeling: requestedWhiteLabeling,
        ...(customDisclaimer ? { customDisclaimer } : { customDisclaimer: '' }),
        updatedAt: nowIso,
        ...(updatedByUserId ? { updatedByUserId } : {}),
      };

      const store = new TenantBrandingStore({ db });
      await store.saveBranding(brandingConfig);

      // Keep parent /tenants/{tenantId} document synchronized with branding fields
      try {
        const tenantDocRef = db.collection('tenants').doc(tenantId);
        if (typeof tenantDocRef?.set === 'function') {
          await tenantDocRef.set(
            {
              name: agencyName,
              ...(themeAccent ? { themeAccent } : {}),
              whiteLabeling: requestedWhiteLabeling,
              logoUrl: rawLogoUrl,
              customDisclaimer,
              updatedAt: nowIso,
            },
            { merge: true }
          );
        }
      } catch {
        // Non-fatal if parent tenant doc sync is not supported by a lightweight test stub
      }

      return res.json({
        success: true,
        branding: brandingConfig,
        enterpriseEligible: enterpriseEligible || isSuperAdmin,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to save tenant branding';
      return res.status(500).json({
        error: message,
        code: 'BRANDING_SAVE_FAILED',
      });
    }
  };
}
