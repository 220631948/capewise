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
  SERVER_POPIA_PROFILE,
  scrubPopiaText,
} from '../popiaScrubber.ts';
import {
  POSTGRES_SECRET_PATTERN,
  REDACTED_SECRET_TOKEN,
  scrubSentryBreadcrumb,
  scrubSentryEvent,
  scrubSentryText,
  truncateCoordinates,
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

test('scrubSentryEvent recursively scrubs request, extra, contexts, tags, and truncates coordinates', () => {
  const cyclic: Record<string, unknown> = { email: 'cycle@example.com' };
  cyclic.self = cyclic;

  const event = scrubSentryEvent(
    {
      message: 'Parcel lookup at 18.42419, -33.92487 for jan@example.com',
      request: {
        url: 'https://capewise.co.za/api/parcels?lat=-33.92487&lng=18.42419&email=jan@example.com',
        query_string: 'lat=-33.92487&lng=18.42419&phone=0821234567',
        headers: {
          Authorization: SYNTHETIC_BEARER,
          Cookie: 'session=top-secret-cookie',
          'X-Api-Key': 'raw-api-key-value',
          'X-Owner': SYNTHETIC_OWNER_KV,
        },
        cookies: {
          sid: 'abc-secret-session',
        },
        data: {
          center: [18.42419, -33.92487],
          nested: { idNumber: '8001015009087' },
        },
      },
      extra: {
        parcelCoords: [18.42419, -33.92487],
        queryBbox: [18.41234, -33.95678, 18.49876, -33.90123],
        location: { lat: -33.92487, lng: 18.42419, note: 'Call +27821234567' },
        cyclic,
      },
      contexts: {
        parcel: {
          latitude: -33.92487,
          longitude: 18.42419,
          ownerLine: SYNTHETIC_OWNER_KV,
          polygon: [[18.42419, -33.92487], [18.43555, -33.91666]],
        },
      },
      tags: {
        contact: 'admin@example.com',
        coords: '-33.92487, 18.42419',
        safeTag: 'zoning',
      },
    },
    scrubText,
  );

  assert.equal(event.message, 'Parcel lookup at 18.42, -33.92 for [REDACTED EMAIL]');
  assert.equal(
    event.request?.url,
    'https://capewise.co.za/api/parcels?lat=-33.92&lng=18.42&email=[REDACTED EMAIL]',
  );
  assert.equal(event.request?.query_string, 'lat=-33.92&lng=18.42&phone=[REDACTED PHONE]');
  assert.equal(event.request?.headers?.Authorization, REDACTED_SECRET_TOKEN);
  assert.equal(event.request?.headers?.Cookie, REDACTED_SECRET_TOKEN);
  assert.equal(event.request?.headers?.['X-Api-Key'], REDACTED_SECRET_TOKEN);
  assert.equal(event.request?.headers?.['X-Owner'], REDACTED_SECRET_TOKEN);
  assert.deepEqual(event.request?.cookies, { sid: REDACTED_SECRET_TOKEN });
  assert.deepEqual((event.request?.data as any).center, [18.42, -33.92]);
  assert.equal((event.request?.data as any).nested.idNumber, '[REDACTED ID]');

  assert.deepEqual(event.extra?.parcelCoords, [18.42, -33.92]);
  assert.deepEqual(event.extra?.queryBbox, [18.41, -33.96, 18.5, -33.9]);
  assert.deepEqual(event.extra?.location, {
    lat: -33.92,
    lng: 18.42,
    note: 'Call [REDACTED PHONE]',
  });
  assert.equal((event.extra?.cyclic as any).email, '[REDACTED EMAIL]');

  assert.deepEqual(event.contexts?.parcel, {
    latitude: -33.92,
    longitude: 18.42,
    ownerLine: REDACTED_SECRET_TOKEN,
    polygon: [[18.42, -33.92], [18.44, -33.92]],
  });

  assert.deepEqual(event.tags, {
    contact: '[REDACTED EMAIL]',
    coords: '-33.92, 18.42',
    safeTag: 'zoning',
  });
});

test('scrubSentryBreadcrumb and truncateCoordinates sanitize breadcrumb payloads and coordinates', () => {
  assert.deepEqual(truncateCoordinates([18.42419, -33.92487]), [18.42, -33.92]);

  const crumb = scrubSentryBreadcrumb(
    {
      message: `Clicked parcel at 18.42419, -33.92487 for 8001015009087`,
      data: {
        url: 'https://capewise.co.za/api/search?lat=-33.92487&lng=18.42419&email=jan@example.com',
        authorization: SYNTHETIC_BEARER,
        coords: [18.42419, -33.92487],
      },
    },
    scrubText,
  );

  assert.equal(crumb.message, 'Clicked parcel at 18.42, -33.92 for [REDACTED ID]');
  assert.equal(
    crumb.data?.url,
    'https://capewise.co.za/api/search?lat=-33.92&lng=18.42&email=[REDACTED EMAIL]',
  );
  assert.equal(crumb.data?.authorization, REDACTED_SECRET_TOKEN);
  assert.deepEqual(crumb.data?.coords, [18.42, -33.92]);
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
