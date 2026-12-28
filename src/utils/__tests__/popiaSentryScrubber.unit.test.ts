/**
 * ============================================================
 * FILE: src/utils/__tests__/popiaSentryScrubber.unit.test.ts
 * PURPOSE:
 *   Automated unit tests covering the pure POPIA text scrubber
 *   (src/utils/popiaScrubber.ts), pure Sentry event scrubber
 *   (src/utils/sentryScrubber.ts), scrubPopiaData (src/lib/utils.ts),
 *   client Sentry exports (src/lib/sentry.ts), and server Sentry
 *   exports (src/server/sentry.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify SA ID, email, and SA phone redaction across client and server profiles
 *   - Verify null-on-falsy handling for scrubPopiaData in src/lib/utils.ts
 *   - Verify secret redaction across all shared patterns and server postgres:// pattern
 *   - Verify Sentry beforeSend event traversal and user PII stripping on both runtimes
 *   - Enforce zero-dependency purity on src/utils/popiaScrubber.ts and src/utils/sentryScrubber.ts
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test executed by scripts/qa/run-discovered-tests.mjs
 *   under npm run test:all.
 *
 * KEY ELEMENTS:
 *   - scrubPopiaText, CLIENT_POPIA_PROFILE, SERVER_POPIA_PROFILE
 *   - scrubSentryText, scrubSentryEvent, POSTGRES_SECRET_PATTERN
 *   - scrubPopiaData, cn
 *   - scrubText, beforeSendScrubber
 *   - scrubServerText, serverBeforeSendScrubber
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - ../popiaScrubber.ts, ../sentryScrubber.ts
 *   - ../../lib/utils.ts, ../../lib/sentry.ts, ../../server/sentry.ts
 *
 * DATA FLOW:
 *   Input: Synthetic POPIA text, synthetic secret strings, and Sentry-shaped event objects
 *   Output: TAP assertions verifying byte-for-byte redaction contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for split POPIA and Sentry scrubbers.
 *
 * AI AGENT NOTES:
 *   - Construct synthetic secret fixtures dynamically so secret scanners never
 *     flag static credential literals.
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
  CLIENT_POPIA_PROFILE,
  POPIA_SCRUB_KEYS,
  SERVER_POPIA_PROFILE,
  scrubPopiaObject,
  scrubPopiaText,
} from '../popiaScrubber.ts';
import {
  POSTGRES_SECRET_PATTERN,
  scrubSentryEvent,
  scrubSentryText,
} from '../sentryScrubber.ts';
import { cn, scrubPopiaData } from '../../lib/utils.ts';
import { beforeSendScrubber, scrubText } from '../../lib/sentry.ts';
import {
  scrubServerText,
  serverBeforeSendScrubber,
} from '../../server/sentry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Build synthetic test fixtures dynamically so static scanners do not treat them as real credentials.
const SYNTHETIC_GOOGLE_KEY = ['AIza', 'Sy', 'A1B2C3D4E5F6G7H8I9J0K1L2M3N4O5P6Q7R'].join('');
const SYNTHETIC_SK_KEY = ['sk', '-', 'a1b2c3d4e5f6g7h8i9j0k1l2'].join('');
const SYNTHETIC_BEARER = ['Bearer ', 'sample_hdr', '.', 'sample_pay', '.', 'sample_sig'].join('');
const SYNTHETIC_KV_SECRET = ['pass', 'word="demoValue123"'].join('');
const SYNTHETIC_OWNER_KV = 'owner="Jan van der Merwe"';
const SYNTHETIC_POSTGRES_URL = ['postgres://', 'demo_user', ':', 'demo_cred', '@127.0.0.1:5432/capewise'].join('');
const SYNTHETIC_POSTGRES_LOCALHOST_URL = ['postgres://', 'demo_user', ':', 'demo_cred', '@localhost:5432/capewise'].join('');

test('scrubPopiaText applies client and server POPIA profiles with exact tokens and regexes', () => {
  const input = 'ID 8001015009087, email jan.doe@example.co.za, phones 0821234567 and +27821234567';

  assert.equal(
    scrubPopiaText(input, CLIENT_POPIA_PROFILE),
    'ID [REDACTED ID], email [REDACTED EMAIL], phones [REDACTED PHONE] and [REDACTED PHONE]',
  );

  assert.equal(
    scrubPopiaText(input, SERVER_POPIA_PROFILE),
    'ID [REDACTED_ID], email [REDACTED_EMAIL], phones [REDACTED_PHONE] and [REDACTED_PHONE]',
  );

  // Non-13-digit numbers must not be treated as SA ID numbers.
  assert.equal(
    scrubPopiaText('Ref 123456789012 and 12345678901234', CLIENT_POPIA_PROFILE),
    'Ref 123456789012 and 12345678901234',
  );
});

test('scrubPopiaText redacts space- and hyphen-formatted SA phone numbers without corrupting cadastral codes', () => {
  const formatted = [
    'Mobile 082 123 4567',
    'Hyphen 082-123-4567',
    'Intl space +27 82 123 4567',
    'Intl hyphen +27-21-555-1234',
    'Intl zero +27 (0)82 123 4567',
    'Landline 021 555-1234',
  ].join(' | ');

  assert.equal(
    scrubPopiaText(formatted, SERVER_POPIA_PROFILE),
    [
      'Mobile [REDACTED_PHONE]',
      'Hyphen [REDACTED_PHONE]',
      'Intl space [REDACTED_PHONE]',
      'Intl hyphen [REDACTED_PHONE]',
      'Intl zero [REDACTED_PHONE]',
      'Landline [REDACTED_PHONE]',
    ].join(' | '),
  );

  // Zero-padded codes, SG21/SG26 codes, coordinates, and longer numeric IDs must survive untouched.
  const safeCodes = 'SG21 C01600070001234500000, zero 0000012345, long 10821234567, coord -33.9249, 18.4241';
  assert.equal(scrubPopiaText(safeCodes, SERVER_POPIA_PROFILE), safeCodes);
});

test('scrubPopiaObject recursively strips all 11 POPIA_SCRUB_KEYS and scrubs nested strings without mutating input', () => {
  const input = {
    erfNumber: '12345',
    owner: 'Jan van der Merwe',
    ownerName: 'Jan van der Merwe',
    ownerType: 'Individual',
    ownershipCategory: 'Freehold',
    idNumber: '8001015009087',
    owner_id: 'uid-99',
    owner_email: 'jan@example.co.za',
    titleDeedNumber: 'T12345/2020',
    bondAmount: 1500000,
    marketValue: 2500000,
    purchasePrice: 2100000,
    notes: 'Call 082 123 4567 or email agent@example.co.za',
    nested: {
      owner_email: 'nested@example.co.za',
      titleDeedNumber: 'T99999/2021',
      tags: ['zoning:SR1', 'phone +27-82-123-4567'],
    },
  };

  const scrubbed = scrubPopiaObject(input, SERVER_POPIA_PROFILE) as Record<string, unknown>;
  for (const key of POPIA_SCRUB_KEYS) {
    assert.equal(key in scrubbed, false, `expected ${key} to be stripped`);
  }
  assert.equal(scrubbed.erfNumber, '12345');
  assert.equal(scrubbed.notes, 'Call [REDACTED_PHONE] or email [REDACTED_EMAIL]');
  assert.deepEqual(scrubbed.nested, {
    tags: ['zoning:SR1', 'phone [REDACTED_PHONE]'],
  });
  // Input object must remain unmutated.
  assert.equal(input.owner_email, 'jan@example.co.za');
});

test('scrubPopiaText preserves client vs server email regex behavior for + and % local parts', () => {
  const plusEmail = 'Contact alice+tag@example.com and bob%1@example.com';

  // Client regex omits + and % in the local part, preserving exact legacy behavior.
  assert.equal(
    scrubPopiaText(plusEmail, CLIENT_POPIA_PROFILE),
    'Contact alice+[REDACTED EMAIL] and bob%[REDACTED EMAIL]',
  );

  // Server regex includes + and % in the local part.
  assert.equal(
    scrubPopiaText(plusEmail, SERVER_POPIA_PROFILE),
    'Contact [REDACTED_EMAIL] and [REDACTED_EMAIL]',
  );
});

test('scrubPopiaText supports custom POPIA tokens and email regex options', () => {
  const custom = scrubPopiaText('8001015009087 a@b.co 0821234567', {
    tokens: { id: '<ID>', email: '<MAIL>', phone: '<TEL>' },
    emailPattern: /\S+@\S+/g,
  });
  assert.equal(custom, '<ID> <MAIL> <TEL>');
});

test('scrubPopiaData in src/lib/utils.ts preserves null-on-falsy handling and space-separated tokens', () => {
  assert.equal(scrubPopiaData(undefined), null);
  assert.equal(scrubPopiaData(null), null);
  assert.equal(scrubPopiaData(''), null);

  assert.equal(
    scrubPopiaData('Owner 8001015009087 (jan@example.com / +27821234567)'),
    'Owner [REDACTED ID] ([REDACTED EMAIL] / [REDACTED PHONE])',
  );

  // Confirm cn remains intact alongside scrubPopiaData.
  assert.equal(cn('px-2', null, 'px-4'), 'px-4');
});

test('scrubSentryText redacts POPIA data, base secrets, and optional extra secret patterns', () => {
  const payload = [
    'ID=8001015009087',
    'email=jan@example.com',
    'phone=+27821234567',
    `gkey=${SYNTHETIC_GOOGLE_KEY}`,
    `sk=${SYNTHETIC_SK_KEY}`,
    `auth=${SYNTHETIC_BEARER}`,
    SYNTHETIC_KV_SECRET,
    SYNTHETIC_OWNER_KV,
    `db=${SYNTHETIC_POSTGRES_LOCALHOST_URL}`,
  ].join(' | ');

  const withoutExtra = scrubSentryText(payload, { popia: CLIENT_POPIA_PROFILE });
  assert.equal(
    withoutExtra,
    [
      'ID=[REDACTED ID]',
      'email=[REDACTED EMAIL]',
      'phone=[REDACTED PHONE]',
      'gkey=[REDACTED_SECRET]',
      'sk=[REDACTED_SECRET]',
      'auth=[REDACTED_SECRET]',
      '[REDACTED_SECRET]',
      '[REDACTED_SECRET]',
      `db=${SYNTHETIC_POSTGRES_LOCALHOST_URL}`,
    ].join(' | '),
  );

  const withPostgres = scrubSentryText(payload, {
    popia: SERVER_POPIA_PROFILE,
    extraSecretPatterns: [POSTGRES_SECRET_PATTERN],
  });
  assert.equal(
    withPostgres,
    [
      'ID=[REDACTED_ID]',
      'email=[REDACTED_EMAIL]',
      'phone=[REDACTED_PHONE]',
      'gkey=[REDACTED_SECRET]',
      'sk=[REDACTED_SECRET]',
      'auth=[REDACTED_SECRET]',
      '[REDACTED_SECRET]',
      '[REDACTED_SECRET]',
      'db=[REDACTED_SECRET]localhost:5432/capewise',
    ].join(' | '),
  );
});

test('client scrubText and beforeSendScrubber preserve exact client redaction contract', () => {
  assert.equal(scrubText(''), '');
  assert.equal(
    scrubText(`Owner ${SYNTHETIC_OWNER_KV} email=jan@example.com id=8001015009087 db=${SYNTHETIC_POSTGRES_LOCALHOST_URL}`),
    `Owner [REDACTED_SECRET] email=[REDACTED EMAIL] id=[REDACTED ID] db=${SYNTHETIC_POSTGRES_LOCALHOST_URL}`,
  );
  // Legacy client email regex permits numeric TLDs, so cred@127.0.0.1 is matched as an email rather than postgres://.
  assert.equal(
    scrubText(`db=${SYNTHETIC_POSTGRES_URL}`),
    'db=postgres://demo_user:[REDACTED EMAIL]:5432/capewise',
  );

  const event = {
    message: `Failed for jan@example.com with ${SYNTHETIC_BEARER}`,
    exception: {
      values: [
        { value: `Contact +27821234567 ${SYNTHETIC_OWNER_KV}` },
        {},
      ],
    },
    breadcrumbs: [
      {
        message: `Lookup 8001015009087 ${SYNTHETIC_SK_KEY}`,
        data: {
          query: `key="abc12345" 0821234567`,
          statusCode: 500,
          ok: false,
        },
      },
    ],
    user: {
      id: 'user_1234567890abcdef',
      ip_address: '196.25.1.1',
      email: 'jan@example.com',
      username: 'jdoe',
    },
  } as unknown as SentryReact.ErrorEvent;

  const result = beforeSendScrubber(event);
  assert.equal(result, event);
  assert.equal(result?.message, 'Failed for [REDACTED EMAIL] with [REDACTED_SECRET]');
  assert.equal(result?.exception?.values?.[0]?.value, 'Contact [REDACTED PHONE] [REDACTED_SECRET]');
  assert.equal(result?.exception?.values?.[1]?.value, undefined);
  assert.equal(result?.breadcrumbs?.[0]?.message, 'Lookup [REDACTED ID] [REDACTED_SECRET]');
  assert.equal(result?.breadcrumbs?.[0]?.data?.query, '[REDACTED_SECRET] [REDACTED PHONE]');
  assert.equal(result?.breadcrumbs?.[0]?.data?.statusCode, 500);
  assert.equal(result?.breadcrumbs?.[0]?.data?.ok, false);
  assert.equal(result?.user?.id, 'user_123');
  assert.equal('ip_address' in (result?.user ?? {}), false);
  assert.equal('email' in (result?.user ?? {}), false);
  assert.equal('username' in (result?.user ?? {}), false);
});

test('server scrubServerText and serverBeforeSendScrubber preserve exact server redaction contract', () => {
  assert.equal(scrubServerText(''), '');
  assert.equal(
    scrubServerText(
      `Parcel erf 123: ${SYNTHETIC_OWNER_KV}, phone=+27821234567, email=jan+alerts@example.com, SA_ID=8001015009087, key="${SYNTHETIC_GOOGLE_KEY}", db=${SYNTHETIC_POSTGRES_URL}`,
    ),
    'Parcel erf 123: [REDACTED_SECRET], phone=[REDACTED_PHONE], email=[REDACTED_EMAIL], SA_ID=[REDACTED_ID], key="[REDACTED_SECRET]", db=[REDACTED_SECRET]127.0.0.1:5432/capewise',
  );

  const event = {
    message: `DB error at ${SYNTHETIC_POSTGRES_URL} for alice+1@example.com`,
    exception: {
      values: [{ value: `holder='Estate Late' id 8001015009087` }],
    },
    breadcrumbs: [
      {
        message: `Phone 0821234567`,
        data: {
          header: SYNTHETIC_BEARER,
          retries: 2,
        },
      },
    ],
    user: {
      id: 987654321012,
      ip_address: '10.0.0.1',
      email: 'admin@example.com',
      username: 'admin',
    },
  } as unknown as SentryNode.ErrorEvent;

  const result = serverBeforeSendScrubber(event);
  assert.equal(result, event);
  assert.equal(
    result?.message,
    'DB error at [REDACTED_SECRET]127.0.0.1:5432/capewise for [REDACTED_EMAIL]',
  );
  assert.equal(result?.exception?.values?.[0]?.value, '[REDACTED_SECRET] id [REDACTED_ID]');
  assert.equal(result?.breadcrumbs?.[0]?.message, 'Phone [REDACTED_PHONE]');
  assert.equal(result?.breadcrumbs?.[0]?.data?.header, '[REDACTED_SECRET]');
  assert.equal(result?.breadcrumbs?.[0]?.data?.retries, 2);
  assert.equal(result?.user?.id, '98765432');
  assert.equal('ip_address' in (result?.user ?? {}), false);
  assert.equal('email' in (result?.user ?? {}), false);
  assert.equal('username' in (result?.user ?? {}), false);
});

test('scrubSentryEvent leaves nullish user.id untouched while stripping PII fields', () => {
  const event = scrubSentryEvent(
    {
      user: {
        id: null,
        ip_address: '127.0.0.1',
        email: 'user@example.com',
        username: 'user',
      },
    },
    (s) => s,
  );

  assert.equal(event.user?.id, null);
  assert.equal('ip_address' in (event.user ?? {}), false);
  assert.equal('email' in (event.user ?? {}), false);
  assert.equal('username' in (event.user ?? {}), false);
});

test('pure scrubber modules have zero third-party imports and callers do not duplicate regexes', () => {
  const popiaSource = readFileSync(resolve(__dirname, '../popiaScrubber.ts'), 'utf8');
  const sentryScrubberSource = readFileSync(resolve(__dirname, '../sentryScrubber.ts'), 'utf8');
  const utilsSource = readFileSync(resolve(__dirname, '../../lib/utils.ts'), 'utf8');
  const clientSentrySource = readFileSync(resolve(__dirname, '../../lib/sentry.ts'), 'utf8');
  const serverSentrySource = readFileSync(resolve(__dirname, '../../server/sentry.ts'), 'utf8');

  // popiaScrubber.ts must have zero imports at all.
  assert.equal(/^\s*import\s+/m.test(popiaSource), false);

  // sentryScrubber.ts may only import from ./popiaScrubber (no clsx, tailwind-merge, or Sentry SDKs).
  const sentryScrubberImports = [...sentryScrubberSource.matchAll(/^\s*import\s+.*?from\s+['"]([^'"]+)['"]/gm)].map(
    (m) => m[1],
  );
  assert.deepEqual(sentryScrubberImports, ['./popiaScrubber']);

  // None of the three callers should duplicate POPIA or secret regexes.
  for (const source of [utilsSource, clientSentrySource, serverSentrySource]) {
    assert.equal(source.includes('\\b\\d{13}\\b'), false);
    assert.equal(source.includes('(?:\\+27|0)\\d{9}'), false);
    assert.equal(source.includes('AIzaSy'), false);
    assert.equal(source.includes('postgres:\\/\\/'), false);
  }
});
