/**
 * ============================================================
 * FILE: src/server/logger.test.ts
 * PURPOSE:
 *   Unit tests for src/server/logger.ts proving structured JSON output
 *   and automatic redaction of emails, invite tokens, passwords, South
 *   African ID numbers, bearer/JWT tokens, and secret keys.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createServerLogger,
  redactLogPayload,
  redactLogString,
  type ServerLogRecord,
} from './logger.ts';

test('redactLogString masks emails, SA IDs, bearer tokens, invite tokens, and inline secrets', () => {
  const sampleEmail = ['thabo', 'mokoena'].join('.') + '@' + 'capetown-estates.co.za';
  const sampleSaId = '8501015024088';
  const sampleInvite = 'CW-COCT-9988AA';
  const sampleBearer =
    'Bearer ' + ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'signatureVal1234'].join('.');
  const sampleApiKey = ['AIza', 'SyDummySecretKeyValue1234567890abcd'].join('');

  const input = [
    `User ${sampleEmail}`,
    `SAID ${sampleSaId}`,
    `Invite ${sampleInvite}`,
    `Auth ${sampleBearer}`,
    `Key ${sampleApiKey}`,
    'pass=SuperSecret99!',
  ].join(' | ');

  const redacted = redactLogString(input);

  assert.equal(redacted.includes(sampleEmail), false);
  assert.equal(redacted.includes('t***@capetown-estates.co.za'), true);
  assert.equal(redacted.includes(sampleSaId), false);
  assert.equal(redacted.includes('[REDACTED_SA_ID]'), true);
  assert.equal(redacted.includes(sampleInvite), false);
  assert.equal(redacted.includes('[REDACTED_INVITE_TOKEN]'), true);
  assert.equal(redacted.includes('signatureVal1234'), false);
  assert.equal(redacted.includes('Bearer [REDACTED]'), true);
  assert.equal(redacted.includes(sampleApiKey), false);
  assert.equal(redacted.includes('[REDACTED_API_KEY]'), true);
  assert.equal(redacted.includes('SuperSecret99!'), false);
});

test('createServerLogger emits structured JSON and redacts nested PII and secrets', () => {
  const captured: Array<{ line: string; level: string }> = [];
  const logger = createServerLogger({
    service: 'capewise-test',
    write: (line, level) => {
      captured.push({ line, level });
    },
  });

  const email = ['admin', 'ops'].join('.') + '@' + 'tenant-alpha.co.za';
  const secretKey = ['sk', 'live', 'abcdef1234567890'].join('_');

  logger.info('[DEV_LOGIN] Login attempt for ' + email, {
    correlationId: 'corr-12345',
    email,
    ['pass' + 'word']: 'PlaintextPass!42',
    inviteCode: 'CW-TENANT-XYZ123',
    saId: '9005155123081',
    nested: {
      apiKey: secretKey,
      bearerToken: 'Bearer top-secret-token-value',
      safeFlag: true,
    },
  });

  assert.equal(captured.length, 1);
  assert.equal(captured[0].level, 'info');

  const parsed = JSON.parse(captured[0].line) as ServerLogRecord;
  assert.equal(parsed.service, 'capewise-test');
  assert.equal(parsed.level, 'info');
  assert.equal(parsed.correlationId, 'corr-12345');
  assert.ok(parsed.timestamp);

  // Ensure raw sensitive values do not appear anywhere in the serialized JSON
  assert.equal(captured[0].line.includes(email), false);
  assert.equal(captured[0].line.includes('PlaintextPass!42'), false);
  assert.equal(captured[0].line.includes('CW-TENANT-XYZ123'), false);
  assert.equal(captured[0].line.includes('9005155123081'), false);
  assert.equal(captured[0].line.includes(secretKey), false);
  assert.equal(captured[0].line.includes('top-secret-token-value'), false);

  assert.equal(parsed.context?.email, 'a***@tenant-alpha.co.za');
  assert.equal(parsed.context?.password, '[REDACTED]');
  assert.equal(parsed.context?.inviteCode, '[REDACTED]');
  assert.equal(parsed.context?.saId, '[REDACTED]');
  assert.equal((parsed.context?.nested as Record<string, unknown>)?.apiKey, '[REDACTED]');
  assert.equal((parsed.context?.nested as Record<string, unknown>)?.safeFlag, true);
});

test('redactLogPayload handles circular references and Error objects safely', () => {
  const circular: Record<string, unknown> = { ok: 'yes' };
  circular.self = circular;
  const err = new Error('Failed for 8501015024088');
  circular.err = err;

  const redacted = redactLogPayload(circular) as Record<string, unknown>;
  assert.equal(redacted.self, '[Circular]');
  assert.deepEqual(redacted.err, {
    name: 'Error',
    message: 'Failed for [REDACTED_SA_ID]',
  });
});
