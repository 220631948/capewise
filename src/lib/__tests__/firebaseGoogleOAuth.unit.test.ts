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
import { GoogleAuthProvider, type User, type UserCredential } from 'firebase/auth';
import {
  GOOGLE_MEET_SPACE_SCOPE,
  GOOGLE_OAUTH_REVOKE_ENDPOINT,
  clearCachedGoogleAccessToken,
  createGoogleMeetProvider,
  getCachedGoogleAccessToken,
  requestGoogleMeetAccess,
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

  it('never calls signInWithPopup inside requestGoogleMeetAccess and configures login_hint with prompt=consent', () => {
    const firebaseSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/lib/firebase.ts'),
      'utf8'
    );

    const reqStart = firebaseSrc.indexOf('export async function requestGoogleMeetAccess');
    const reqEnd = firebaseSrc.indexOf('export async function revokeGoogleAccessToken');
    assert.ok(reqStart > -1 && reqEnd > reqStart, 'requestGoogleMeetAccess block must exist');
    const reqBody = firebaseSrc.slice(reqStart, reqEnd);

    assert.equal(
      reqBody.includes('signInWithPopup'),
      false,
      'requestGoogleMeetAccess must never call signInWithPopup'
    );
    assert.match(reqBody, /reauthenticateWithPopup/);
    assert.match(reqBody, /linkWithPopup/);
    assert.equal(
      firebaseSrc.includes("select_account consent"),
      false,
      'src/lib/firebase.ts must not set prompt: select_account consent for Meet consent'
    );

    const providerWithEmail = createGoogleMeetProvider('planner@capewise.test');
    const paramsWithEmail = providerWithEmail.getCustomParameters();
    assert.equal(paramsWithEmail.prompt, 'consent');
    assert.equal(paramsWithEmail.include_granted_scopes, 'false');
    assert.equal(paramsWithEmail.login_hint, 'planner@capewise.test');

    const providerWithoutEmail = createGoogleMeetProvider(null);
    const paramsWithoutEmail = providerWithoutEmail.getCustomParameters();
    assert.equal(paramsWithoutEmail.prompt, 'consent');
    assert.equal(paramsWithoutEmail.include_granted_scopes, 'false');
    assert.equal('login_hint' in paramsWithoutEmail, false);
  });

  it('rejects requestGoogleMeetAccess when auth.currentUser is null', async () => {
    clearCachedGoogleAccessToken();
    await assert.rejects(
      () => requestGoogleMeetAccess({ currentUser: null }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal((err as { code?: string }).code, 'auth/no-current-user');
        return true;
      }
    );
    assert.equal(getCachedGoogleAccessToken(), null);
  });

  it('uses reauthenticateWithPopup for Google-linked users and linkWithPopup for email/password users with login_hint', async () => {
    clearCachedGoogleAccessToken();
    let reauthCalls = 0;
    let linkCalls = 0;
    let capturedHint = '';

    const googleUser = {
      uid: 'uid-google-1',
      email: 'google.user@capewise.test',
      providerData: [{ providerId: 'google.com' }],
    } as unknown as User;

    const googleToken = await requestGoogleMeetAccess({
      currentUser: googleUser,
      reauthenticate: async (_user, provider) => {
        reauthCalls += 1;
        capturedHint = String((provider as GoogleAuthProvider).getCustomParameters().login_hint ?? '');
        return { user: { uid: 'uid-google-1' } } as UserCredential;
      },
      link: async () => {
        linkCalls += 1;
        return { user: { uid: 'uid-google-1' } } as UserCredential;
      },
      credentialFromResult: () => ({ accessToken: 'mock-meet-token-google' } as never),
    });

    assert.equal(reauthCalls, 1);
    assert.equal(linkCalls, 0);
    assert.equal(capturedHint, 'google.user@capewise.test');
    assert.equal(googleToken, 'mock-meet-token-google');
    assert.equal(getCachedGoogleAccessToken(), 'mock-meet-token-google');

    const emailUser = {
      uid: 'uid-email-2',
      email: 'email.user@capewise.test',
      providerData: [{ providerId: 'password' }],
    } as unknown as User;

    const linkedToken = await requestGoogleMeetAccess({
      currentUser: emailUser,
      reauthenticate: async () => {
        reauthCalls += 1;
        return { user: { uid: 'uid-email-2' } } as UserCredential;
      },
      link: async (_user, provider) => {
        linkCalls += 1;
        capturedHint = String((provider as GoogleAuthProvider).getCustomParameters().login_hint ?? '');
        return { user: { uid: 'uid-email-2' } } as UserCredential;
      },
      credentialFromResult: () => ({ accessToken: 'mock-meet-token-linked' } as never),
    });

    assert.equal(reauthCalls, 1);
    assert.equal(linkCalls, 1);
    assert.equal(capturedHint, 'email.user@capewise.test');
    assert.equal(linkedToken, 'mock-meet-token-linked');
    assert.equal(getCachedGoogleAccessToken(), 'mock-meet-token-linked');
    clearCachedGoogleAccessToken();
  });

  it('rejects UID mismatch and preserves existing cached token without overwriting', async () => {
    clearCachedGoogleAccessToken();
    const activeUser = {
      uid: 'uid-tenant-a',
      email: 'a@tenant-a.test',
      providerData: [{ providerId: 'google.com' }],
    } as unknown as User;

    // Seed an existing valid token for uid-tenant-a
    await requestGoogleMeetAccess({
      currentUser: activeUser,
      reauthenticate: async () => ({ user: { uid: 'uid-tenant-a' } } as UserCredential),
      credentialFromResult: () => ({ accessToken: 'existing-valid-session-token' } as never),
    });
    assert.equal(getCachedGoogleAccessToken(), 'existing-valid-session-token');

    // Simulate a mismatched UID returned by the popup
    await assert.rejects(
      () =>
        requestGoogleMeetAccess({
          currentUser: activeUser,
          reauthenticate: async () => ({ user: { uid: 'uid-tenant-b' } } as UserCredential),
          credentialFromResult: () => ({ accessToken: 'attacker-tenant-b-token' } as never),
        }),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal((err as { code?: string }).code, 'auth/user-mismatch');
        return true;
      }
    );

    assert.equal(getCachedGoogleAccessToken(), 'existing-valid-session-token');

    // Simulate Firebase rejecting with auth/user-mismatch
    await assert.rejects(
      () =>
        requestGoogleMeetAccess({
          currentUser: activeUser,
          reauthenticate: async () => {
            const err = new Error('User mismatch') as Error & { code: string };
            err.code = 'auth/user-mismatch';
            throw err;
          },
        }),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, 'auth/user-mismatch');
        return true;
      }
    );

    assert.equal(getCachedGoogleAccessToken(), 'existing-valid-session-token');
    clearCachedGoogleAccessToken();
  });
});
