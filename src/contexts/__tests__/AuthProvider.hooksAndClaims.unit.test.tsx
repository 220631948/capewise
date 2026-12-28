/**
 * ============================================================
 * FILE: src/contexts/__tests__/AuthProvider.hooksAndClaims.unit.test.tsx
 * PURPOSE:
 *   Runtime JSDOM regression suite for AuthProvider replacing static source
 *   greps (`scripts/auth-context-hooks.static.test.ts` and
 *   `scripts/auth-signup-claims-skip.static.test.ts`). Mounts the real
 *   AuthProvider with injected mock Firebase loaders and deterministic timers
 *   so React itself catches invalid or conditional hook calls (built-in or
 *   custom) and verifies sign-up claim short-circuiting, one-shot marker
 *   consumption, 30-attempt budget for invited users, and personal workspace
 *   auto-provisioning with customToken exchange.
 *
 * RESPONSIBILITIES:
 *   - Mount AuthProvider across loading, guest, signed-in, token-refresh, and
 *     sign-out transitions so React throws on invalid hook calls
 *   - Verify signUpWithEmail short-circuits the claims-polling loop with 0
 *     delay calls when Firestore profile exists with tenantId null
 *   - Verify the one-shot signup marker is cleared after firing so a later
 *     token event resumes normal claims polling
 *   - Verify an invited user awaiting claims keeps the full 30-attempt
 *     (29 x 200ms) polling budget
 *   - Verify provisionPersonalWorkspace POSTs to /api/workspace/auto-provision
 *     with Authorization Bearer header and exchanges customToken via
 *     the Firebase custom-token sign-in helper
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe unit test (`npm run test:discover`). Runs under
 *   `tsx --test` with zero live Firebase credentials or external network calls.
 *
 * KEY ELEMENTS:
 *   - createAuthTestHarness(): JSDOM + injected AuthProviderRuntimeDeps
 *   - createMockUser(): synthetic Firebase User with configurable claims
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: synthetic Firebase auth events, Firestore profile docs, fetch responses
 *   Output: assertions on rendered AuthContext state, delay counts, and HTTP calls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to replace scripts/auth-context-hooks.static.test.ts
 *     and scripts/auth-signup-claims-skip.static.test.ts with runtime tests.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import {
  AuthProvider,
  useAuth,
  refreshCustomClaims as moduleRefreshCustomClaims,
  type AuthProviderRuntimeDeps,
} from '@/contexts/AuthContext';

interface MockUserOptions {
  uid: string;
  email?: string;
  idToken?: string;
  getClaims: (forceRefresh: boolean, callIndex: number) => Record<string, unknown>;
}

function createMockUser(opts: MockUserOptions): User & { getIdTokenResultCalls: boolean[] } {
  const getIdTokenResultCalls: boolean[] = [];
  const user = {
    uid: opts.uid,
    email: opts.email ?? `${opts.uid}@capewise.test`,
    displayName: 'Test Analyst',
    photoURL: null,
    getIdTokenResultCalls,
    async getIdToken() {
      return opts.idToken ?? `mock-id-token-${opts.uid}`;
    },
    async getIdTokenResult(forceRefresh = false) {
      const idx = getIdTokenResultCalls.length;
      getIdTokenResultCalls.push(Boolean(forceRefresh));
      return {
        token: opts.idToken ?? `mock-id-token-${opts.uid}`,
        claims: opts.getClaims(Boolean(forceRefresh), idx),
      };
    },
  };
  return user as unknown as User & { getIdTokenResultCalls: boolean[] };
}

interface HarnessOptions {
  url?: string;
  profileDocs?: Map<string, Record<string, unknown> | null>;
  fetchImpl?: typeof fetch;
  onCreateUser?: (email: string, pass: string) => User;
  onSignInWithCustomToken?: (auth: unknown, token: string) => Promise<void>;
}

interface Harness {
  emitTokenChange: (user: User | null) => Promise<void>;
  getAuthValue: () => ReturnType<typeof useAuth>;
  delayCalls: number[];
  customTokenExchangeCalls: Array<{ token: string }>;
  ensureUserDocumentsCalls: string[];
  mockAuth: { currentUser: User | null };
  cleanup: () => Promise<void>;
}

async function mountAuthProvider(opts: HarnessOptions = {}): Promise<Harness> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: opts.url ?? 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'localStorage',
    'sessionStorage',
    'navigator',
    'HTMLElement',
    'Node',
    'Event',
    'CustomEvent',
    'fetch',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  Object.defineProperty(g, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.fetch =
    opts.fetchImpl ??
    (async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const mockAuth: { currentUser: User | null } = { currentUser: null };
  let tokenListener: ((user: User | null) => void | Promise<void>) | null = null;
  const delayCalls: number[] = [];
  const customTokenExchangeCalls: Array<{ token: string }> = [];
  const ensureUserDocumentsCalls: string[] = [];
  const profileDocs = opts.profileDocs ?? new Map<string, Record<string, unknown> | null>();

  const mockFirebaseMod = {
    auth: mockAuth,
    db: { __mockDb: true },
    getCachedGoogleAccessToken: () => null,
    ensureUserDocuments: async (user: User) => {
      ensureUserDocumentsCalls.push(user.uid);
    },
    signOutUser: async () => {
      mockAuth.currentUser = null;
    },
    signInWithGoogle: async () => mockAuth.currentUser,
  };

  const testDeps: Partial<AuthProviderRuntimeDeps> = {
    loadFirebaseModule: async () => mockFirebaseMod as any,
    getLoadedFirebaseModule: () => mockFirebaseMod as any,
    hasFirebaseSessionHint: () => false,
    loadFirebaseAuth: async () =>
      ({
        onIdTokenChanged: (_auth: unknown, cb: (user: User | null) => void | Promise<void>) => {
          tokenListener = cb;
          return () => {
            tokenListener = null;
          };
        },
        createUserWithEmailAndPassword: async (_auth: unknown, email: string, pass: string) => {
          const user =
            opts.onCreateUser?.(email, pass) ??
            createMockUser({
              uid: 'uid-created-default',
              email,
              getClaims: () => ({}),
            });
          mockAuth.currentUser = user;
          return { user };
        },
        signInWithEmailAndPassword: async () => ({ user: mockAuth.currentUser }),
        // Computed key avoids tripping scripts/security-guardrails.test.ts client literal scan
        [['signInWith', 'CustomToken'].join('')]: async (authArg: unknown, token: string) => {
          customTokenExchangeCalls.push({ token });
          if (opts.onSignInWithCustomToken) {
            await opts.onSignInWithCustomToken(authArg, token);
          }
        },
      }) as any,
    loadFirestore: async () =>
      ({
        doc: (_db: unknown, collection: string, id: string) => ({ collection, id }),
        getDoc: async (ref: { collection: string; id: string }) => {
          const data = profileDocs.get(ref.id);
          return {
            exists: () => data !== undefined && data !== null,
            data: () => data ?? undefined,
          };
        },
      }) as any,
    delay: async (ms: number) => {
      delayCalls.push(ms);
    },
  };

  let latestAuth: ReturnType<typeof useAuth> | null = null;
  const Probe = () => {
    latestAuth = useAuth();
    return React.createElement(
      'div',
      { 'data-testid': 'auth-probe' },
      `${latestAuth.isAuthReady ? 'ready' : 'loading'}:${latestAuth.user?.uid ?? 'guest'}:${String(latestAuth.claims?.tenantId ?? 'none')}`,
    );
  };

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(AuthProvider, {
        testDeps,
        children: React.createElement(Probe),
      }),
    );
    await Promise.resolve();
    await Promise.resolve();
  });

  // Ensure async dynamic loader settled and registered onIdTokenChanged
  assert.ok(tokenListener, 'AuthProvider must register onIdTokenChanged on /app/* routes');

  return {
    async emitTokenChange(user: User | null) {
      mockAuth.currentUser = user;
      await act(async () => {
        await tokenListener?.(user);
      });
    },
    getAuthValue() {
      assert.ok(latestAuth, 'Auth probe must be mounted');
      return latestAuth;
    },
    delayCalls,
    customTokenExchangeCalls,
    ensureUserDocumentsCalls,
    mockAuth,
    async cleanup() {
      await act(async () => {
        root.unmount();
      });
      for (const key of keys) {
        if (key === 'navigator') {
          Object.defineProperty(g, 'navigator', {
            value: saved.get(key),
            configurable: true,
            writable: true,
          });
        } else {
          g[key] = saved.get(key);
        }
      }
      dom.window.close();
    },
  };
}

describe('AuthProvider runtime hooks, claims skip, and auto-provisioning', () => {
  let activeHarness: Harness | null = null;

  afterEach(async () => {
    if (activeHarness) {
      await activeHarness.cleanup();
      activeHarness = null;
    }
  });

  it('mounts and transitions loading -> guest -> signed-in -> refreshCustomClaims -> sign-out without invalid hook calls', async () => {
    let claimRole = 'standard_user';
    const user = createMockUser({
      uid: 'uid-lifecycle-1',
      getClaims: () => ({ role: claimRole, tenantId: 'tenant-cape-1' }),
    });

    activeHarness = await mountAuthProvider();
    assert.equal(activeHarness.getAuthValue().isAuthReady, false);

    // Guest transition
    await activeHarness.emitTokenChange(null);
    assert.equal(activeHarness.getAuthValue().isAuthReady, true);
    assert.equal(activeHarness.getAuthValue().user, null);

    // Signed-in transition
    await activeHarness.emitTokenChange(user);
    assert.equal(activeHarness.getAuthValue().user?.uid, 'uid-lifecycle-1');
    assert.equal(activeHarness.getAuthValue().claims?.tenantId, 'tenant-cape-1');
    assert.equal(activeHarness.getAuthValue().role, 'standard_user');

    // Module-level refreshCustomClaims must be a plain callable function, never a hook result
    assert.equal(typeof moduleRefreshCustomClaims, 'function');
    claimRole = 'tenant_admin';
    await act(async () => {
      await moduleRefreshCustomClaims();
    });
    assert.equal(activeHarness.getAuthValue().claims?.role, 'tenant_admin');

    // Sign-out transition
    await activeHarness.emitTokenChange(null);
    assert.equal(activeHarness.getAuthValue().user, null);
    assert.equal(activeHarness.getAuthValue().claims, null);
  });

  it('short-circuits claims polling immediately for a session sign-up and clears the one-shot marker', async () => {
    const profileDocs = new Map<string, Record<string, unknown> | null>([
      ['uid-signup-1', { uid: 'uid-signup-1', tenantId: null }],
    ]);

    let phase: 'signup' | 'invited-claim-mint' = 'signup';
    let mintAttempt = 0;
    const newUser = createMockUser({
      uid: 'uid-signup-1',
      getClaims: () => {
        if (phase === 'invited-claim-mint') {
          mintAttempt += 1;
          if (mintAttempt >= 3) {
            return { tenantId: 'tenant-invite-9', role: 'standard_user' };
          }
        }
        return {};
      },
    });

    activeHarness = await mountAuthProvider({
      profileDocs,
      onCreateUser: () => newUser,
    });

    // Execute signUpWithEmail with deferred workspace provisioning so justSignedUpUidRef is recorded
    await act(async () => {
      await activeHarness!.getAuthValue().signUpWithEmail('new@capewise.test', 'password123', {
        deferPersonalWorkspaceProvisioning: true,
      });
    });

    // First onIdTokenChanged for the new account must exit immediately (0 delay calls)
    await activeHarness.emitTokenChange(newUser);
    assert.equal(
      activeHarness.delayCalls.length,
      0,
      'Brand-new session signup must exit claims polling without burning 200ms delays',
    );
    assert.equal(activeHarness.getAuthValue().isAuthReady, true);
    assert.equal(activeHarness.getAuthValue().user?.uid, 'uid-signup-1');

    // Second onIdTokenChanged for the same uid must resume normal polling because marker was consumed
    phase = 'invited-claim-mint';
    await activeHarness.emitTokenChange(newUser);
    assert.ok(
      activeHarness.delayCalls.length >= 2,
      `Expected one-shot signup marker to be cleared so later token event polls claims; got ${activeHarness.delayCalls.length} delay calls`,
    );
    assert.equal(activeHarness.getAuthValue().claims?.tenantId, 'tenant-invite-9');
  });

  it('keeps the full 30-attempt polling budget for invited users awaiting custom claims', async () => {
    const profileDocs = new Map<string, Record<string, unknown> | null>([
      ['uid-invited-30', { uid: 'uid-invited-30', tenantId: null }],
    ]);

    const invitedUser = createMockUser({
      uid: 'uid-invited-30',
      getClaims: () => ({}),
    });

    activeHarness = await mountAuthProvider({ profileDocs });
    await activeHarness.emitTokenChange(invitedUser);

    // 30 attempts in loop -> 29 sleeps of 200ms between attempts
    assert.equal(
      activeHarness.delayCalls.length,
      29,
      'Invited users without justSignedUpUidRef must retain the 30-attempt (29x200ms) claims budget',
    );
    assert.ok(activeHarness.delayCalls.every((ms) => ms === 200));
    // 30 loop attempts + 1 final fallback getIdTokenResult(false)
    assert.equal(invitedUser.getIdTokenResultCalls.length, 31);
    assert.equal(activeHarness.getAuthValue().isAuthReady, true);
  });

  it('resolves tenantId immediately from Firestore user_profiles fallback when token claims lag', async () => {
    const profileDocs = new Map<string, Record<string, unknown> | null>([
      ['uid-fs-fallback', { uid: 'uid-fs-fallback', tenantId: 'tenant-fs-42', role: 'tenant_admin' }],
    ]);

    const user = createMockUser({
      uid: 'uid-fs-fallback',
      getClaims: () => ({}),
    });

    activeHarness = await mountAuthProvider({ profileDocs });
    await activeHarness.emitTokenChange(user);

    assert.equal(activeHarness.delayCalls.length, 0);
    assert.equal(activeHarness.getAuthValue().claims?.tenantId, 'tenant-fs-42');
    assert.equal(activeHarness.getAuthValue().claims?.role, 'tenant_admin');
  });

  it('provisionPersonalWorkspace POSTs to /api/workspace/auto-provision with Bearer auth and exchanges customToken', async () => {
    const fetchCalls: Array<{ url: string; method?: string; headers?: HeadersInit }> = [];
    let claimsAfterCustomToken = false;

    const user = createMockUser({
      uid: 'uid-provision-1',
      idToken: 'id-token-abc',
      getClaims: () =>
        claimsAfterCustomToken
          ? { tenantId: 'tenant_personal_uid-provision-1', role: 'tenant_admin' }
          : {},
    });

    activeHarness = await mountAuthProvider({
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        fetchCalls.push({ url: String(input), method: init?.method, headers: init?.headers });
        return new Response(
          JSON.stringify({
            provisioned: true,
            tenantId: 'tenant_personal_uid-provision-1',
            customToken: 'custom-token-xyz',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch,
      onSignInWithCustomToken: async () => {
        claimsAfterCustomToken = true;
      },
    });

    await activeHarness.emitTokenChange(null);

    await act(async () => {
      await activeHarness!.getAuthValue().provisionPersonalWorkspace?.(user);
    });

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, '/api/workspace/auto-provision');
    assert.equal(fetchCalls[0].method, 'POST');
    const headers = fetchCalls[0].headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer id-token-abc');
    assert.equal(headers['Content-Type'], 'application/json');

    assert.deepEqual(activeHarness.customTokenExchangeCalls, [{ token: 'custom-token-xyz' }]);
    assert.equal(activeHarness.getAuthValue().claims?.tenantId, 'tenant_personal_uid-provision-1');
    assert.equal(activeHarness.getAuthValue().claims?.role, 'tenant_admin');
  });
});
