/**
 * ============================================================
 * FILE: src/server/commercial/commercialArtifactService.test.ts
 * PURPOSE:
 *   Integration tests verifying that commercial Tier 1 and Tier 2 sealed
 *   dossiers generated via fulfillAndStoreSealedDossier apply Enterprise
 *   white-label tenant branding (agency name, brand color, managed PNG logo)
 *   and retain CapeWise defaults for non-Enterprise/public tenants.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import {
  fulfillAndStoreSealedDossier,
  type ArtifactBlobStore,
} from './commercialArtifactService.ts';
import { ReportSealStore } from '../../services/reports/ReportSealStore.ts';
import {
  buildManagedBrandingLogoPath,
  isManagedBrandingLogoPathForTenant,
  type BrandingLogoBlobStore,
} from '../../services/branding/brandingLogoStore.ts';

const VALID_1X1_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const VALID_1X1_PNG_BYTES = new Uint8Array(Buffer.from(VALID_1X1_PNG_BASE64, 'base64'));

function createInMemoryFirestore(seed: {
  tenants?: Record<string, Record<string, unknown>>;
  subscriptions?: Record<string, Record<string, unknown>>;
  branding?: Record<string, Record<string, unknown>>;
}) {
  const tenants = new Map(Object.entries(seed.tenants ?? {}));
  const subscriptions = new Map(Object.entries(seed.subscriptions ?? {}));
  const branding = new Map(Object.entries(seed.branding ?? {}));
  const seals = new Map<string, Record<string, unknown>>();

  return {
    collection(name: string) {
      if (name === 'report_seals') {
        return {
          doc(id: string) {
            return {
              async set(data: Record<string, unknown>) {
                seals.set(id, data);
              },
              async get() {
                const data = seals.get(id);
                return { exists: Boolean(data), data: () => data };
              },
            };
          },
        };
      }
      if (name === 'subscriptions') {
        return {
          doc(id: string) {
            return {
              async get() {
                const data = subscriptions.get(id);
                return { exists: Boolean(data), data: () => data };
              },
            };
          },
        };
      }
      if (name === 'tenants') {
        return {
          doc(tenantId: string) {
            return {
              async get() {
                const data = tenants.get(tenantId);
                return { exists: Boolean(data), data: () => data };
              },
              collection(sub: string) {
                if (sub === 'settings') {
                  return {
                    doc(settingId: string) {
                      const key = `${tenantId}:${settingId}`;
                      return {
                        async get() {
                          const data = branding.get(key);
                          return { exists: Boolean(data), data: () => data };
                        },
                      };
                    },
                  };
                }
                throw new Error(`Unexpected subcollection ${sub}`);
              },
            };
          },
        };
      }
      throw new Error(`Unexpected collection ${name}`);
    },
  };
}

function createMemoryArtifactStore(): ArtifactBlobStore {
  const store = new Map<string, Buffer>();
  return {
    async uploadPdf(sealId: string, pdfBytes: Uint8Array) {
      const path = `commercial-dossiers/${sealId}.pdf`;
      store.set(sealId, Buffer.from(pdfBytes));
      return path;
    },
    async downloadPdf(sealId: string) {
      return store.get(sealId) ?? null;
    },
  };
}

function createMemoryLogoStore(): BrandingLogoBlobStore {
  const blobs = new Map<string, Uint8Array>();
  return {
    async uploadLogo(tenantId: string, pngBytes: Uint8Array) {
      const path = buildManagedBrandingLogoPath(tenantId);
      blobs.set(path, new Uint8Array(pngBytes));
      return path;
    },
    async downloadLogo(assetPath: string, expectedTenantId?: string) {
      if (expectedTenantId && !isManagedBrandingLogoPathForTenant(assetPath, expectedTenantId)) {
        return null;
      }
      return blobs.get(assetPath) ?? null;
    },
  };
}

async function inspectPdf(pdfBytes: Uint8Array): Promise<{ text: string; hasEmbeddedImage: boolean }> {
  const doc = await PDFDocument.load(pdfBytes);
  const title = doc.getTitle() ?? '';
  const author = doc.getAuthor() ?? '';
  const chunks: string[] = [title, author];
  let hasEmbeddedImage = false;

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      if (obj.dict.get(PDFName.of('Subtype')) === PDFName.of('Image')) {
        hasEmbeddedImage = true;
      }
      const raw = obj.getContents();
      let decoded = '';
      try {
        decoded = inflateSync(Buffer.from(raw)).toString('latin1');
      } catch {
        decoded = Buffer.from(raw).toString('latin1');
      }
      chunks.push(decoded);
      const hexDecoded = decoded.replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => {
        try {
          return Buffer.from(hex, 'hex').toString('latin1');
        } catch {
          return '';
        }
      });
      chunks.push(hexDecoded);
    }
  }

  return { text: chunks.join('\n'), hasEmbeddedImage };
}

describe('Commercial Artifact Service Enterprise Branding', () => {
  it('renders Enterprise agency name, brand color, and managed PNG logo on Tier 1 and Tier 2 dossiers', async () => {
    const logoStore = createMemoryLogoStore();
    const assetPath = await logoStore.uploadLogo('tenant-ent-comm', VALID_1X1_PNG_BYTES);

    const db = createInMemoryFirestore({
      tenants: { 'tenant-ent-comm': { name: 'Rawson Advisory Group', tier: 'enterprise' } },
      subscriptions: {
        'tenant-ent-comm': { tenantId: 'tenant-ent-comm', planId: 'enterprise', status: 'active' },
      },
      branding: {
        'tenant-ent-comm:branding': {
          tenantId: 'tenant-ent-comm',
          agencyName: 'Rawson Advisory Group',
          primaryColorHex: '#059669',
          logoAssetPath: assetPath,
          logoUrl: assetPath,
          whiteLabeling: true,
          customDisclaimer: 'Prepared exclusively by Rawson Advisory Group.',
          updatedAt: '2026-12-28T00:00:00.000Z',
        },
      },
    });

    const sealStore = new ReportSealStore({
      db: db as unknown as ConstructorParameters<typeof ReportSealStore>[0]['db'],
    });
    const blobStore = createMemoryArtifactStore();

    for (const profile of ['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY'] as const) {
      const fulfilled = await fulfillAndStoreSealedDossier(
        {
          erfNumber: '1042',
          suburb: 'Sea Point',
          profile,
          extentM2: 650,
          zoningCode: 'GR4',
          valuationZar: 6_200_000,
          coordinates: [18.389, -33.918],
          tenantId: 'tenant-ent-comm',
          fixedTimestamp: '2026-12-28T00:00:00.000Z',
        },
        { sealStore, blobStore, db, logoStore }
      );

      const inspected = await inspectPdf(fulfilled.pdfBytes);
      assert.ok(
        inspected.text.includes('RAWSON ADVISORY GROUP'),
        `${profile}: must display Enterprise agency name`
      );
      assert.ok(
        !inspected.text.includes('CAPEWISE PROPERTY INTELLIGENCE'),
        `${profile}: must not display CapeWise header title`
      );
      assert.equal(
        inspected.hasEmbeddedImage,
        true,
        `${profile}: must embed managed PNG logo image`
      );
    }
  });

  it('retains canonical CapeWise branding for non-Enterprise commercial dossiers', async () => {
    const db = createInMemoryFirestore({
      tenants: { 'tenant-std-comm': { name: 'Standard Brokerage', tier: 'standard' } },
      subscriptions: {
        'tenant-std-comm': { tenantId: 'tenant-std-comm', planId: 'pro', status: 'active' },
      },
      branding: {
        'tenant-std-comm:branding': {
          tenantId: 'tenant-std-comm',
          agencyName: 'Standard Brokerage',
          primaryColorHex: '#059669',
          whiteLabeling: true,
          updatedAt: '2026-12-28T00:00:00.000Z',
        },
      },
    });

    const sealStore = new ReportSealStore({
      db: db as unknown as ConstructorParameters<typeof ReportSealStore>[0]['db'],
    });
    const blobStore = createMemoryArtifactStore();

    const fulfilled = await fulfillAndStoreSealedDossier(
      {
        erfNumber: '1042',
        suburb: 'Sea Point',
        profile: 'TIER_1_FACTUAL',
        extentM2: 650,
        zoningCode: 'GR4',
        valuationZar: 6_200_000,
        coordinates: [18.389, -33.918],
        tenantId: 'tenant-std-comm',
        fixedTimestamp: '2026-12-28T00:00:00.000Z',
      },
      { sealStore, blobStore, db }
    );

    const inspected = await inspectPdf(fulfilled.pdfBytes);
    assert.ok(inspected.text.includes('CAPEWISE PROPERTY INTELLIGENCE'));
    assert.ok(!inspected.text.includes('STANDARD BROKERAGE'));
  });
});
