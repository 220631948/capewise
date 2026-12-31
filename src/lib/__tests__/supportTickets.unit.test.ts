/**
 * ============================================================
 * FILE: src/lib/__tests__/supportTickets.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared support ticket validation, sanitization, URL
 *   query-parameter prefill helpers, and server.ts PII logging discipline.
 *
 * RESPONSIBILITIES:
 *   - Verify email, category, and message validation rules
 *   - Verify control-character sanitization and field length caps
 *   - Verify buildSupportUrl and parseSupportSearchParams round-trips
 *   - Verify server.ts support ticket route does not log email or message PII
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite for src/lib/supportTickets.ts and server.ts contract.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SUPPORT_TICKET_CATEGORIES,
  buildSupportUrl,
  isValidSupportEmail,
  parseSupportSearchParams,
  sanitizeSupportText,
  validateSupportTicketPayload,
} from '@/lib/supportTickets';

describe('supportTickets shared validation and URL helpers', () => {
  it('validates and sanitizes a well-formed support ticket payload', () => {
    const result = validateSupportTicketPayload({
      email: '  Analyst@CapeWise.co.za ',
      category: 'parcel_data_issue',
      erfNumber: '12345\u0000',
      suburb: 'Sea Point\u0007',
      message: 'Zoning code appears outdated for this erf.\u0008',
      source: 'support_page',
    });

    assert.strictEqual(result.ok, true);
    if (result.ok) {
      assert.strictEqual(result.data.email, 'analyst@capewise.co.za');
      assert.strictEqual(result.data.category, 'parcel_data_issue');
      assert.strictEqual(result.data.erfNumber, '12345');
      assert.strictEqual(result.data.suburb, 'Sea Point');
      assert.strictEqual(result.data.message, 'Zoning code appears outdated for this erf.');
      assert.strictEqual(result.data.source, 'support_page');
    }
  });

  it('rejects invalid email addresses', () => {
    assert.strictEqual(isValidSupportEmail('not-an-email'), false);
    assert.strictEqual(isValidSupportEmail('user@localhost'), false);
    assert.strictEqual(isValidSupportEmail('user@example.com'), true);

    const result = validateSupportTicketPayload({
      email: 'invalid-email',
      category: 'general_question',
      message: 'Help me please',
    });
    assert.strictEqual(result.ok, false);
    if (!result.ok) {
      assert.strictEqual(result.code, 'INVALID_SUPPORT_EMAIL');
      assert.strictEqual(result.field, 'email');
    }
  });

  it('rejects unknown categories and empty messages', () => {
    const badCat = validateSupportTicketPayload({
      email: 'user@example.com',
      category: 'unknown_category',
      message: 'Hello',
    });
    assert.strictEqual(badCat.ok, false);
    if (!badCat.ok) {
      assert.strictEqual(badCat.code, 'INVALID_SUPPORT_CATEGORY');
      assert.strictEqual(badCat.field, 'category');
    }

    const emptyMsg = validateSupportTicketPayload({
      email: 'user@example.com',
      category: 'general_question',
      message: '   \n  ',
    });
    assert.strictEqual(emptyMsg.ok, false);
    if (!emptyMsg.ok) {
      assert.strictEqual(emptyMsg.code, 'INVALID_SUPPORT_MESSAGE');
      assert.strictEqual(emptyMsg.field, 'message');
    }
  });

  it('enforces max lengths and strips control characters', () => {
    const longText = 'a'.repeat(2500);
    assert.strictEqual(sanitizeSupportText(longText, 2000).length, 2000);
    assert.strictEqual(sanitizeSupportText('ok\u0000\u001Ftext', 50), 'oktext');
  });

  it('builds and parses /support query URLs for parcel data issue prefill', () => {
    const url = buildSupportUrl({
      category: 'parcel_data_issue',
      erf: '98765',
      suburb: 'Sea Point',
    });
    assert.ok(url.startsWith('/support?'));
    const query = url.slice('/support'.length);
    const parsed = parseSupportSearchParams(query);
    assert.strictEqual(parsed.category, 'parcel_data_issue');
    assert.strictEqual(parsed.erfNumber, '98765');
    assert.strictEqual(parsed.suburb, 'Sea Point');
  });

  it('falls back to general_question when URL category is invalid or omitted', () => {
    assert.deepStrictEqual(parseSupportSearchParams(''), {
      category: 'general_question',
      erfNumber: '',
      suburb: '',
      route: '',
      ref: '',
    });
    assert.strictEqual(parseSupportSearchParams('?category=bogus').category, 'general_question');
    assert.strictEqual(SUPPORT_TICKET_CATEGORIES.length, 4);
  });

  it('round-trips and sanitizes route and incident ref query parameters', () => {
    const url = buildSupportUrl({
      route: '/app/analytics\u0000\u0007',
      ref: 'evt-9a8b7c6d\u001F',
    });
    assert.ok(url.startsWith('/support?'));
    const parsed = parseSupportSearchParams(url.slice('/support'.length));
    assert.strictEqual(parsed.route, '/app/analytics');
    assert.strictEqual(parsed.ref, 'evt-9a8b7c6d');

    const longRoute = '/' + 'a'.repeat(300);
    const longRef = 'r'.repeat(120);
    const cappedUrl = buildSupportUrl({ route: longRoute, ref: longRef });
    const cappedParsed = parseSupportSearchParams(cappedUrl.slice('/support'.length));
    assert.strictEqual(cappedParsed.route.length, 200);
    assert.strictEqual(cappedParsed.ref.length, 64);

    const parsedRaw = parseSupportSearchParams(`?route=${encodeURIComponent(longRoute + '\u0000')}&ref=${encodeURIComponent(longRef + '\u0007')}`);
    assert.strictEqual(parsedRaw.route.length, 200);
    assert.strictEqual(parsedRaw.ref.length, 64);
  });

  it('server.ts POST /api/support/tickets logs ticket ID and category without PII', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const match = serverSource.match(
      /app\.post\(\s*['"]\/api\/support\/tickets['"][\s\S]*?(?=app\.(?:get|post|put|delete|use)|$)/,
    );
    assert.ok(match, 'POST /api/support/tickets handler must exist in server.ts');
    const block = match[0];
    assert.ok(block.includes("collection('support_tickets')"), 'must persist to support_tickets collection');

    const logLines = block.split('\n').filter((line) => line.includes('console.log'));
    assert.ok(logLines.length > 0, 'must log ticket creation');
    for (const line of logLines) {
      assert.ok(line.includes('ref.id'), 'log line must record ticket id');
      assert.ok(line.includes('category'), 'log line must record category');
      assert.ok(!line.includes('email'), 'log line must not include user email');
      assert.ok(!line.includes('message'), 'log line must not include message body');
    }
  });
});
