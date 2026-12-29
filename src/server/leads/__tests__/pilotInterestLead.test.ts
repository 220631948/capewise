/**
 * ============================================================
 * FILE: src/server/leads/__tests__/pilotInterestLead.test.ts
 * PURPOSE:
 *   Unit tests for POST /api/leads/interest lead normalization and validation
 *   (src/server/leads/pilotInterestLead.ts), covering expanded B2B intents,
 *   optional vertical sanitization, legacy request compatibility, and email
 *   rejection.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LEAD_INTENTS,
  normalizePilotInterestLead,
} from '@/server/leads/pilotInterestLead';

describe('pilotInterestLead', () => {
  it('accepts all five canonical intents including white_label_enterprise and partner_program', () => {
    for (const intent of [
      'single_dossier',
      'team_workspace',
      'white_label_enterprise',
      'partner_program',
      'general',
    ] as const) {
      assert.ok(
        (LEAD_INTENTS as readonly string[]).includes(intent),
        `LEAD_INTENTS must include ${intent}`
      );
      const result = normalizePilotInterestLead({
        email: 'Buyer@Firm.co.za',
        intent,
        vertical: 'estate_agency',
        source: 'partners_page',
      });
      assert.strictEqual(result.ok, true);
      if (result.ok) {
        assert.strictEqual(result.lead.email, 'buyer@firm.co.za');
        assert.strictEqual(result.lead.intent, intent);
        assert.strictEqual(result.lead.vertical, 'estate_agency');
        assert.strictEqual(result.lead.source, 'partners_page');
      }
    }
  });

  it('remains backward-compatible with legacy payloads omitting vertical', () => {
    const result = normalizePilotInterestLead({
      email: 'legacy@example.com',
      intent: 'single_dossier',
      erfNumber: '1042',
      suburb: 'Gardens',
    });

    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.lead.intent, 'single_dossier');
      assert.strictEqual(result.lead.vertical, null);
      assert.strictEqual(result.lead.source, 'pricing');
      assert.strictEqual(result.lead.erfNumber, '1042');
      assert.strictEqual(result.lead.suburb, 'Gardens');
      assert.strictEqual(result.lead.note, null);
    }
  });

  it('falls back unknown intents to general and sanitizes unsafe vertical/source characters', () => {
    const result = normalizePilotInterestLead({
      email: 'ops@conveyance.co.za',
      intent: 'unknown_intent',
      vertical: '  Conveyancer!<script>\n',
      source: 'bad source<tag>',
    });

    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.lead.intent, 'general');
      assert.strictEqual(result.lead.vertical, 'conveyancerscript');
      assert.strictEqual(result.lead.source, 'badsourcetag');
    }
  });

  it('rejects invalid email addresses with INVALID_LEAD_EMAIL', () => {
    const result = normalizePilotInterestLead({
      email: 'not-an-email',
      intent: 'white_label_enterprise',
    });

    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.code, 'INVALID_LEAD_EMAIL');
    }
  });
});
