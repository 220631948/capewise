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
  getSupportCategoryLabel,
  getSupportStatusLabel,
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
    });
    assert.strictEqual(parseSupportSearchParams('?category=bogus').category, 'general_question');
    assert.strictEqual(SUPPORT_TICKET_CATEGORIES.length, 4);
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
    // Join multiline console.log statements within the route block to inspect the full call
    const logCalls = block.match(/console\.log\([\s\S]*?\);/g) ?? [];
    assert.ok(logCalls.length > 0, 'must contain console.log call');
    for (const call of logCalls) {
      assert.ok(call.includes('ref.id'), 'log call must record ticket id');
      assert.ok(call.includes('category'), 'log call must record category');
      assert.ok(!call.includes('email'), 'log call must not include user email');
      assert.ok(!call.includes('message'), 'log call must not include message body');
    }
    assert.ok(block.includes('SupportReceiptEmailService'), 'POST /api/support/tickets must dispatch receipt email');
    assert.ok(block.includes('receiptSent'), 'POST /api/support/tickets must return receiptSent');
  });

  it('server.ts GET /api/support/tickets requires auth, rate limits, and queries strictly by verified uid', () => {
    const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const match = serverSource.match(
      /app\.get\(\s*['"]\/api\/support\/tickets['"][\s\S]*?(?=app\.(?:get|post|put|delete|use)|$)/,
    );
    assert.ok(match, 'GET /api/support/tickets handler must exist in server.ts');
    const block = match[0];

    const headerLine = block.split('\n')[0];
    assert.ok(headerLine.includes('supportLimiter'), 'GET /api/support/tickets must use supportLimiter');
    assert.ok(
      headerLine.includes('requireAuth({ structuredErrors: true })'),
      'GET /api/support/tickets must require authentication with structuredErrors',
    );
    assert.ok(
      block.includes(".where('uid', '==', uid)"),
      'GET /api/support/tickets must scope queries strictly to verified uid',
    );
    assert.ok(
      block.includes(".orderBy('createdAt', 'desc')"),
      'GET /api/support/tickets must order tickets by createdAt descending',
    );
    assert.ok(
      !block.includes(".where('email'"),
      'GET /api/support/tickets must never query by unverified email',
    );
  });

  it('firestore.rules denies direct client reads/writes on support_tickets and firestore.indexes.json defines uid/createdAt index', () => {
    const rulesSource = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    const ruleMatch = rulesSource.match(/match\s+\/support_tickets\/\{ticketId\}\s*\{([\s\S]*?)\}/);
    assert.ok(ruleMatch, 'firestore.rules must explicitly match /support_tickets/{ticketId}');
    assert.ok(
      ruleMatch[1].includes('allow read, write: if false;'),
      'support_tickets must deny direct client reads and writes',
    );

    const indexesJson = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firestore.indexes.json'), 'utf8'),
    );
    const supportIndex = (indexesJson.indexes || []).find(
      (idx: { collectionGroup?: string }) => idx.collectionGroup === 'support_tickets',
    );
    assert.ok(supportIndex, 'firestore.indexes.json must define a composite index for support_tickets');
    assert.deepStrictEqual(supportIndex.fields, [
      { fieldPath: 'uid', order: 'ASCENDING' },
      { fieldPath: 'createdAt', order: 'DESCENDING' },
    ]);
  });

  it('formats category and status labels consistently', () => {
    assert.strictEqual(getSupportCategoryLabel('parcel_data_issue'), 'Parcel data issue');
    assert.strictEqual(getSupportCategoryLabel('account_deletion'), 'Account deletion');
    assert.strictEqual(getSupportCategoryLabel('unknown'), 'Support request');

    assert.strictEqual(getSupportStatusLabel('open'), 'Open');
    assert.strictEqual(getSupportStatusLabel('in_progress'), 'In progress');
    assert.strictEqual(getSupportStatusLabel('resolved'), 'Resolved');
    assert.strictEqual(getSupportStatusLabel('closed'), 'Closed');
  });
});
