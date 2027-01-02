/**
 * ============================================================
 * FILE: scripts/commercial-checkout-buyer-email.static.test.ts
 * PURPOSE:
 *   Static regression guard for the commercial checkout activation path.
 *   CommercialSnapshotCheckoutModal used to send `buyerEmail: ''` with the
 *   comment "Collected at payment provider; not required upfront". The server
 *   rejects a falsy buyerEmail with 400 MISSING_CHECKOUT_FIELDS, so every
 *   checkout POST failed before getPaymentGateway() was ever reached - no
 *   payment session, webhook entitlement, or artifact download had ever run
 *   for any user. The fix collects a real email, prefilled from the signed-in
 *   account, and validates it before the session request is spent.
 *
 * RESPONSIBILITIES:
 *   - Require the client to send a non-empty buyerEmail derived from state
 *   - Require an email validation check that gates the checkout CTA
 *   - Require the session-request dependency array to include the email, so a
 *     stale closure cannot reintroduce the empty-string payload
 *   - Pin the server-side required-field guard itself: it must not be relaxed
 *     to make checkout conveniently succeed
 *
 * ARCHITECTURE ROLE:
 *   Runs under npm run test:authz alongside the other *.static.test.ts
 *   guards. Static source-text analysis only; no server is started, no
 *   payment gateway is touched, no network.
 *
 * KEY ELEMENTS:
 *   - stripComments: comment-aware preprocessing so assertions never match
 *     documentation that merely names the field
 *   - CLIENT_PATH / SERVER_PATH / MOUNT_PATHS: the files under guard
 *   - EMPTY_BUYER_EMAIL_RE / PAYLOAD_RE / VALIDATION_RE / CTA_RE / DEPS_RE
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - src/components/commercial/CommercialSnapshotCheckoutModal.tsx
 *   - src/components/map/RightDetailDrawer.tsx
 *   - src/components/planning/permitwise/FeasibilityDossierExportModal.tsx
 *   - server.ts (the checkout session route body)
 *
 * DATA FLOW:
 *   Input: the four source files, read as text, never imported
 *   Output: TAP assertions; non-zero exit when the empty-string payload or a
 *     relaxed server guard reappears
 *
 * CHANGE NOTES:
 *   - 2026-11-28 (growth/reliability loop C10): introduced alongside the fix.
 *
 * AI AGENT NOTES:
 *   - Do not weaken these into bare substring checks that would still pass
 *     with the fix inside a comment, a dead branch, or a docstring.
 *   - The server assertions are the point of the file, not an afterthought:
 *     the cheap way to unblock checkout is to delete the guard, and that
 *     breaks createCheckoutSession, the payment webhook and the concierge
 *     fulfilment route, all of which consume buyerEmail.
 *   - The dependency assertion is load-bearing: with a stale closure the
 *     payload can still be an empty string while every other assertion holds.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const CLIENT_PATH = join(
  here, '..', 'src', 'components', 'commercial', 'CommercialSnapshotCheckoutModal.tsx',
);
const SERVER_PATH = join(here, '..', 'server.ts');
const MOUNT_PATHS = [
  join(here, '..', 'src', 'components', 'map', 'RightDetailDrawer.tsx'),
  join(here, '..', 'src', 'components', 'planning', 'permitwise', 'FeasibilityDossierExportModal.tsx'),
  join(here, '..', 'src', 'pages', 'app', 'ParcelDetailPage.tsx'),
];

/** Strip block and line comments in a single pass so /* inside a // comment cannot swallow code. */
function stripComments(text: string): string {
  return text.replace(
    /\/\*[\s\S]*?\*\/|(^|[^:])\/\/.*$/gm,
    (match, prefix?: string) => (match.startsWith('/*') ? '' : (prefix ?? '')),
  );
}

const client = stripComments(readFileSync(CLIENT_PATH, 'utf8'));
const server = stripComments(readFileSync(SERVER_PATH, 'utf8'));
const mounts = MOUNT_PATHS.map((path) => stripComments(readFileSync(path, 'utf8')));

const EMPTY_BUYER_EMAIL_RE = /buyerEmail\s*:\s*(''|""|\[\s*\]|\{\s*\})/;
const PAYLOAD_RE = /buyerEmail\s*:\s*buyerEmail\s*\.\s*trim\s*\(\)/;
const VALIDATION_RE = /const\s+buyerEmailValid\s*=\s*\/[^\/\n]*@[^\/\n]*\/\s*\.\s*test\s*\(\s*buyerEmail\s*\.\s*trim\s*\(\s*\)\s*\)/;
const CTA_RE = /disabled=\{[^}]*buyerEmailValid/;
const DEPS_RE = /\[\s*selectedProfile\s*,\s*erfNumber\s*,\s*selectedSuburb\s*,\s*buyerEmail\s*\]/;
const PREFILL_RE = /setBuyerEmail\s*\(\s*user(?:\.|\?\.)\s*email\s*\)/;

const SERVER_GUARD_RE = /if\s*\(\s*!profile\s*\|\|\s*!erfNumber\s*\|\|\s*!suburb\s*\|\|\s*!buyerEmail\s*\|\|\s*!returnUrl\s*\|\|\s*!cancelUrl\s*\)/;
const SERVER_MISSING_RE = /MISSING_CHECKOUT_FIELDS/;
const SERVER_400_RE = /status\(400\)/;

test('the client never sends an empty-string buyerEmail', () => {
  assert.doesNotMatch(
    client,
    EMPTY_BUYER_EMAIL_RE,
    'buyerEmail must come from state, not an empty literal; the server rejects a falsy value with 400',
  );
});

test('the checkout payload sends the trimmed buyer email', () => {
  assert.match(client, PAYLOAD_RE, 'the snapshot POST must send buyerEmail: buyerEmail.trim()');
});

test('a buyer email validation check exists', () => {
  assert.match(client, VALIDATION_RE, 'buyerEmailValid must be derived from a real email pattern');
});

test('the checkout CTA is gated on a valid buyer email', () => {
  assert.match(client, CTA_RE, 'the pay button must stay disabled until the email validates');
});

test('the buyer email is prefilled from the signed-in account', () => {
  assert.match(client, PREFILL_RE, 'signed-in users must not retype the email they already have');
});

test('the session-request closure cannot go stale', () => {
  assert.match(
    client,
    DEPS_RE,
    'handleCreateSession must list buyerEmail in its dependency array or a stale closure can resend the empty payload',
  );
});

test('the server still requires a buyer email', () => {
  assert.match(
    server,
    SERVER_GUARD_RE,
    'the required-field guard is load-bearing for createCheckoutSession, the payment webhook and the concierge route; it must not be relaxed to make checkout succeed',
  );
});

test('a missing buyer email still fails closed with 400', () => {
  assert.match(server, SERVER_MISSING_RE, 'MISSING_CHECKOUT_FIELDS must remain the failure code');
  assert.match(server, SERVER_400_RE, 'the failure must remain a 400, not a permissive 2xx');
});

for (const [index, source] of mounts.entries()) {
  test(`mount site ${index + 1} passes the signed-in user to the checkout modal`, () => {
    assert.match(
      source,
      /<CommercialSnapshotCheckoutModal[\s\S]{0,200}?user=\{/,
      'the modal needs the account email to prefill; without it every guest has to type one and every signed-in user has to retype theirs',
    );
  });
}