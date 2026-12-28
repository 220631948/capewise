/**
 * ============================================================
 * FILE: scripts/report-sealing-gateway.test.ts
 * PURPOSE:
 *   Unit and architecture contract tests for ReportSealingGateway:
 *   - Atomic canonicalJson / id / shortCode / pdfBinarySha256 computation
 *   - Explicit dossierProfile persistence (TIER_1_FACTUAL vs TIER_2_FEASIBILITY)
 *   - Write-once immutability enforcement (SealAlreadyExistsError)
 *   - Single-writer architectural invariant (only ReportSealingGateway calls saveSeal)
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

import {
  ReportSealingGateway,
  sealAndPersistReport,
} from '../src/services/reports/ReportSealingGateway.ts';
import {
  ReportSealStore,
  SealAlreadyExistsError,
} from '../src/services/reports/ReportSealStore.ts';
import { buildDossierPdfFromPayload } from '../src/services/dossierPdfService.ts';
import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService.ts';
import type { CanonicalSealPayload } from '../src/services/reports/types.ts';

function createInMemoryFirestore() {
  const store = new Map<string, Record<string, unknown>>();
  return {
    store,
    collection: (collName: string) => ({
      doc: (docId: string) => {
        const key = `${collName}/${docId}`;
        return {
          create: async (data: Record<string, unknown>) => {
            if (store.has(key)) {
              const err = new Error('ALREADY_EXISTS') as Error & { code: number };
              err.code = 6;
              throw err;
            }
            store.set(key, { ...data });
          },
          get: async () => ({
            exists: store.has(key),
            data: () => store.get(key) || null,
          }),
          set: async (data: Record<string, unknown>) => {
            store.set(key, { ...data });
          },
        };
      },
      where: (field: string, _op: string, val: unknown) => ({
        limit: (n: number) => ({
          get: async () => {
            const matches: Array<{ id: string; data: () => Record<string, unknown> }> = [];
            for (const [key, doc] of store.entries()) {
              if (key.startsWith(`${collName}/`) && doc[field] === val) {
                matches.push({
                  id: key.replace(`${collName}/`, ''),
                  data: () => doc,
                });
                if (matches.length >= n) break;
              }
            }
            return { docs: matches, empty: matches.length === 0 };
          },
        }),
      }),
    }),
  };
}

const SAMPLE_PAYLOAD: CanonicalSealPayload = {
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  valuationZar: 9500000,
  monthlyRatesZar: 5127,
  zoningCode: 'SR1',
  coordinates: [18.377, -33.951],
  generatedAt: '2026-12-28T10:00:00.000Z',
  tenantId: 'tenant-gateway-test',
};

test('ReportSealingGateway: atomically computes canonicalJson, sealId, shortCode, pdfBinarySha256, and dossierProfile', async () => {
  const fakeDb = createInMemoryFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });
  const gateway = new ReportSealingGateway({ sealStore });

  const baseDossier = await FeasibilityDossierService.generateDossier(
    {
      id: 'C01600070000102900000',
      erfNumber: '1029',
      suburb: 'Camps Bay',
      allotmentArea: 'Camps Bay',
      areaSqm: 950,
      zoning: 'SR1',
      lastValuation: 9500000,
      center: { lng: 18.377, lat: -33.951 },
    },
    { profile: 'TIER_1_FACTUAL', fixedTimestamp: SAMPLE_PAYLOAD.generatedAt }
  );

  const result = await gateway.sealAndPersist({
    canonicalPayload: SAMPLE_PAYLOAD,
    parcelId: 'C01600070000102900000',
    reportType: 'feasibility_dossier',
    dossierProfile: 'TIER_1_FACTUAL',
    generatedByUserId: 'uid-tester-1',
    renderPdf: async ({ sealId, shortCode }) => {
      const sealedPayload = {
        ...baseDossier,
        legalAndProvenance: {
          ...baseDossier.legalAndProvenance,
          cryptographicSealSha256: sealId,
          shortCode,
          sealStatus: 'sealed' as const,
        },
      };
      return buildDossierPdfFromPayload(sealedPayload);
    },
  });

  // 1. SHA-256(canonicalJson) === id
  const recomputedId = crypto
    .createHash('sha256')
    .update(result.sealRecord.canonicalJson, 'utf8')
    .digest('hex');
  assert.equal(result.sealRecord.id, recomputedId);
  assert.equal(result.sealRecord.shortCode, `CW-${recomputedId.slice(0, 8).toUpperCase()}`);

  // 2. pdfBinarySha256 matches exact PDF bytes
  const recomputedPdfSha = crypto.createHash('sha256').update(result.pdfBytes).digest('hex');
  assert.equal(result.pdfBinarySha256, recomputedPdfSha);
  assert.equal(result.sealRecord.pdfBinarySha256, recomputedPdfSha);

  // 3. Explicit dossierProfile persisted
  const stored = await sealStore.getSealById(result.sealRecord.id);
  assert.ok(stored);
  assert.equal(stored.dossierProfile, 'TIER_1_FACTUAL');
  assert.equal(stored.pdfBinarySha256, recomputedPdfSha);

  // 4. Rendered PDF Subject matches persisted shortCode
  const pdfDoc = await PDFDocument.load(result.pdfBytes);
  assert.ok(
    (pdfDoc.getSubject() || '').includes(result.sealRecord.shortCode),
    'PDF Subject must embed the authoritative gateway shortCode'
  );
});

test('ReportSealingGateway: rejects empty PDF bytes and enforces write-once immutability', async () => {
  const fakeDb = createInMemoryFirestore();
  const sealStore = new ReportSealStore({ db: fakeDb as any });

  await assert.rejects(
    () =>
      sealAndPersistReport(
        {
          canonicalPayload: SAMPLE_PAYLOAD,
          parcelId: 'C01600070000102900000',
          reportType: 'feasibility_dossier',
          dossierProfile: 'TIER_2_FEASIBILITY',
          pdfBytes: new Uint8Array(0),
        },
        { sealStore }
      ),
    /non-empty PDF bytes/
  );

  const validPdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
  await sealAndPersistReport(
    {
      canonicalPayload: SAMPLE_PAYLOAD,
      parcelId: 'C01600070000102900000',
      reportType: 'feasibility_dossier',
      dossierProfile: 'TIER_2_FEASIBILITY',
      pdfBytes: validPdf,
    },
    { sealStore }
  );

  // Attempting to overwrite the same seal must fail with SealAlreadyExistsError
  await assert.rejects(
    () =>
      sealAndPersistReport(
        {
          canonicalPayload: SAMPLE_PAYLOAD,
          parcelId: 'C01600070000102900000',
          reportType: 'feasibility_dossier',
          dossierProfile: 'TIER_2_FEASIBILITY',
          pdfBytes: validPdf,
        },
        { sealStore }
      ),
    (err: unknown) => err instanceof SealAlreadyExistsError && err.status === 409
  );
});

test('Architecture Invariant: ReportSealingGateway.ts is the sole production caller of ReportSealStore.saveSeal', () => {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

  const callers: string[] = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === '__tests__' || entry.name === 'node_modules' || entry.name === 'dist') {
          continue;
        }
        walk(fullPath);
      } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
        const rel = path.relative(repoRoot, fullPath).replace(/\\/g, '/');
        if (rel === 'src/services/reports/ReportSealStore.ts') continue;
        const src = stripComments(fs.readFileSync(fullPath, 'utf8'));
        if (/\.saveSeal\s*\(/.test(src)) {
          callers.push(rel);
        }
      }
    }
  }

  walk(path.join(repoRoot, 'src'));
  const serverSrc = stripComments(fs.readFileSync(path.join(repoRoot, 'server.ts'), 'utf8'));
  if (/\.saveSeal\s*\(/.test(serverSrc)) {
    callers.push('server.ts');
  }

  assert.deepEqual(
    callers,
    ['src/services/reports/ReportSealingGateway.ts'],
    `Only ReportSealingGateway.ts may call saveSeal(); found: ${callers.join(', ')}`
  );
});
