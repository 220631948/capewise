/**
 * ============================================================
 * FILE: src/services/branding/brandingLogoStore.ts
 * PURPOSE:
 *   Server-side managed Azure Blob Storage adapter for validated tenant
 *   white-label PNG logos with strict tenant-scoped asset paths, PNG
 *   signature verification, and byte-size enforcement.
 *
 * RESPONSIBILITIES:
 *   - Generate server-side, tenant-scoped blob paths under branding-logos/{tenantId}/{id}.png
 *   - Validate PNG magic bytes and MAX_BRANDING_LOGO_BYTES on upload and download
 *   - Prevent path traversal and cross-tenant logo reads via strict path scoping
 *   - Dynamically load @azure/storage-blob only on server-side execution
 *
 * ARCHITECTURE ROLE:
 *   Server-only storage layer consumed by tenantBrandingRoutes.ts,
 *   enterpriseEligibility.ts, and commercialArtifactService.ts.
 *
 * KEY ELEMENTS:
 *   - BrandingLogoBlobStore, AzureBrandingLogoBlobStore
 *   - sanitizeBrandingTenantSegment, buildManagedBrandingLogoPath
 *   - isManagedBrandingLogoPathForTenant
 *
 * DEPENDENCIES:
 *   - node:crypto (randomUUID)
 *   - @azure/storage-blob (loaded dynamically)
 *   - ./pdfBrandingAdapter.js (MAX_BRANDING_LOGO_BYTES, isManagedBrandingLogoPath, isPngBytes)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created managed tenant logo storage adapter to eliminate SSRF.
 * ============================================================
 */

import { randomUUID } from 'node:crypto';
import {
  MAX_BRANDING_LOGO_BYTES,
  isManagedBrandingLogoPath,
  isPngBytes,
} from './pdfBrandingAdapter.js';

export interface BrandingLogoBlobStore {
  uploadLogo(tenantId: string, pngBytes: Uint8Array): Promise<string>;
  downloadLogo(assetPath: string, expectedTenantId?: string): Promise<Uint8Array | null>;
}

export interface AzureBrandingLogoStoreConfig {
  connectionString: string;
  container: string;
}

export function sanitizeBrandingTenantSegment(tenantId: string): string {
  const cleaned = String(tenantId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (!cleaned || cleaned.length > 128) {
    throw new Error('Invalid tenantId for branding logo storage path');
  }
  return cleaned;
}

export function buildManagedBrandingLogoPath(tenantId: string, assetId?: string): string {
  const safeTenant = sanitizeBrandingTenantSegment(tenantId);
  const rawAssetId = (assetId ?? `logo-${randomUUID()}`)
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '');
  if (!rawAssetId || rawAssetId.length > 128) {
    throw new Error('Invalid assetId for branding logo storage path');
  }
  return `branding-logos/${safeTenant}/${rawAssetId}.png`;
}

export function isManagedBrandingLogoPathForTenant(
  assetPath: string | null | undefined,
  tenantId: string | null | undefined
): boolean {
  if (!isManagedBrandingLogoPath(assetPath) || !tenantId) {
    return false;
  }
  try {
    const safeTenant = sanitizeBrandingTenantSegment(tenantId);
    return assetPath.startsWith(`branding-logos/${safeTenant}/`);
  } catch {
    return false;
  }
}

export class AzureBrandingLogoBlobStore implements BrandingLogoBlobStore {
  constructor(private config: AzureBrandingLogoStoreConfig) {}

  private async getContainerClient() {
    const sdk = await import('@azure/storage-blob');
    const service = sdk.BlobServiceClient.fromConnectionString(this.config.connectionString);
    return service.getContainerClient(this.config.container);
  }

  async uploadLogo(tenantId: string, pngBytes: Uint8Array): Promise<string> {
    if (!pngBytes || pngBytes.byteLength === 0 || pngBytes.byteLength > MAX_BRANDING_LOGO_BYTES) {
      throw new Error(`Logo must be between 1 and ${MAX_BRANDING_LOGO_BYTES} bytes.`);
    }
    if (!isPngBytes(pngBytes)) {
      throw new Error('Logo payload must be a valid PNG image.');
    }

    const assetPath = buildManagedBrandingLogoPath(tenantId);
    const containerClient = await this.getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(assetPath);
    const buffer = Buffer.from(pngBytes);

    await blockBlobClient.uploadData(buffer, {
      blobHTTPHeaders: {
        blobContentType: 'image/png',
        blobCacheControl: 'private, max-age=3600',
      },
      metadata: {
        tenantid: sanitizeBrandingTenantSegment(tenantId),
        assettype: 'branding-logo',
      },
    });

    return assetPath;
  }

  async downloadLogo(assetPath: string, expectedTenantId?: string): Promise<Uint8Array | null> {
    if (!isManagedBrandingLogoPath(assetPath)) {
      return null;
    }
    if (expectedTenantId && !isManagedBrandingLogoPathForTenant(assetPath, expectedTenantId)) {
      return null;
    }

    const containerClient = await this.getContainerClient();
    const blockBlobClient = containerClient.getBlockBlobClient(assetPath);
    const exists = await blockBlobClient.exists();
    if (!exists) {
      return null;
    }

    const properties = await blockBlobClient.getProperties();
    if (
      typeof properties.contentLength === 'number' &&
      properties.contentLength > MAX_BRANDING_LOGO_BYTES
    ) {
      return null;
    }

    const buffer = await blockBlobClient.downloadToBuffer(0, MAX_BRANDING_LOGO_BYTES + 1);
    const bytes = new Uint8Array(buffer);
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BRANDING_LOGO_BYTES || !isPngBytes(bytes)) {
      return null;
    }
    return bytes;
  }
}
