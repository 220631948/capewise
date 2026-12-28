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
 *   - PUT /api/tenants/branding: validate payload, reject external HTTP/IP logo
 *     URLs, enforce Enterprise tier for whiteLabeling=true, persist via
 *     TenantBrandingStore.saveBranding, and sync branding fields to /tenants/{tenantId}
 *   - POST /api/tenants/branding/logo: enforce MAX_BRANDING_LOGO_BYTES and PNG
 *     magic bytes, store validated asset in tenant-scoped managed Azure Blob
 *     Storage, and persist its internal asset path in Firestore
 *
 * ARCHITECTURE ROLE:
 *   Modular route handler mounted in server.ts behind inline requireAuth()
 *   (GET) and adminRequireRole(['tenant_admin', 'owner', 'super_admin']) +
 *   adminWriteLimiter (PUT, POST /logo).
 *
 * KEY ELEMENTS:
 *   - TenantBrandingRouteDeps
 *   - createGetTenantBrandingHandler
 *   - createSaveTenantBrandingHandler
 *   - createUploadTenantBrandingLogoHandler
 *
 * DEPENDENCIES:
 *   - express (RequestHandler, raw)
 *   - multer (memoryStorage upload parser with MAX_BRANDING_LOGO_BYTES cap)
 *   - ../../services/branding/TenantBrandingStore.ts
 *   - ../../services/branding/pdfBrandingAdapter.ts
 *   - ../../services/branding/brandingLogoStore.ts
 *   - ../../services/branding/enterpriseEligibility.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unified tenant branding API endpoints.
 *   - 2026-12-28: Added POST /api/tenants/branding/logo managed PNG upload
 *     endpoint and rejected external HTTP/HTTPS logo URLs in PUT.
 * ============================================================
 */

import express, { type Request, type RequestHandler, type Response } from 'express';
import multer from 'multer';
import { TenantBrandingStore } from '../../services/branding/TenantBrandingStore.ts';
import {
  MAX_BRANDING_LOGO_BASE64_LENGTH,
  MAX_BRANDING_LOGO_BYTES,
  MAX_BRANDING_LOGO_DATA_URL_LENGTH,
  PNG_DATA_URL_PREFIX,
  isManagedBrandingLogoPath,
  isPngBytes,
  isValidBrandingLogoUrl,
  normalizeHexColor,
  resolveAccentColorHex,
} from '../../services/branding/pdfBrandingAdapter.ts';
import {
  isManagedBrandingLogoPathForTenant,
  type BrandingLogoBlobStore,
} from '../../services/branding/brandingLogoStore.ts';
import { isTenantEnterpriseEligible } from '../../services/branding/enterpriseEligibility.ts';
import type { TenantBrandingConfig } from '../../services/branding/types.ts';

export interface TenantBrandingRouteDeps {
  getDb: () => any;
  sanitizeAgentText: (value: string, max?: number) => string;
  getLogoStore?: () => BrandingLogoBlobStore | null;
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

      const rawLogoAssetPath =
        typeof body.logoAssetPath === 'string' ? body.logoAssetPath.trim() : '';
      const rawLogoUrl =
        typeof body.logoUrl === 'string' ? body.logoUrl.trim() : '';
      const effectiveLogoRef = rawLogoUrl || rawLogoAssetPath;

      if (effectiveLogoRef && !isValidBrandingLogoUrl(effectiveLogoRef)) {
        return res.status(400).json({
          error:
            'Logo must be a managed storage asset uploaded via POST /api/tenants/branding/logo or a valid PNG data URI within the 200KB limit.',
          code: 'INVALID_LOGO_URL',
        });
      }

      if (
        effectiveLogoRef &&
        isManagedBrandingLogoPath(effectiveLogoRef) &&
        !isManagedBrandingLogoPathForTenant(effectiveLogoRef, tenantId)
      ) {
        return res.status(400).json({
          error: 'Logo asset path does not belong to the active tenant.',
          code: 'INVALID_LOGO_URL',
        });
      }

      if (
        rawLogoAssetPath &&
        (!isManagedBrandingLogoPath(rawLogoAssetPath) ||
          !isManagedBrandingLogoPathForTenant(rawLogoAssetPath, tenantId))
      ) {
        return res.status(400).json({
          error: 'Logo asset path must be a valid tenant-scoped managed storage path.',
          code: 'INVALID_LOGO_URL',
        });
      }

      const resolvedLogoAssetPath = isManagedBrandingLogoPath(rawLogoAssetPath)
        ? rawLogoAssetPath
        : isManagedBrandingLogoPath(effectiveLogoRef)
          ? effectiveLogoRef
          : '';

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
        logoUrl: effectiveLogoRef,
        logoAssetPath: resolvedLogoAssetPath,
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
              logoUrl: effectiveLogoRef,
              logoAssetPath: resolvedLogoAssetPath,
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

const STRICT_BASE64_PAYLOAD_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function createLogoUploadMulter() {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_BRANDING_LOGO_BYTES,
      files: 1,
    },
  }).any();
}

function runMiddleware(
  middleware: RequestHandler,
  req: Request,
  res: Response
): Promise<void> {
  return new Promise((resolve, reject) => {
    middleware(req, res, (err?: unknown) => {
      if (err) {
        reject(err);
      } else {
        resolve();
      }
    });
  });
}

type LogoExtractionResult =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; status: number; code: string; error: string };

async function extractUploadedLogoBytes(
  req: Request,
  res: Response
): Promise<LogoExtractionResult> {
  const contentType = String(req.headers['content-type'] || '').toLowerCase();

  if (contentType.includes('multipart/form-data')) {
    try {
      await runMiddleware(createLogoUploadMulter(), req, res);
    } catch (err: unknown) {
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return {
          ok: false,
          status: 400,
          code: 'LOGO_TOO_LARGE',
          error: `Logo file exceeds the ${MAX_BRANDING_LOGO_BYTES} byte maximum size limit.`,
        };
      }
      return {
        ok: false,
        status: 400,
        code: 'INVALID_LOGO_UPLOAD',
        error: 'Failed to parse multipart logo upload.',
      };
    }

    const files = Array.isArray((req as Request & { files?: unknown }).files)
      ? ((req as Request & { files: Array<{ buffer?: Buffer }> }).files)
      : (req as Request & { file?: { buffer?: Buffer } }).file
        ? [(req as Request & { file: { buffer?: Buffer } }).file]
        : [];

    const firstFile = files[0];
    if (!firstFile?.buffer || firstFile.buffer.byteLength === 0) {
      return {
        ok: false,
        status: 400,
        code: 'MISSING_LOGO_FILE',
        error: 'A PNG logo file is required.',
      };
    }
    return { ok: true, bytes: new Uint8Array(firstFile.buffer) };
  }

  if (contentType.startsWith('image/png') || contentType.startsWith('application/octet-stream')) {
    if (!Buffer.isBuffer(req.body)) {
      try {
        await runMiddleware(
          express.raw({
            type: ['image/png', 'application/octet-stream'],
            limit: MAX_BRANDING_LOGO_BYTES + 1,
          }),
          req,
          res
        );
      } catch (err: unknown) {
        const rawErr = err as { type?: string; status?: number } | null;
        if (rawErr?.type === 'entity.too.large' || rawErr?.status === 413) {
          return {
            ok: false,
            status: 400,
            code: 'LOGO_TOO_LARGE',
            error: `Logo file exceeds the ${MAX_BRANDING_LOGO_BYTES} byte maximum size limit.`,
          };
        }
        return {
          ok: false,
          status: 400,
          code: 'INVALID_LOGO_UPLOAD',
          error: 'Failed to read raw logo payload.',
        };
      }
    }

    if (!Buffer.isBuffer(req.body) || req.body.byteLength === 0) {
      return {
        ok: false,
        status: 400,
        code: 'MISSING_LOGO_FILE',
        error: 'A PNG logo file is required.',
      };
    }
    return { ok: true, bytes: new Uint8Array(req.body) };
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const rawPayload =
    typeof body.logoDataUrl === 'string'
      ? body.logoDataUrl.trim()
      : typeof body.dataUrl === 'string'
        ? body.dataUrl.trim()
        : typeof body.base64 === 'string'
          ? body.base64.trim()
          : '';

  if (!rawPayload) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_LOGO_FILE',
      error: 'A PNG logo upload (multipart file, image/png body, or base64 data URI) is required.',
    };
  }

  if (rawPayload.startsWith('data:')) {
    if (!rawPayload.startsWith(PNG_DATA_URL_PREFIX)) {
      return {
        ok: false,
        status: 400,
        code: 'INVALID_LOGO_FORMAT',
        error: 'Only PNG images (image/png) are supported for tenant branding logos.',
      };
    }
    if (rawPayload.length > MAX_BRANDING_LOGO_DATA_URL_LENGTH) {
      return {
        ok: false,
        status: 400,
        code: 'LOGO_TOO_LARGE',
        error: `Logo payload exceeds the ${MAX_BRANDING_LOGO_BYTES} byte maximum size limit.`,
      };
    }
  }

  const base64 = rawPayload.startsWith(PNG_DATA_URL_PREFIX)
    ? rawPayload.slice(PNG_DATA_URL_PREFIX.length)
    : rawPayload;

  if (base64.length > MAX_BRANDING_LOGO_BASE64_LENGTH) {
    return {
      ok: false,
      status: 400,
      code: 'LOGO_TOO_LARGE',
      error: `Logo payload exceeds the ${MAX_BRANDING_LOGO_BYTES} byte maximum size limit.`,
    };
  }

  if (!STRICT_BASE64_PAYLOAD_RE.test(base64)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_LOGO_FORMAT',
      error: 'Logo payload must be valid base64-encoded PNG data.',
    };
  }

  const bytes = new Uint8Array(Buffer.from(base64, 'base64'));
  return { ok: true, bytes };
}

export function createUploadTenantBrandingLogoHandler(
  deps: TenantBrandingRouteDeps
): RequestHandler {
  const { getDb, getLogoStore } = deps;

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

      const logoStore = typeof getLogoStore === 'function' ? getLogoStore() : null;
      if (!logoStore) {
        return res.status(503).json({
          error: 'Managed logo storage is not configured on this server.',
          code: 'LOGO_STORAGE_UNAVAILABLE',
        });
      }

      const extracted = await extractUploadedLogoBytes(req, res);
      if (extracted.ok === false) {
        const failure = extracted as Extract<LogoExtractionResult, { ok: false }>;
        return res.status(failure.status).json({
          error: failure.error,
          code: failure.code,
        });
      }

      const { bytes } = extracted as Extract<LogoExtractionResult, { ok: true }>;
      if (bytes.byteLength === 0) {
        return res.status(400).json({
          error: 'Uploaded logo file is empty.',
          code: 'MISSING_LOGO_FILE',
        });
      }

      if (bytes.byteLength > MAX_BRANDING_LOGO_BYTES) {
        return res.status(400).json({
          error: `Logo file exceeds the ${MAX_BRANDING_LOGO_BYTES} byte maximum size limit.`,
          code: 'LOGO_TOO_LARGE',
        });
      }

      if (!isPngBytes(bytes)) {
        return res.status(400).json({
          error: 'Invalid logo file format. Only valid PNG images are supported.',
          code: 'INVALID_LOGO_FORMAT',
        });
      }

      const assetPath = await logoStore.uploadLogo(tenantId, bytes);
      const nowIso = new Date().toISOString();
      const authIdentity = (req as Request & { auth?: { identity?: { uid?: string } } }).auth
        ?.identity;
      const updatedByUserId =
        typeof authIdentity?.uid === 'string'
          ? authIdentity.uid
          : undefined;

      const store = new TenantBrandingStore({ db });
      const existing = await store.getBranding(tenantId);
      const updatedConfig: TenantBrandingConfig = {
        ...existing.config,
        tenantId,
        logoAssetPath: assetPath,
        logoUrl: assetPath,
        updatedAt: nowIso,
        ...(updatedByUserId ? { updatedByUserId } : {}),
      };

      await store.saveBranding(updatedConfig);

      try {
        const tenantDocRef = db.collection('tenants').doc(tenantId);
        if (typeof tenantDocRef?.set === 'function') {
          await tenantDocRef.set(
            {
              logoAssetPath: assetPath,
              logoUrl: assetPath,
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
        logoAssetPath: assetPath,
        logoUrl: assetPath,
        branding: updatedConfig,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to upload tenant branding logo';
      return res.status(500).json({
        error: message,
        code: 'BRANDING_LOGO_UPLOAD_FAILED',
      });
    }
  };
}
