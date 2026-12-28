/**
 * ============================================================
 * FILE: src/server/services/dueDiligence/__tests__/dueDiligenceEngine.test.ts
 * PURPOSE:
 *   Unit tests for POPIA PII redaction, MIME and magic-byte validation,
 *   GEMINI_API_KEY fallback behavior, and deterministic cadastre cross-check
 *   MATCH / MISMATCH / UNVERIFIED tolerance rules.
 *
 * RESPONSIBILITIES:
 *   - Verify natural-person owner names, SA 13-digit ID numbers, and bond
 *     amounts are redacted from extracted text.
 *   - Verify unsupported MIME types and spoofed magic bytes are rejected.
 *   - Verify missing GEMINI_API_KEY produces a structured fallback response
 *     without crashing.
 *   - Verify exact numeric extent deltas and tolerance rules for MATCH vs
 *     MISMATCH vs UNVERIFIED across erf, extent, zoning, and servitudes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  redactDeedPii,
  redactExtractedDocumentFields,
} from '../piiRedactor.ts';
import {
  DocumentValidationError,
  extractLegalDocument,
  validateUploadedDocument,
} from '../documentExtractionService.ts';
import {
  DUE_DILIGENCE_ADVISORY_DISCLAIMER,
  crossCheckDocumentAgainstCadastre,
} from '../cadastreCrossCheckService.ts';
import type {
  CadastreTruthRecord,
  ExtractedDocumentFields,
} from '../../../../types/dueDiligence.ts';

const VALID_PDF_BUFFER = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF', 'ascii');
const VALID_PNG_BUFFER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

function makeExtracted(
  overrides: Partial<ExtractedDocumentFields> = {}
): ExtractedDocumentFields {
  return {
    documentType: 'title_deed',
    erfNumber: '14289',
    suburb: 'Sea Point',
    registeredExtentSqm: 650,
    zoningCode: 'GR4',
    servitudeClauses: [],
    restrictiveConditions: [],
    confidence: {
      documentType: 'high',
      erfNumber: 'high',
      suburb: 'high',
      registeredExtentSqm: 'high',
      zoningCode: 'high',
      servitudeClauses: 'high',
      restrictiveConditions: 'high',
    },
    unverifiedReasons: {},
    piiRedacted: true,
    redactionSummary: {
      ownerNamesRedacted: 0,
      saIdNumbersRedacted: 0,
      bondAmountsRedacted: 0,
    },
    ...overrides,
  };
}

function makeCadastre(
  overrides: Partial<CadastreTruthRecord> = {}
): CadastreTruthRecord {
  return {
    source: 'coct-live',
    parcelId: 'cct-14289',
    erfNumber: '14289',
    suburb: 'Sea Point',
    extentSqm: 650,
    zoningCode: 'GR4',
    knownServitudes: null,
    retrievedAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  };
}

describe('POPIA PII redaction', () => {
  it('redacts natural-person owner names, SA 13-digit ID numbers, and mortgage bond amounts', () => {
    const rawText =
      'Registered Owner: Mr John Smith, ID No: 8501015012084, subject to Mortgage Bond No B12345/2021 in the sum of R 4,250,000.00 in favour of Mrs Jane Doe.';
    const { redactedText, summary } = redactDeedPii(rawText);

    assert.ok(!redactedText.includes('John Smith'), 'owner name must be redacted');
    assert.ok(!redactedText.includes('Jane Doe'), 'second owner name must be redacted');
    assert.ok(!redactedText.includes('8501015012084'), 'SA ID number must be redacted');
    assert.ok(!redactedText.includes('4,250,000.00'), 'bond amount must be redacted');
    assert.ok(summary.ownerNamesRedacted >= 2);
    assert.equal(summary.saIdNumbersRedacted, 1);
    assert.ok(summary.bondAmountsRedacted >= 1);
  });

  it('redacts PII embedded inside ExtractedDocumentFields servitude and condition clauses', () => {
    const dirty = makeExtracted({
      servitudeClauses: [
        'Right of way in favour of Mr Pieter van der Merwe (ID No: 7905125009081)',
      ],
      restrictiveConditions: [
        'Subject to Mortgage Bond Amount: R 2,100,000 held by Ms Sarah Ndlovu',
      ],
    });
    const clean = redactExtractedDocumentFields(dirty);
    assert.equal(clean.piiRedacted, true);
    assert.ok(!clean.servitudeClauses[0].includes('7905125009081'));
    assert.ok(!clean.servitudeClauses[0].includes('Pieter'));
    assert.ok(!clean.restrictiveConditions[0].includes('2,100,000'));
    assert.ok(!clean.restrictiveConditions[0].includes('Sarah Ndlovu'));
    assert.equal(clean.redactionSummary.saIdNumbersRedacted, 1);
    assert.ok(clean.redactionSummary.bondAmountsRedacted >= 1);
    assert.ok(clean.redactionSummary.ownerNamesRedacted >= 2);
  });
});

describe('Document MIME and magic-byte validation', () => {
  it('accepts valid PDF and PNG signatures', () => {
    assert.doesNotThrow(() =>
      validateUploadedDocument(VALID_PDF_BUFFER, 'application/pdf', 'deed.pdf')
    );
    assert.doesNotThrow(() =>
      validateUploadedDocument(VALID_PNG_BUFFER, 'image/png', 'diagram.png')
    );
  });

  it('rejects unsupported MIME types with 400 UNSUPPORTED_MIME_TYPE', () => {
    assert.throws(
      () => validateUploadedDocument(Buffer.from('hello'), 'text/plain', 'notes.txt'),
      (err: unknown) =>
        err instanceof DocumentValidationError &&
        err.statusCode === 400 &&
        err.code === 'UNSUPPORTED_MIME_TYPE'
    );
  });

  it('rejects spoofed PDF magic bytes with 400 INVALID_MAGIC_BYTES', () => {
    const fakePdf = Buffer.from('<html>not a pdf</html>', 'ascii');
    assert.throws(
      () => validateUploadedDocument(fakePdf, 'application/pdf', 'spoof.pdf'),
      (err: unknown) =>
        err instanceof DocumentValidationError &&
        err.statusCode === 400 &&
        err.code === 'INVALID_MAGIC_BYTES'
    );
  });

  it('rejects oversized files with 413 FILE_TOO_LARGE', () => {
    assert.throws(
      () => validateUploadedDocument(VALID_PDF_BUFFER, 'application/pdf', 'huge.pdf', 10),
      (err: unknown) =>
        err instanceof DocumentValidationError &&
        err.statusCode === 413 &&
        err.code === 'FILE_TOO_LARGE'
    );
  });
});

describe('GEMINI_API_KEY fallback behavior', () => {
  it('returns structured fallback response with UNVERIFIED fields when GEMINI_API_KEY is absent', async () => {
    const result = await extractLegalDocument(
      {
        buffer: VALID_PDF_BUFFER,
        mimeType: 'application/pdf',
        fileName: 'title-deed-14289.pdf',
      },
      { apiKey: '' }
    );

    assert.equal(result.fallback, true);
    assert.ok(result.warning && result.warning.length > 0);
    assert.equal(result.extracted.erfNumber, null);
    assert.equal(result.extracted.registeredExtentSqm, null);
    assert.equal(result.extracted.confidence.erfNumber, 'unreadable');
    assert.ok(result.extracted.unverifiedReasons.erfNumber);
    assert.equal(result.extracted.piiRedacted, true);
  });
});

describe('Deterministic cadastre cross-check tolerances', () => {
  it('marks exact and within-tolerance extent (<= 1 m² or <= 1%) as MATCH with exact delta', () => {
    const out = crossCheckDocumentAgainstCadastre(
      makeExtracted({
        erfNumber: 'ERF 014289',
        registeredExtentSqm: 650.8,
        zoningCode: 'General Residential 4 (GR4)',
      }),
      makeCadastre({
        erfNumber: '14289',
        extentSqm: 650,
        zoningCode: 'GR4',
      })
    );

    const erfRow = out.discrepancyMatrix.find((r) => r.field === 'erfNumber');
    const extentRow = out.discrepancyMatrix.find((r) => r.field === 'registeredExtentSqm');
    const zoningRow = out.discrepancyMatrix.find((r) => r.field === 'zoningCode');
    const servRow = out.discrepancyMatrix.find((r) => r.field === 'servitudes');

    assert.equal(erfRow?.status, 'MATCH');
    assert.equal(extentRow?.status, 'MATCH');
    assert.equal(extentRow?.numericDeltaSqm, 0.8);
    assert.equal(zoningRow?.status, 'MATCH');
    // Unmapped servitudes stay UNVERIFIED advisory
    assert.equal(servRow?.status, 'UNVERIFIED');
    assert.equal(out.summary.matchCount, 3);
    assert.equal(out.summary.mismatchCount, 0);
    assert.equal(out.summary.unverifiedCount, 1);
    assert.equal(out.advisoryDisclaimer, DUE_DILIGENCE_ADVISORY_DISCLAIMER);
  });

  it('marks erf, extent (>1% and >1m²), zoning, and servitude discrepancies as MISMATCH with exact numeric delta', () => {
    const out = crossCheckDocumentAgainstCadastre(
      makeExtracted({
        erfNumber: '14290',
        registeredExtentSqm: 685.5,
        zoningCode: 'GB1',
        servitudeClauses: ['3m stormwater pipeline servitude along southern boundary'],
      }),
      makeCadastre({
        erfNumber: '14289',
        extentSqm: 650,
        zoningCode: 'GR4',
        knownServitudes: ['2m electrical cable servitude'],
      })
    );

    const erfRow = out.discrepancyMatrix.find((r) => r.field === 'erfNumber');
    const extentRow = out.discrepancyMatrix.find((r) => r.field === 'registeredExtentSqm');
    const zoningRow = out.discrepancyMatrix.find((r) => r.field === 'zoningCode');
    const servRow = out.discrepancyMatrix.find((r) => r.field === 'servitudes');

    assert.equal(erfRow?.status, 'MISMATCH');
    assert.equal(extentRow?.status, 'MISMATCH');
    assert.equal(extentRow?.numericDeltaSqm, 35.5);
    assert.equal(extentRow?.percentDelta, 5.46);
    assert.equal(zoningRow?.status, 'MISMATCH');
    assert.equal(servRow?.status, 'MISMATCH');
    assert.equal(out.summary.mismatchCount, 4);
    assert.ok(extentRow?.advisory.toLowerCase().includes('advisory'));
  });

  it('marks unreadable scan fields as UNVERIFIED with explicit reason instead of guessing', () => {
    const out = crossCheckDocumentAgainstCadastre(
      makeExtracted({
        erfNumber: null,
        registeredExtentSqm: null,
        zoningCode: null,
        confidence: {
          documentType: 'low',
          erfNumber: 'unreadable',
          suburb: 'unreadable',
          registeredExtentSqm: 'unreadable',
          zoningCode: 'unreadable',
          servitudeClauses: 'unreadable',
          restrictiveConditions: 'unreadable',
        },
        unverifiedReasons: {
          erfNumber: 'Blurry scan obscured erf block.',
          registeredExtentSqm: 'Area stamp illegible.',
        },
      }),
      makeCadastre()
    );

    assert.equal(out.summary.unverifiedCount, 4);
    assert.equal(out.summary.matchCount, 0);
    assert.equal(out.summary.mismatchCount, 0);
    const erfRow = out.discrepancyMatrix.find((r) => r.field === 'erfNumber');
    assert.ok(erfRow?.advisory.includes('Blurry scan obscured erf block.'));
  });
});
