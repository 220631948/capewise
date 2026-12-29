/**
 * ============================================================
 * FILE: src/server/leads/__tests__/leadInterestValidation.test.ts
 * PURPOSE:
 *   Unit tests for POST /api/leads/interest payload validation and
 *   sanitization, covering backward compatibility with legacy callers
 *   as well as new B2B partner intents and qualification fields.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEAD_INTENTS,
  LEAD_VERTICALS,
  LEAD_SEAT_RANGES,
  validateAndNormalizeLeadInterestPayload,
} from '@/server/leads/leadInterestValidation';

describe('validateAndNormalizeLeadInterestPayload', () => {
  it('accepts legacy payloads without B2B fields and normalizes missing fields to null', () => {
    const result = validateAndNormalizeLeadInterestPayload({
      email: '  Buyer@Example.COM ',
      intent: 'single_dossier',
      erfNumber: '1042',
      suburb: 'Sea Point',
      note: 'Need zoning check',
      source: 'pricing',
    });

    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.lead.email, 'buyer@example.com');
      assert.strictEqual(result.lead.intent, 'single_dossier');
      assert.strictEqual(result.lead.source, 'pricing');
      assert.strictEqual(result.lead.erfNumber, '1042');
      assert.strictEqual(result.lead.suburb, 'Sea Point');
      assert.strictEqual(result.lead.note, 'Need zoning check');
      assert.strictEqual(result.lead.vertical, null);
      assert.strictEqual(result.lead.firmName, null);
      assert.strictEqual(result.lead.seatRange, null);
    }
  });

  it('accepts new B2B partner intents and sanitized qualification fields', () => {
    assert.ok(LEAD_INTENTS.includes('white_label_enterprise'));
    assert.ok(LEAD_INTENTS.includes('partner_program'));
    assert.ok(LEAD_VERTICALS.includes('estate-agencies'));
    assert.ok(LEAD_SEAT_RANGES.includes('16-50'));

    const result = validateAndNormalizeLeadInterestPayload({
      email: 'principal@seaboardrealty.co.za',
      intent: 'white_label_enterprise',
      vertical: 'estate-agencies',
      firmName: '  Atlantic   Seaboard\nRealty  ',
      seatRange: '16-50',
      source: 'partner_estate_agencies',
    });

    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.lead.intent, 'white_label_enterprise');
      assert.strictEqual(result.lead.vertical, 'estate-agencies');
      assert.strictEqual(result.lead.firmName, 'Atlantic Seaboard Realty');
      assert.strictEqual(result.lead.seatRange, '16-50');
      assert.strictEqual(result.lead.source, 'partner_estate_agencies');
    }
  });

  it('falls back safely on unknown intent, vertical, seatRange, and unsafe source characters', () => {
    const result = validateAndNormalizeLeadInterestPayload({
      email: 'team@conveyancers.co.za',
      intent: 'unknown_intent',
      vertical: 'invalid-vertical',
      seatRange: '999+',
      source: 'partner <script>alert(1)</script>',
    });

    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.lead.intent, 'general');
      assert.strictEqual(result.lead.vertical, null);
      assert.strictEqual(result.lead.seatRange, null);
      assert.strictEqual(result.lead.source, 'partnerscriptalert1script');
    }
  });

  it('rejects invalid email addresses with 400 INVALID_LEAD_EMAIL', () => {
    const result = validateAndNormalizeLeadInterestPayload({
      email: 'not-an-email',
      intent: 'partner_program',
    });

    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.status, 400);
      assert.strictEqual(result.code, 'INVALID_LEAD_EMAIL');
    }
  });
});
