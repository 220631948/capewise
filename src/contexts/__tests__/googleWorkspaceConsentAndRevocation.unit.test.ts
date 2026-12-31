/**
 * ============================================================
 * FILE: src/contexts/__tests__/googleWorkspaceConsentAndRevocation.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying baseline Google Sign-In scopes (profile + email only),
 *   best-effort OAuth token revocation on sign-out, AuthContext logout cleanup,
 *   and real parcel flood hazard verification label resolution.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BASELINE_GOOGLE_SCOPES,
  GOOGLE_OAUTH_REVOKE_ENDPOINT,
  GOOGLE_WORKSPACE_SCOPES,
  resolveFloodVerificationStatus,
  revokeGoogleAccessToken,
} from '@/lib/googleWorkspaceScopes';

describe('Google Workspace incremental consent and revocation', () => {
  it('restricts baseline Google Sign-In provider to profile and email only', () => {
    assert.deepEqual([...BASELINE_GOOGLE_SCOPES], ['profile', 'email']);

    const firebaseSource = readFileSync(new URL('../../lib/firebase.ts', import.meta.url), 'utf8');
    // Baseline provider must not register any googleapis.com Workspace scopes
    const embeddedGoogleAuthScopes = Array.from(
      firebaseSource.matchAll(/['"`]([^'"`\s]+)['"`]/g),
      (match) => match[1]
    ).filter((literal) => {
      try {
        const parsed = new URL(literal);
        return parsed.hostname === 'www.googleapis.com' && parsed.pathname.startsWith('/auth/');
      } catch {
        return false;
      }
    });
    assert.deepEqual(
      embeddedGoogleAuthScopes,
      [],
      'firebase.ts must not hardcode Google Workspace scopes on the baseline provider'
    );
    assert.ok(
      firebaseSource.includes('for (const scope of BASELINE_GOOGLE_SCOPES)'),
      'firebase.ts must configure googleProvider using BASELINE_GOOGLE_SCOPES only'
    );
    assert.ok(
      firebaseSource.includes('export async function requestGoogleWorkspaceScopes'),
      'firebase.ts must expose incremental requestGoogleWorkspaceScopes helper'
    );
  });

  it('maps each Workspace feature to minimal per-feature scopes', () => {
    assert.deepEqual([...GOOGLE_WORKSPACE_SCOPES.MEET], [
      'https://www.googleapis.com/auth/meetings.space.created',
    ]);
    assert.deepEqual([...GOOGLE_WORKSPACE_SCOPES.GMAIL_SEND], [
      'https://www.googleapis.com/auth/gmail.send',
    ]);
    assert.deepEqual([...GOOGLE_WORKSPACE_SCOPES.CONTACTS_READ], [
      'https://www.googleapis.com/auth/contacts.readonly',
    ]);
    assert.deepEqual([...GOOGLE_WORKSPACE_SCOPES.CHAT_READ], [
      'https://www.googleapis.com/auth/chat.spaces.readonly',
    ]);
    assert.deepEqual([...GOOGLE_WORKSPACE_SCOPES.CHAT_SEND], [
      'https://www.googleapis.com/auth/chat.messages',
    ]);
  });

  it('posts form-encoded token to https://oauth2.googleapis.com/revoke on revocation', async () => {
    let calledUrl = '';
    let calledMethod = '';
    let calledContentType = '';
    let calledBody = '';

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calledUrl = String(input);
      calledMethod = init?.method ?? '';
      calledContentType = (init?.headers as Record<string, string>)?.['Content-Type'] ?? '';
      calledBody = String(init?.body ?? '');
      return new Response('', { status: 200 });
    }) as typeof fetch;

    const ok = await revokeGoogleAccessToken('mock-google-session-credential', {
      fetchImpl: mockFetch,
    });

    assert.equal(ok, true);
    assert.equal(calledUrl, GOOGLE_OAUTH_REVOKE_ENDPOINT);
    assert.equal(calledMethod, 'POST');
    assert.equal(calledContentType, 'application/x-www-form-urlencoded');
    assert.equal(calledBody, 'token=mock-google-session-credential');
  });

  it('does not throw or block sign-out when revocation fails or token is empty', async () => {
    assert.equal(await revokeGoogleAccessToken(null), false);
    assert.equal(await revokeGoogleAccessToken('   '), false);

    const failingFetch = (async () => {
      throw new Error('Network offline');
    }) as unknown as typeof fetch;

    const networkResult = await revokeGoogleAccessToken('mock-google-session-credential', {
      fetchImpl: failingFetch,
    });
    assert.equal(networkResult, false);

    const errorStatusFetch = (async () => new Response('invalid_token', { status: 400 })) as typeof fetch;
    const statusResult = await revokeGoogleAccessToken('mock-google-session-credential', {
      fetchImpl: errorStatusFetch,
    });
    assert.equal(statusResult, false);
  });

  it('ensures AuthContext logout revokes Google OAuth token and clears in-memory state in finally', () => {
    const authContextSource = readFileSync(new URL('../AuthContext.tsx', import.meta.url), 'utf8');
    assert.ok(
      authContextSource.includes('await signOutUser({ tokenToRevoke })'),
      'AuthContext.logout must pass tokenToRevoke to signOutUser'
    );
    assert.ok(
      authContextSource.includes('grantedGoogleScopesRef.current = []'),
      'AuthContext.logout must clear grantedGoogleScopesRef in memory'
    );
    assert.ok(
      authContextSource.includes('useAppStore.getState().logout()'),
      'AuthContext.logout must clear Zustand store state even if revocation fails'
    );
    // Ensure access token and granted scopes are never persisted to browser storage
    assert.equal(
      /localStorage\.setItem\([^)]*(googleAccessToken|grantedGoogleScopes)/.test(authContextSource),
      false,
      'AuthContext must never persist Google OAuth tokens or scopes to localStorage'
    );
    assert.equal(
      /sessionStorage\.setItem\([^)]*(googleAccessToken|grantedGoogleScopes)/.test(authContextSource),
      false,
      'AuthContext must never persist Google OAuth tokens or scopes to sessionStorage'
    );
  });

  it('resolves real parcel flood verification status or falls back to Not verified', () => {
    assert.equal(resolveFloodVerificationStatus(null), 'Not verified');
    assert.equal(resolveFloodVerificationStatus(undefined), 'Not verified');
    assert.equal(resolveFloodVerificationStatus({}), 'Not verified');
    assert.equal(resolveFloodVerificationStatus({ floodRisk: '   ' }), 'Not verified');
    assert.equal(
      resolveFloodVerificationStatus({ floodRisk: '1-in-50 year floodplain' }),
      '1-in-50 year floodplain'
    );
    assert.equal(
      resolveFloodVerificationStatus({ hazards: { flood: 'Low (verified CoCT layer)' } }),
      'Low (verified CoCT layer)'
    );
  });
});
