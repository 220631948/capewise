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

test('scrubSentryEvent recursively scrubs request, extra, contexts, tags, spans, and truncates coordinates', () => {
  const event = {
    transaction: `GET /api/parcels?email=jan@example.com&id=8001015009087`,
    request: {
      url: `https://app.capewise.co.za/api/parcels?phone=+27821234567`,
      query_string: `owner="Jane Doe"&token="${SYNTHETIC_SK_KEY}"`,
      headers: {
        Authorization: 'Basic dXNlcjpwYXNz',
        Cookie: 'session=abc123; theme=dark',
        'X-Api-Key': 'raw-api-key-value',
        'X-Custom-Note': `Contact jan@example.com`,
      },
      cookies: {
        session: 'secret-cookie-value',
      },
      data: {
        owner: '8001015009087',
        coordinates: [18.42419, -33.92487],
        polygon: [[[18.42419, -33.92487], [18.43678, -33.93123]]],
      },
    },
    extra: {
      nested: {
        contact: '0821234567',
        secret: SYNTHETIC_BEARER,
        centroid: [18.42419, -33.92487],
        bbox: [18.41111, -33.94444, 18.43333, -33.91111],
      },
    },
    contexts: {
      parcel: {
        ownerEmail: 'owner@example.co.za',
        lat: -33.92487,
        lng: 18.42419,
        point: [18.42419, -33.92487],
      },
    },
    tags: {
      caller: 'alice@example.com',
      sa_id: '8001015009087',
    },
    spans: [
      {
        op: 'http.client',
        description: `POST /api/dossier?email=jan@example.com`,
        data: {
          headers: { authorization: 'Bearer tok.en.sig' },
          coordinates: [18.42419, -33.92487],
          note: `Call +27821234567`,
        },
        tags: {
          api_key: SYNTHETIC_GOOGLE_KEY,
        },
      },
    ],
  };

  const result = scrubSentryEvent(event, scrubText);

  assert.equal(result.transaction, 'GET /api/parcels?email=[REDACTED EMAIL]&id=[REDACTED ID]');
  assert.equal(result.request.url, 'https://app.capewise.co.za/api/parcels?phone=[REDACTED PHONE]');
  assert.ok(!String(result.request.query_string).includes('Jane Doe'));
  assert.ok(!String(result.request.query_string).includes(SYNTHETIC_SK_KEY));
  assert.equal(result.request.headers.Authorization, '[REDACTED_SECRET]');
  assert.equal(result.request.headers.Cookie, '[REDACTED_SECRET]');
  assert.equal(result.request.headers['X-Api-Key'], '[REDACTED_SECRET]');
  assert.equal(result.request.headers['X-Custom-Note'], 'Contact [REDACTED EMAIL]');
  assert.equal(result.request.cookies.session, '[REDACTED_SECRET]');
  assert.equal(result.request.data.owner, '[REDACTED ID]');
  assert.deepEqual(result.request.data.coordinates, [18.42, -33.92]);
  assert.deepEqual(result.request.data.polygon, [[[18.42, -33.92], [18.44, -33.93]]]);

  assert.equal(result.extra.nested.contact, '[REDACTED PHONE]');
  assert.equal(result.extra.nested.secret, '[REDACTED_SECRET]');
  assert.deepEqual(result.extra.nested.centroid, [18.42, -33.92]);
  assert.deepEqual(result.extra.nested.bbox, [18.41, -33.94, 18.43, -33.91]);

  assert.equal(result.contexts.parcel.ownerEmail, '[REDACTED EMAIL]');
  assert.equal(result.contexts.parcel.lat, -33.92);
  assert.equal(result.contexts.parcel.lng, 18.42);
  assert.deepEqual(result.contexts.parcel.point, [18.42, -33.92]);

  assert.equal(result.tags.caller, '[REDACTED EMAIL]');
  assert.equal(result.tags.sa_id, '[REDACTED ID]');

  assert.equal(result.spans[0].description, 'POST /api/dossier?email=[REDACTED EMAIL]');
  assert.equal(result.spans[0].data.headers.authorization, '[REDACTED_SECRET]');
  assert.deepEqual(result.spans[0].data.coordinates, [18.42, -33.92]);
  assert.equal(result.spans[0].data.note, 'Call [REDACTED PHONE]');
  assert.equal(result.spans[0].tags.api_key, '[REDACTED_SECRET]');
});

test('scrubSentryBreadcrumb scrubs nested data, headers, and coordinates without throwing on circular or frozen refs', () => {
  const circular: Record<string, unknown> = {
    email: 'jan@example.com',
    coords: [18.42419, -33.92487],
  };
  circular.self = circular;

  const frozen = Object.freeze({ readonlyText: 'jan@example.com' });
  const throwingGetter: Record<string, unknown> = {};
  Object.defineProperty(throwingGetter, 'boom', {
    enumerable: true,
    get() {
      throw new Error('getter explosion');
    },
  });

  const breadcrumb = {
    message: `Fetched 8001015009087 ${SYNTHETIC_BEARER}`,
    data: {
      circular,
      frozen,
      throwingGetter,
      headers: { Cookie: 'sid=xyz' },
    },
  };

  assert.doesNotThrow(() => {
    scrubSentryBreadcrumb(breadcrumb, scrubText);
  });

  assert.equal(breadcrumb.message, 'Fetched [REDACTED ID] [REDACTED_SECRET]');
  assert.equal(circular.email, '[REDACTED EMAIL]');
  assert.deepEqual(circular.coords, [18.42, -33.92]);
  assert.equal(breadcrumb.data.headers.Cookie, '[REDACTED_SECRET]');
  assert.deepEqual(truncateCoordinates([18.42419, -33.92487]), [18.42, -33.92]);
});
