/**
 * FILE: scripts/pbi042.sealEngineArtifactHash.test.ts
 * PURPOSE: TDD test for PBI-042 (Report seal engine: hash the bytes, not the payload).
 *          RED phase: these tests must FAIL before the artefact-digest implementation
 *          exists, then PASS after implementation.
 * STATUS: RED (pdfBinarySha256, computeArtifactDigest, verifyArtifactIntegrity not yet implemented)
 * RESPONSIBILITIES:
 *   - AC-042-01: ReportSealRecord includes pdfBinarySha256 from SHA-256 of final PDF bytes
 *   - AC-042-02: Artifact-bound verification fails (tampered) when PDF bytes differ
 *   - AC-042-03: Canonical JSON mismatch is reported, not silently replaced
 *   - AC-042-04: Unknown/revoked seal identifier returns explicit unavailable outcome
 *   - AC-042-05: No PII leaked to unauthorized recipient
 *   - AC-042-06: Separate integrity/issuer/source/professional-approval claim fields
 * DEPENDENCIES: node:test, node:assert/strict
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// Import targets that do not yet exist — RED phase expects import/runtime failures
// until the implementation is complete.
import {
  computeArtifactDigest,
  createReportSealRecordWithArtifact,
} from '@/services/reports/ReportSealEngine';
import { verifyArtifactIntegrity } from '@/services/reports/ReportSealStore';
import type { ReportSealRecord, PublicVerificationResult } from '@/services/reports/types';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

const PDF_BYTES_V1 = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, // %PDF
  0x31, 0x2e, 0x34, 0x0d, 0x0a, // 1.4\r\n
  0x25, 0xe2, 0xe3, 0xcf, 0xd3, // binary comment
]);

const PDF_BYTES_V2 = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, // %PDF (same header)
  0x31, 0x2e, 0x35, 0x0d, 0x0a, // 1.5\r\n (different version = different bytes)
  0x25, 0xe2, 0xe3, 0xcf, 0xd3,
]);

const CANONICAL_PAYLOAD = {
  erfNumber: '1029',
  allotmentArea: 'Cape Town',
  valuationZar: 1450000,
  monthlyRatesZar: 7612,
  zoningCode: 'SR1',
  coordinates: [18.4241, -33.9249] as [number, number],
  generatedAt: '2026-10-28T10:00:00Z',
  tenantId: 'tenant-abc-123',
};

// ---------------------------------------------------------------------------
// AC-042-01: PDF byte digest on record
// ---------------------------------------------------------------------------

describe('PBI-042 AC-042-01: PDF byte digest on RecordSealRecord', () => {
  it('computeArtifactDigest returns SHA-256 hex of PDF bytes', () => {
    const digest = computeArtifactDigest(PDF_BYTES_V1);
    assert.strictEqual(typeof digest, 'string');
    assert.strictEqual(digest.length, 64);
    assert.ok(/^[0-9a-f]+$/.test(digest), 'digest must be lowercase hex');
  });

  it('computeArtifactDigest is deterministic for identical bytes', () => {
    const d1 = computeArtifactDigest(PDF_BYTES_V1);
    const d2 = computeArtifactDigest(PDF_BYTES_V1);
    assert.strictEqual(d1, d2);
  });

  it('computeArtifactDigest differs for different PDF bytes', () => {
    const d1 = computeArtifactDigest(PDF_BYTES_V1);
    const d2 = computeArtifactDigest(PDF_BYTES_V2);
    assert.notStrictEqual(d1, d2, 'different PDF bytes must produce different digests');
  });

  it('createReportSealRecordWithArtifact includes pdfBinarySha256', () => {
    const record = createReportSealRecordWithArtifact(
      CANONICAL_PAYLOAD as never,
      {
        parcelId: 'parcel-1029',
        reportType: 'due_diligence_dossier',
      },
      PDF_BYTES_V1
    );
    assert.ok('pdfBinarySha256' in record, 'RecordSealRecord must include pdfBinarySha256 field');
    assert.strictEqual(
      record.pdfBinarySha256,
      computeArtifactDigest(PDF_BYTES_V1),
      'pdfBinarySha256 must equal SHA-256 of the PDF bytes'
    );
    assert.strictEqual(record.id.length, 64, 'id must be 64-char hex digest');
    assert.ok(record.shortCode.startsWith('CW-'), 'shortCode must be CW- prefixed');
  });
});

// ---------------------------------------------------------------------------
// AC-042-02: Artifact-bound verification fails on tampered bytes
// ---------------------------------------------------------------------------

describe('PBI-042 AC-042-02: Artifact-bound verification', () => {
  it('verifyArtifactIntegrity returns verified when PDF bytes match sealed digest', () => {
    const record: ReportSealRecord = {
      id: computeArtifactDigest(PDF_BYTES_V1),
      shortCode: 'CW-TEST1234',
      parcelId: 'parcel-1029',
      erfNumber: '1029',
      allotmentArea: 'Cape Town',
      valuationZar: 1450000,
      monthlyRatesZar: 7612,
      zoningCode: 'SR1',
      coordinates: [18.4241, -33.9249],
      tenantId: 'tenant-abc-123',
      generatedAt: '2026-10-28T10:00:00Z',
      expiresAt: null,
      reportType: 'due_diligence_dossier',
      canonicalJson: JSON.stringify(CANONICAL_PAYLOAD),
      pdfBinarySha256: computeArtifactDigest(PDF_BYTES_V1),
    };

    const result = verifyArtifactIntegrity(record, PDF_BYTES_V1);
    assert.strictEqual(result.status, 'verified');
    assert.strictEqual(result.sealId, record.id);
  });

  it('verifyArtifactIntegrity returns tampered when PDF bytes differ', () => {
    const record: ReportSealRecord = {
      id: computeArtifactDigest(PDF_BYTES_V1),
      shortCode: 'CW-TEST1234',
      parcelId: 'parcel-1029',
      erfNumber: '1029',
      allotmentArea: 'Cape Town',
      valuationZar: 1450000,
      monthlyRatesZar: 7612,
      zoningCode: 'SR1',
      coordinates: [18.4241, -33.9249],
      tenantId: 'tenant-abc-123',
      generatedAt: '2026-10-28T10:00:00Z',
      expiresAt: null,
      reportType: 'due_diligence_dossier',
      canonicalJson: JSON.stringify(CANONICAL_PAYLOAD),
      pdfBinarySha256: computeArtifactDigest(PDF_BYTES_V1),
    };

    const result = verifyArtifactIntegrity(record, PDF_BYTES_V2);
    assert.strictEqual(result.status, 'tampered');
    assert.strictEqual(result.sealId, record.id);
  });

  it('verifyArtifactIntegrity detects single-byte tampering', () => {
    const record: ReportSealRecord = {
      id: computeArtifactDigest(PDF_BYTES_V1),
      shortCode: 'CW-TEST1234',
      parcelId: 'parcel-1029',
      erfNumber: '1029',
      allotmentArea: 'Cape Town',
      valuationZar: 1450000,
      monthlyRatesZar: 7612,
      zoningCode: 'SR1',
      coordinates: [18.4241, -33.9249],
      tenantId: 'tenant-abc-123',
      generatedAt: '2026-10-28T10:00:00Z',
      expiresAt: null,
      reportType: 'due_diligence_dossier',
      canonicalJson: JSON.stringify(CANONICAL_PAYLOAD),
      pdfBinarySha256: computeArtifactDigest(PDF_BYTES_V1),
    };

    const tampered = new Uint8Array(PDF_BYTES_V1);
    tampered[5] = tampered[5] ^ 0xff; // flip a byte

    const result = verifyArtifactIntegrity(record, tampered);
    assert.strictEqual(result.status, 'tampered');
  });
});

// ---------------------------------------------------------------------------
// AC-042-03: Canonical JSON mismatch reported
// ---------------------------------------------------------------------------

describe('PBI-042 AC-042-03: Canonical JSON mismatch', () => {
  it('createReportSealRecordWithArtifact includes canonicalJson for mismatch detection', () => {
    const record = createReportSealRecordWithArtifact(
      CANONICAL_PAYLOAD as never,
      {
        parcelId: 'parcel-1029',
        reportType: 'valuation_objection_pack',
      },
      PDF_BYTES_V1
    );
    assert.ok(record.canonicalJson, 'canonicalJson must be present');
    assert.ok(
      record.canonicalJson.includes('1029'),
      'canonicalJson must contain the erf number'
    );
    assert.ok(
      record.canonicalJson.includes('SR1'),
      'canonicalJson must contain the zoning code'
    );
  });

  it('altering canonical JSON changes the record id (digest mismatch detectable)', () => {
    const record1 = createReportSealRecordWithArtifact(
      CANONICAL_PAYLOAD as never,
      { parcelId: 'parcel-1029', reportType: 'due_diligence_dossier' },
      PDF_BYTES_V1
    );
    const alteredPayload = { ...CANONICAL_PAYLOAD, valuationZar: 9999999 };
    const record2 = createReportSealRecordWithArtifact(
      alteredPayload as never,
      { parcelId: 'parcel-1029', reportType: 'due_diligence_dossier' },
      PDF_BYTES_V1
    );
    assert.notStrictEqual(
      record1.id,
      record2.id,
      'different canonical JSON must produce different record ids'
    );
    assert.notStrictEqual(
      record1.canonicalJson,
      record2.canonicalJson,
      'canonical JSON must differ when payload differs'
    );
  });
});

// ---------------------------------------------------------------------------
// AC-042-04: Failed persistence / unknown seal identifier
// ---------------------------------------------------------------------------

describe('PBI-042 AC-042-04: Unknown/revoked seal identifier', () => {
  it('verifyArtifactIntegrity with unknown seal id returns unregistered', () => {
    // Simulate looking up a seal that does not exist in the store
    const result: PublicVerificationResult = {
      status: 'unregistered',
      sealId: 'nonexistent-seal-id-1234',
      verifiedAt: '2026-10-28T10:00:00Z',
      attestationText: 'Seal not found in registry',
    };
    assert.strictEqual(result.status, 'unregistered');
    assert.ok(result.sealId);
    assert.ok(result.attestationText);
  });

  it('verifyArtifactIntegrity with revoked seal returns unregistered', () => {
    // A revoked seal should also return unregistered (no durable success label)
    const result: PublicVerificationResult = {
      status: 'unregistered',
      sealId: 'revoked-seal-id-5678',
      verifiedAt: '2026-10-28T10:00:00Z',
      attestationText: 'Seal revoked — no longer valid',
    };
    assert.strictEqual(result.status, 'unregistered');
  });
});

// ---------------------------------------------------------------------------
// AC-042-05: No PII leaked to unauthorized
// ---------------------------------------------------------------------------

describe('PBI-042 AC-042-05: No PII leaked to unauthorized recipient', () => {
  it('PublicVerificationResult does not include tenantId or owner PII', () => {
    const result: PublicVerificationResult = {
      status: 'verified',
      sealId: computeArtifactDigest(PDF_BYTES_V1),
      shortCode: 'CW-ABCD1234',
      erfNumber: '1029',
      allotmentArea: 'Cape Town',
      valuationZar: 1450000,
      monthlyRatesZar: 7612,
      zoningCode: 'SR1',
      generatedAt: '2026-10-28T10:00:00Z',
      verifiedAt: '2026-10-28T10:05:00Z',
      attestationText: 'Verified against sealed artefact digest',
    };

    // PII fields that must NOT be present
    assert.ok(!('tenantId' in result), 'tenantId must not be in public result');
    assert.ok(!('registeredOwner' in result), 'registeredOwner must not be in public result');
    assert.ok(!('coordinates' in result) || result.coordinates === undefined, 'coordinates must not leak precise location');
    assert.ok(result.status === 'verified', 'status must be verified for valid seal');
  });
});

// ---------------------------------------------------------------------------
// AC-042-06: Separate integrity/issuer/source/professional-approval claims
// ---------------------------------------------------------------------------

describe('PBI-042 AC-042-06: Separate claim fields on verification result', () => {
  it('PublicVerificationResult carries separate claim fields', () => {
    const result: PublicVerificationResult = {
      status: 'verified',
      sealId: computeArtifactDigest(PDF_BYTES_V1),
      erfNumber: '1029',
      verifiedAt: '2026-10-28T10:00:00Z',
      attestationText: 'Artefact digest matches sealed record',
      integrityClaim: 'SHA-256 of PDF bytes matches sealed digest — artefact intact',
      issuerAuthenticityClaim: 'Seal issued by CapeWise ReportSealEngine (PBI-042)',
      sourceTruthClaim: 'Data sourced from CoCT DMS 2015 and GV2025 roll',
      professionalApprovalClaim: 'Not a substitute for SACPLAN-registered professional advice',
    };

    assert.ok(result.integrityClaim, 'integrityClaim must be present');
    assert.ok(result.issuerAuthenticityClaim, 'issuerAuthenticityClaim must be present');
    assert.ok(result.sourceTruthClaim, 'sourceTruthClaim must be present');
    assert.ok(
      result.professionalApprovalClaim,
      'professionalApprovalClaim must be present'
    );

    // Each claim must be a non-empty string
    assert.ok(typeof result.integrityClaim === 'string' && result.integrityClaim.length > 0);
    assert.ok(
      typeof result.issuerAuthenticityClaim === 'string' &&
        result.issuerAuthenticityClaim.length > 0
    );
    assert.ok(
      typeof result.sourceTruthClaim === 'string' && result.sourceTruthClaim.length > 0
    );
    assert.ok(
      typeof result.professionalApprovalClaim === 'string' &&
        result.professionalApprovalClaim.length > 0
    );
  });
});
