/**
 * ============================================================
 * FILE: scripts/pdf-pipelines-dual-mode-verification.test.ts
 * PURPOSE:
 *   Contract and regression tests for server.ts PDF sealing, PermitWise
 *   binary digest parity, commercial download sealId fail-closed guard,
 *   and public planning verification sanitization / 16-char prefix gate.
 *
 * RESPONSIBILITIES:
 *   - Verify PermitWise POST /api/permitwise/parcels/:sg26/dossier computes
 *     and persists pdfBinarySha256 via computeArtifactDigest on deterministic PDF bytes
 *   - Verify FeasibilityDossierExportModal syncs cryptographicSealSha256 alongside shortCode
 *   - Verify GET /api/commercial/artifacts/:sealId/download fails closed with HTTP 403
 *     when verification.sealId is empty, whitespace, or mismatched
 *   - Verify GET /api/planning/dossier/verify/:sha256 enforces >=16 hex chars and strips tenantId
 *
 * ARCHITECTURE ROLE:
 *   Regression guardrail protecting all 4 PDF sealing pipelines and public
 *   verification security contracts in server.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs
 *   - src/services/permitwise/FeasibilityDossierService.ts
 *   - src/services/permitwise/dossierSealMapping.ts
 *   - src/services/dossierPdfService.ts
 *   - src/services/reports/ReportSealEngine.ts
 *   - src/services/reports/ReportSealStore.ts
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FeasibilityDossierService } from '../src/services/permitwise/FeasibilityDossierService.ts';
import { mapDossierToSealPayload } from '../src/services/permitwise/dossierSealMapping.ts';
import { buildDossierPdfFromPayload } from '../src/services/dossierPdfService.ts';
import {
  computeArtifactDigest,
  createReportSealRecord,
} from '../src/services/reports/ReportSealEngine.ts';
import { verifyArtifactIntegrity } from '../src/services/reports/ReportSealStore.ts';
import type { ErfRecord } from '../src/types/spatial.ts';

const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
const modalSrc = readFileSync(
  new URL('../src/components/planning/permitwise/FeasibilityDossierExportModal.tsx', import.meta.url),
  'utf8'
);

describe('PDF Pipelines & Dual-Mode Verification Contracts', () => {
  test('1. PermitWise server sealing and client PDF rendering produce identical pdfBinarySha256', async () => {
    const feature: ErfRecord = {
      id: 'erf-1029-claremont',
      propertyId: 'C016000000000000102900000',
      erfNumber: '1029',
      suburb: 'Claremont',
      allotmentArea: 'Claremont',
      zoning: 'SR1',
      areaSqm: 850,
      lastValuation: 3_500_000,
      center: { lng: 18.465, lat: -33.985 },
      properties: {},
    };

    const compiled = await FeasibilityDossierService.generateDossier(feature, {
      profile: 'TIER_1_FACTUAL',
      fixedTimestamp: '2026-12-28T10:00:00.000Z',
    });

    const mapped = mapDossierToSealPayload(compiled, [18.465, -33.985], 'tenant-permitwise-1');
    assert.equal(mapped.ok, true);
    if (!mapped.ok) return;

    const sealRecord = createReportSealRecord(mapped.canonical, {
      parcelId: compiled.property.sg26Code,
      reportType: 'due_diligence_dossier',
      expiresAt: null,
    });

    // Server updates legalAndProvenance with authoritative sealId + shortCode and computes pdfBinarySha256
    const serverPayload = {
      ...compiled,
      legalAndProvenance: {
        ...compiled.legalAndProvenance,
        cryptographicSealSha256: sealRecord.id,
        shortCode: sealRecord.shortCode,
      },
    };
    const serverPdfBytes = await buildDossierPdfFromPayload(serverPayload);
    sealRecord.pdfBinarySha256 = computeArtifactDigest(serverPdfBytes);

    // Client syncs both cryptographicSealSha256 and shortCode from server response and renders PDF
    const clientPayload = {
      ...compiled,
      legalAndProvenance: {
        ...compiled.legalAndProvenance,
        cryptographicSealSha256: sealRecord.id,
        shortCode: sealRecord.shortCode,
      },
    };
    const clientPdfBytes = await buildDossierPdfFromPayload(clientPayload);

    assert.equal(
      computeArtifactDigest(clientPdfBytes),
      sealRecord.pdfBinarySha256,
      'Client-rendered PermitWise PDF must match server-persisted pdfBinarySha256'
    );
    assert.equal(verifyArtifactIntegrity(sealRecord, clientPdfBytes).status, 'verified');
  });

  test('2. server.ts PermitWise registration route computes and persists pdfBinarySha256 and fails closed with 503', () => {
    const idx = serverSrc.indexOf("app.post('/api/permitwise/parcels/:sg26/dossier'");
    assert.notEqual(idx, -1, 'PermitWise dossier registration route must exist');
    const block = serverSrc.slice(idx, idx + 4500);
    assert.ok(block.includes('buildDossierPdfFromPayload('), 'must render sealed PDF payload to compute binary digest');
    assert.ok(block.includes('computeArtifactDigest(pdfBytes)'), 'must compute pdfBinarySha256 via computeArtifactDigest');
    assert.ok(block.includes('sealRecord.pdfBinarySha256 = pdfBinarySha256'), 'must attach pdfBinarySha256 to sealRecord');
    assert.ok(block.includes('SEAL_PERSISTENCE_FAILED'), 'must return 503 SEAL_PERSISTENCE_FAILED on Firestore write error');
  });

  test('3. FeasibilityDossierExportModal syncs cryptographicSealSha256 alongside shortCode from server response', () => {
    const idx = modalSrc.indexOf('const handleRegisterSeal');
    assert.notEqual(idx, -1, 'handleRegisterSeal must exist');
    const block = modalSrc.slice(idx, idx + 2500);
    assert.ok(
      block.includes('dossier.legalAndProvenance.cryptographicSealSha256 = sealId'),
      'modal must overwrite cryptographicSealSha256 with server sealId'
    );
    assert.ok(
      block.includes('dossier.legalAndProvenance.shortCode = shortCode'),
      'modal must overwrite shortCode with server shortCode'
    );
  });

  test('4. GET /api/commercial/artifacts/:sealId/download fails closed with HTTP 403 on empty or mismatched sealId', () => {
    const idx = serverSrc.indexOf("app.get('/api/commercial/artifacts/:sealId/download'");
    assert.notEqual(idx, -1, 'commercial download route must exist');
    const block = serverSrc.slice(idx, idx + 2500);
    assert.ok(
      block.includes('!verification.sealId || !verification.sealId.trim() || verification.sealId !== sealId'),
      'commercial download must reject empty, blank, or mismatched verification.sealId'
    );
    assert.ok(
      !block.includes('if (verification.sealId && verification.sealId !== sealId)'),
      'fail-open verification.sealId check must be removed'
    );
    assert.ok(block.includes("code: 'TOKEN_SEAL_MISMATCH'"), 'must return TOKEN_SEAL_MISMATCH with 403');
  });

  test('5. GET /api/planning/dossier/verify/:sha256 enforces 16-char hex prefix and strips tenantId from metadata', () => {
    const idx = serverSrc.indexOf("app.get('/api/planning/dossier/verify/:sha256'");
    assert.notEqual(idx, -1, 'planning dossier verify route must exist');
    const block = serverSrc.slice(idx, idx + 2000);
    assert.ok(
      block.includes('digest.length < 16') && block.includes('/^[0-9a-f]{16,64}$/'),
      'verify route must enforce minimum 16-character hex prefix'
    );
    assert.ok(
      !block.includes('digest.length < 8'),
      '8-character prefix threshold must be removed'
    );
    assert.ok(
      block.includes('tenantId: _tenantId') && block.includes('metadata: sanitizedMetadata'),
      'verify route must strip tenantId from metadata before responding'
    );
  });
});
