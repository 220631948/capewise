/**
 * ============================================================
 * FILE: src/components/workspace/__tests__/PropertyWorkspacePanel.gmailEncoding.unit.test.ts
 * PURPOSE:
 *   Unit tests for encodeUtf8Base64Url in PropertyWorkspacePanel.tsx,
 *   verifying exact RFC-2822 Gmail base64url output parity across ASCII,
 *   currency/accented characters, multi-byte emoji, base64url normalization,
 *   and large payloads without call-stack overflow.
 *
 * RESPONSIBILITIES:
 *   - Verify byte-for-byte parity with Node Buffer UTF-8 base64url encoding
 *   - Verify base64url character substitution (+ -> -, / -> _) and padding trim
 *   - Verify large payloads (>250 KB) encode without throwing RangeError
 *
 * ARCHITECTURE ROLE:
 *   Unit regression suite for src/components/workspace/PropertyWorkspacePanel.tsx.
 *
 * KEY ELEMENTS:
 *   - encodeUtf8Base64Url imported from PropertyWorkspacePanel.tsx
 *   - node:test suite covering ASCII, accented/currency, emoji, and large inputs
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/components/workspace/PropertyWorkspacePanel
 *
 * DATA FLOW:
 *   Input:
 *     RFC-2822 email strings (ASCII, multi-byte UTF-8, emoji, large HTML)
 *   Output:
 *     Assertions comparing encodeUtf8Base64Url output to Buffer base64url
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created when replacing deprecated global unescape() with
 *     TextEncoder + chunked btoa base64url encoding.
 *
 * AI AGENT NOTES:
 *   - Run with: npx tsx --test src/components/workspace/__tests__/PropertyWorkspacePanel.gmailEncoding.unit.test.ts
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { encodeUtf8Base64Url } from '@/components/workspace/PropertyWorkspacePanel';

function expectedBase64Url(input: string): string {
  return Buffer.from(input, 'utf8').toString('base64url');
}

describe('encodeUtf8Base64Url (Gmail RFC-2822 payload encoding)', () => {
  it('encodes standard ASCII RFC-2822 emails with exact base64url parity', () => {
    const rfc = [
      'To: analyst@capewise.co.za',
      'Subject: Property Dossier Appraisal: ERF 12345',
      'Mime-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<div><h2>City Property Cadastre Dossier</h2><p>ERF 12345 — CLEAR</p></div>',
    ].join('\r\n');

    const encoded = encodeUtf8Base64Url(rfc);
    assert.equal(encoded, expectedBase64Url(rfc));
    assert.equal(Buffer.from(encoded, 'base64url').toString('utf8'), rfc);
  });

  it('handles empty strings and normalizes +, /, and trailing = padding', () => {
    assert.equal(encodeUtf8Base64Url(''), '');

    // Inputs that produce '+', '/', and '=' in standard base64
    const samples = ['?', '??', '???', '\u00fb\u00ff', 'subjects?_d=1&b=2>>>'];
    for (const sample of samples) {
      const encoded = encodeUtf8Base64Url(sample);
      assert.equal(encoded, expectedBase64Url(sample));
      assert.doesNotMatch(encoded, /[+/=]/);
      assert.equal(Buffer.from(encoded, 'base64url').toString('utf8'), sample);
    }
  });

  it('encodes currency symbols and accented suburb names accurately', () => {
    const rfc = [
      'To: valuer@capewise.co.za',
      'Subject: Appraisal — Bô-Kaap & Stellenbôsch (R4,250,000 / €215,000 / £185,000 / ¥35,000,000)',
      'Mime-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>Suburb: Bô-Kaap, Kloof Nek Café, Zürich, François — Valuation: R4,250,000 (€215k)</p>',
    ].join('\r\n');

    const encoded = encodeUtf8Base64Url(rfc);
    assert.equal(encoded, expectedBase64Url(rfc));
    assert.equal(Buffer.from(encoded, 'base64url').toString('utf8'), rfc);
  });

  it('encodes multi-byte emoji and surrogate pairs accurately', () => {
    const rfc = [
      'To: client@capewise.co.za',
      'Subject: 🏡 Cape Town Property Dossier 🇿🇦',
      'Mime-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      '<p>📍 Sea Point • ☀️ High solar yield • 👨‍👩‍👧‍👦 Family zoning • ✅ Flood CLEAR</p>',
    ].join('\r\n');

    const encoded = encodeUtf8Base64Url(rfc);
    assert.equal(encoded, expectedBase64Url(rfc));
    assert.equal(Buffer.from(encoded, 'base64url').toString('utf8'), rfc);
  });

  it('encodes large HTML email payloads (>250 KB) without stack overflow', () => {
    // Exceeds V8 function argument spread limits (~125k args) and spans multiple 8 KiB chunks
    const repeatedRow =
      '<tr><td>ERF 98765 — Bô-Kaap 🏡</td><td>R4,250,000 (€215,000)</td></tr>\r\n';
    const largeHtml = `<table>${repeatedRow.repeat(4000)}</table>`;
    const rfc = [
      'To: portfolio@capewise.co.za',
      'Subject: Bulk Appraisal Report',
      'Mime-Version: 1.0',
      'Content-Type: text/html; charset=utf-8',
      '',
      largeHtml,
    ].join('\r\n');

    const byteLength = new TextEncoder().encode(rfc).length;
    assert.ok(byteLength > 250_000, `Expected payload > 250 KB, got ${byteLength} bytes`);

    const encoded = encodeUtf8Base64Url(rfc);
    assert.equal(encoded, expectedBase64Url(rfc));
    assert.doesNotMatch(encoded, /[+/=]/);
    assert.equal(Buffer.from(encoded, 'base64url').toString('utf8'), rfc);
  });
});
