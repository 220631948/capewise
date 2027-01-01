/**
 * ============================================================
 * FILE: src/lib/__tests__/firebaseGoogleOAuth.unit.test.ts
 * PURPOSE:
 *   Unit and static contract tests verifying that baseline Google Sign-In
 *   requests only profile and email scopes, incremental Meet consent requests
 *   only meetings.space.created, and sign-out revocation posts to Google's
 *   OAuth revocation endpoint without blocking on network errors.
 *
 * RESPONSIBILITIES:
 *   - Assert src/lib/firebase.ts baseline googleProvider requests only profile and email
 *   - Assert zero restricted/high-risk Workspace scopes exist in src/lib/firebase.ts
 *   - Assert revokeGoogleAccessToken calls POST https://oauth2.googleapis.com/revoke
 *     and resolves cleanly on network failures or blank tokens
 *
 * ARCHITECTURE ROLE:
 *   Regression suite protecting POPIA/ECTA and Google OAuth scope minimization.
 *
 * KEY ELEMENTS:
 *   - revokeGoogleAccessToken
 *   - GOOGLE_MEET_SPACE_SCOPE
 *   - GOOGLE_OAUTH_REVOKE_ENDPOINT
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/lib/firebase
 *
 * DATA FLOW:
 *   Input: src/lib/firebase.ts source text and mock fetch implementations
 *   Output: assertions on OAuth scopes and revocation HTTP contract
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  GOOGLE_MEET_SPACE_SCOPE,
  GOOGLE_OAUTH_REVOKE_ENDPOINT,
  revokeGoogleAccessToken,
} from '../firebase';

describe('firebase Google OAuth scope minimization and revocation', () => {
  it('requests only profile and email on baseline googleProvider and contains zero forbidden Workspace scopes', () => {
    const firebaseSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/firebase.ts'),
      'utf8'
    );

    const baselineScopes = Array.from(
      firebaseSrc.matchAll(/googleProvider\.addScope\((['"`])([^'"`]+)\1\)/g),
      (m) => m[2]
    );
    assert.deepEqual(baselineScopes, ['profile', 'email']);

    const googleAuthScopes = Array.from(
      firebaseSrc.matchAll(/https:\/\/www\.googleapis\.com\/auth\/[a-z0-9._-]+/gi),
      (m) => m[0]
    );
    assert.deepEqual(
      Array.from(new Set(googleAuthScopes)),
      ['https://www.googleapis.com/auth/meetings.space.created']
    );

    const forbiddenScopes = [
      'auth/gmail.send',
      'auth/contacts.readonly',
      'auth/chat.spaces.readonly',
      'auth/chat.messages',
      'auth/forms.body',
      'auth/forms.responses.readonly',
      'auth/drive.file',
      'auth/spreadsheets',
      'auth/documents',
      'auth/presentations',
      'auth/calendar.events',
      'auth/tasks',
      'auth/meetings.space.readonly',
      'auth/meetings.space.settings',
    ];
    for (const scope of forbiddenScopes) {
      assert.equal(
        firebaseSrc.includes(scope),
        false,
        `src/lib/firebase.ts must not reference forbidden scope "${scope}"`
      );
    }

    assert.equal(
      GOOGLE_MEET_SPACE_SCOPE,
      'https://www.googleapis.com/auth/meetings.space.created'
    );
  });

  it('posts form-encoded token to https://oauth2.googleapis.com/revoke on revokeGoogleAccessToken', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const mockFetch: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response('', { status: 200 });
    };

    await revokeGoogleAccessToken('mock-meet-oauth-session', mockFetch);

    assert.equal(capturedUrl, GOOGLE_OAUTH_REVOKE_ENDPOINT);
    assert.equal(capturedUrl, 'https://oauth2.googleapis.com/revoke');
    assert.equal(capturedInit?.method, 'POST');
    assert.deepEqual(capturedInit?.headers, {
      'Content-Type': 'application/x-www-form-urlencoded',
    });
    assert.equal(capturedInit?.body, 'token=mock-meet-oauth-session');
  });

  it('skips revocation when token is null/blank and never throws on network error', async () => {
    let called = false;
    const noopFetch: typeof fetch = async () => {
      called = true;
      return new Response('', { status: 200 });
    };

    await revokeGoogleAccessToken(null, noopFetch);
    await revokeGoogleAccessToken('   ', noopFetch);
    assert.equal(called, false);

    const failingFetch: typeof fetch = async () => {
      throw new TypeError('Offline');
    };

    await assert.doesNotReject(() =>
      revokeGoogleAccessToken('mock-meet-oauth-session', failingFetch)
    );
  });
});
