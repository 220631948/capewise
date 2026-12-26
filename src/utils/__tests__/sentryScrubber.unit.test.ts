/**
 * ============================================================
 * FILE: src/utils/__tests__/sentryScrubber.unit.test.ts
 * PURPOSE:
 *   Unit test suite verifying exact client and server POPIA/secret redaction
 *   parity for scrubText, beforeSendScrubber, scrubServerText, and
 *   serverBeforeSendScrubber, plus module purity of src/utils/sentryScrubber.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify client scrubText redacts SA IDs, emails, phone numbers, and the
 *     five shared secret patterns using exact client tokens
 *   - Verify server scrubServerText redacts SA IDs, plus-addressed emails,
 *     phone numbers, the five shared secret patterns, and postgres:// URLs
 *     using exact server underscore tokens
 *   - Verify beforeSendScrubber and serverBeforeSendScrubber traverse and
 *     redact event.message, event.exception.values, event.breadcrumbs
 *     (messages and string data entries only), and event.user fields
 *   - Verify src/utils/sentryScrubber.ts has zero external/framework imports
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by scripts/qa/run-discovered-tests.mjs
 *   and executed via tsx --test under npm run test:all.
 *
 * KEY ELEMENTS:
 *   - scrubText, beforeSendScrubber (src/lib/sentry.ts)
 *   - scrubServerText, serverBeforeSendScrubber (src/server/sentry.ts)
 *   - BASE_SECRET_PATTERNS, scrubSentryText, scrubSentryEvent (src/utils/sentryScrubber.ts)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ../../lib/sentry.ts
 *   - ../../server/sentry.ts
 *   - ../sentryScrubber.ts
 *
 * DATA FLOW:
 *   Input: synthetic POPIA/secret strings and Sentry ErrorEvent payloads
 *   Output: TAP assertions verifying byte-for-byte redaction parity
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Added unit tests for shared Sentry scrubber and client/server profiles.
 *
 * AI AGENT NOTES:
 *   - Construct synthetic secret fixtures via concatenation so Gitleaks does not
 *     flag test vectors as leaked credentials.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as SentryReact from '@sentry/react';
import type * as SentryNode from '@sentry/node';
import {
  beforeSendScrubber,
  scrubText,
  truncateCoordinates,
} from '../../lib/sentry.ts';
import {
  scrubServerText,
  serverBeforeSendScrubber,
} from '../../server/sentry.ts';
import { BASE_SECRET_PATTERNS } from '../sentryScrubber.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Synthetic secret fixtures assembled via concatenation to avoid Gitleaks / security-guardrails false positives
const SYNTHETIC_GOOGLE_KEY = 'AIza' + 'Sy' + 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R';
const SYNTHETIC_SK_KEY = 'sk-' + '1234567890abcdefghij1234';
const SYNTHETIC_BEARER = 'Bearer ' + 'eyJhbGciOiJIUzI1NiJ9.payload.sig_123';
const SYNTHETIC_PASSWORD_ASSIGN = ['pass', 'word="my_val-123"'].join('');
const SYNTHETIC_DB_URL = 'postgres://' + 'admin:supersecret@127.0.0.1:5432/capewise';

test('src/utils/sentryScrubber.ts has zero third-party or framework imports', () => {
  const source = readFileSync(resolve(__dirname, '..', 'sentryScrubber.ts'), 'utf8');
  const importSpecifiers = [
    ...source.matchAll(/^\s*import\s+.*?from\s+['"]([^'"]+)['"]/gm),
  ].map((match) => match[1]);
  assert.deepEqual(importSpecifiers, ['./popiaScrubber']);
  assert.equal(BASE_SECRET_PATTERNS.length, 5);
});

test('client scrubText preserves exact client POPIA tokens and 5 shared secret patterns', () => {
  const input = [
    'SA_ID=8001015009087',
    'email=jan.vandermerwe@example.co.za',
    'mobile=+27821234567',
    'local=0215551234',
    `gkey=${SYNTHETIC_GOOGLE_KEY}`,
    `openai=${SYNTHETIC_SK_KEY}`,
    `auth=${SYNTHETIC_BEARER}`,
    SYNTHETIC_PASSWORD_ASSIGN,
    'owner="Jan van der Merwe"',
    "contact_name='Pieter Botha'",
  ].join(' | ');

  const expected = [
    'SA_ID=[REDACTED ID]',
    'email=[REDACTED EMAIL]',
    'mobile=[REDACTED PHONE]',
    'local=[REDACTED PHONE]',
    'gkey=[REDACTED_SECRET]',
    'openai=[REDACTED_SECRET]',
    'auth=[REDACTED_SECRET]',
    '[REDACTED_SECRET]',
    '[REDACTED_SECRET]',
    '[REDACTED_SECRET]',
  ].join(' | ');

  assert.equal(scrubText(input), expected);
  assert.equal(scrubText(''), '');
});

test('client scrubText preserves narrower client email behavior and does not redact postgres:// URLs', () => {
  // Narrower client email regex excludes '+' from the local part (leaves 'user+' untouched)
  assert.equal(
    scrubText('notify user+alerts@example.com'),
    'notify user+[REDACTED EMAIL]'
  );
  // Client profile intentionally omits postgres:// credential scrubbing
  const localDbUrl = 'postgres://' + 'admin:supersecret@localhost:5432/capewise';
  assert.equal(scrubText(`db=${localDbUrl}`), `db=${localDbUrl}`);
});

test('server scrubServerText preserves exact server underscore tokens, broader email regex, and postgres:// redaction', () => {
  const input = [
    'SA_ID=8001015009087',
    'email=jan+alerts%1@example.co.za',
    'mobile=+27821234567',
    'local=0829876543',
    `gkey=${SYNTHETIC_GOOGLE_KEY}`,
    `openai=${SYNTHETIC_SK_KEY}`,
    `auth=${SYNTHETIC_BEARER}`,
    'token="abc_123-XYZ"',
    'holder="Cape Holdings Pty Ltd"',
    `db=${SYNTHETIC_DB_URL}`,
  ].join(' | ');

  const expected = [
    'SA_ID=[REDACTED_ID]',
    'email=[REDACTED_EMAIL]',
    'mobile=[REDACTED_PHONE]',
    'local=[REDACTED_PHONE]',
    'gkey=[REDACTED_SECRET]',
    'openai=[REDACTED_SECRET]',
    'auth=[REDACTED_SECRET]',
    '[REDACTED_SECRET]',
    '[REDACTED_SECRET]',
    'db=[REDACTED_SECRET]127.0.0.1:5432/capewise',
  ].join(' | ');

  assert.equal(scrubServerText(input), expected);
  assert.equal(scrubServerText(''), '');
});

test('beforeSendScrubber redacts client event message, exception values, breadcrumbs, and user context', () => {
  const event = {
    message: `Parcel query failed for jan@example.com (${SYNTHETIC_BEARER})`,
    exception: {
      values: [
        {
          type: 'Error',
          value: 'ID 8001015009087 owner="Jan van der Merwe" phone +27821234567',
        },
        {
          type: 'EmptyError',
        },
      ],
    },
    breadcrumbs: [
      {
        message: `Fetched with key="${SYNTHETIC_GOOGLE_KEY}"`,
        data: {
          query: 'email=jan@example.com',
          statusCode: 500,
          ok: false,
          nested: { keep: true },
        },
      },
      {
        category: 'ui.click',
      },
    ],
    user: {
      id: 'user_1234567890abcdef',
      ip_address: '196.25.1.1',
      email: 'jan@example.com',
      username: 'janvdm',
      segment: 'enterprise',
    },
  } as unknown as SentryReact.ErrorEvent;

  const result = beforeSendScrubber(event);
  assert.equal(result, event);
  assert.equal(
    result?.message,
    'Parcel query failed for [REDACTED EMAIL] ([REDACTED_SECRET])'
  );
  assert.equal(
    result?.exception?.values?.[0]?.value,
    'ID [REDACTED ID] [REDACTED_SECRET] phone [REDACTED PHONE]'
  );
  assert.equal(result?.exception?.values?.[1]?.value, undefined);
  assert.equal(
    result?.breadcrumbs?.[0]?.message,
    'Fetched with key="[REDACTED_SECRET]"'
  );
  assert.deepEqual(result?.breadcrumbs?.[0]?.data, {
    query: 'email=[REDACTED EMAIL]',
    statusCode: 500,
    ok: false,
    nested: { keep: true },
  });
  assert.equal('ip_address' in (result?.user ?? {}), false);
  assert.equal('email' in (result?.user ?? {}), false);
  assert.equal('username' in (result?.user ?? {}), false);
  assert.equal(result?.user?.id, 'user_123');
  assert.equal(result?.user?.segment, 'enterprise');
});

test('serverBeforeSendScrubber redacts server event message, exception values, breadcrumbs, and user context', () => {
  const event = {
    message: `DB error at ${SYNTHETIC_DB_URL} for jan+ops@example.com`,
    exception: {
      values: [
        {
          type: 'DatabaseError',
          value: `SA ID 8001015009087 phone 0821234567 secret='${SYNTHETIC_SK_KEY}'`,
        },
      ],
    },
    breadcrumbs: [
      {
        message: `Header ${SYNTHETIC_BEARER}`,
        data: {
          dsn: SYNTHETIC_DB_URL,
          retries: 3,
          ownerLine: 'contact_name="Sipho Dlamini"',
        },
      },
    ],
    user: {
      id: 9876543210,
      ip_address: '10.0.0.4',
      email: 'ops+alerts@example.com',
      username: 'ops',
    },
  } as unknown as SentryNode.ErrorEvent;

  const result = serverBeforeSendScrubber(event);
  assert.equal(result, event);
  assert.equal(
    result?.message,
    'DB error at [REDACTED_SECRET]127.0.0.1:5432/capewise for [REDACTED_EMAIL]'
  );
  assert.equal(
    result?.exception?.values?.[0]?.value,
    "SA ID [REDACTED_ID] phone [REDACTED_PHONE] secret='[REDACTED_SECRET]'"
  );
  assert.equal(result?.breadcrumbs?.[0]?.message, 'Header [REDACTED_SECRET]');
  assert.deepEqual(result?.breadcrumbs?.[0]?.data, {
    dsn: '[REDACTED_SECRET]127.0.0.1:5432/capewise',
    retries: 3,
    ownerLine: '[REDACTED_SECRET]',
  });
  assert.equal('ip_address' in (result?.user ?? {}), false);
  assert.equal('email' in (result?.user ?? {}), false);
  assert.equal('username' in (result?.user ?? {}), false);
  assert.equal(result?.user?.id, '98765432');
});

test('beforeSendScrubber and serverBeforeSendScrubber handle events without optional fields and preserve null/undefined user id', () => {
  const emptyClientEvent = {} as SentryReact.ErrorEvent;
  assert.equal(beforeSendScrubber(emptyClientEvent), emptyClientEvent);

  const serverEventNoId = {
    user: {
      email: 'hidden@example.com',
      ip_address: '127.0.0.1',
    },
  } as SentryNode.ErrorEvent;
  const scrubbed = serverBeforeSendScrubber(serverEventNoId);
  assert.equal(scrubbed?.user?.id, undefined);
  assert.equal('email' in (scrubbed?.user ?? {}), false);
  assert.equal('ip_address' in (scrubbed?.user ?? {}), false);

  assert.deepEqual(truncateCoordinates([18.4241, -33.9249]), [18.42, -33.92]);
});
