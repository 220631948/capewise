/**
 * ============================================================
 * FILE: src/services/branding/TenantBrandingStore.ts
 * PURPOSE:
 *   Firestore repository for Tenant White-Label Branding configuration.
 *   Stored isolated under /tenants/{tenantId}/settings/branding.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';
import type { TenantBrandingConfig, BrandingResolvedColors } from './types.js';

export const DEFAULT_BRANDING_CONFIG: Omit<TenantBrandingConfig, 'tenantId' | 'updatedAt'> = {
  agencyName: 'CapeWise Urban Intelligence',
  primaryColorHex: '#0284c7', // Brand default primary cyan-blue
  secondaryColorHex: '#0f172a',
  customDisclaimer:
    'Statutory advisory notice: Evidence compiled via City of Cape Town statutory databases.',
};

export interface TenantBrandingResult {
  config: TenantBrandingConfig;
  isDefault: boolean;
}

export class TenantBrandingStore {
  private db: Firestore;

  constructor(deps: { db: Firestore }) {
    this.db = deps.db;
  }

  async getBranding(tenantId: string): Promise<TenantBrandingResult> {
    if (!tenantId) {
      return {
        config: {
          ...DEFAULT_BRANDING_CONFIG,
          tenantId: 'default-tenant',
          updatedAt: new Date().toISOString(),
        },
        isDefault: true,
      };
    }

    try {
      const docRef = this.db
        .collection('tenants')
        .doc(tenantId)
        .collection('settings')
        .doc('branding');
      const snap = await docRef.get();
      if (!snap.exists) {
        return {
          config: {
            ...DEFAULT_BRANDING_CONFIG,
            tenantId,
            updatedAt: new Date().toISOString(),
          },
          isDefault: true,
        };
      }
      return {
        config: snap.data() as TenantBrandingConfig,
        isDefault: false,
      };
    } catch {
      return {
        config: {
          ...DEFAULT_BRANDING_CONFIG,
          tenantId,
          updatedAt: new Date().toISOString(),
        },
        isDefault: true,
      };
    }
  }

  async saveBranding(config: TenantBrandingConfig): Promise<void> {
    const docRef = this.db
      .collection('tenants')
      .doc(config.tenantId)
      .collection('settings')
      .doc('branding');
    await docRef.set(
      {
        ...config,
        updatedAt: new Date().toISOString(),
      },
      { merge: true }
    );
  }

  static hexToRgbRatio(hex: string): BrandingResolvedColors {
    const cleanHex = hex.replace(/^#/, '');
    const num = parseInt(
      cleanHex.length === 3
        ? cleanHex
            .split('')
            .map((c) => c + c)
            .join('')
        : cleanHex,
      16
    );
    if (isNaN(num)) {
      return { r: 0.055, g: 0.596, b: 0.851 }; // default cyan-blue
    }
    const r = ((num >> 16) & 255) / 255;
    const g = ((num >> 8) & 255) / 255;
    const b = (num & 255) / 255;
    return { r, g, b };
  }
}
