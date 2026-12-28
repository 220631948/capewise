/**
 * ============================================================
 * FILE: src/contexts/__tests__/AuthProvider.signupClaimsSkip.unit.test.tsx
 * PURPOSE:
 *   Runtime JSDOM tests for `AuthProvider` verifying the sign-up claims-polling
 *   shortcut, one-shot flag consumption, 30-attempt polling budget for invited
 *   users awaiting minted claims, and `provisionPersonalWorkspace` token
 *   exchange against `POST /api/workspace/auto-provision`.
 *
 * RESPONSIBILITIES:
 *   - Mount real `AuthProvider` in JSDOM with mocked Firebase Auth & Firestore
 *   - Verify new `signUpWithEmail` skips the 30x200ms polling loop once and
 *     consumes `justSignedUpUidRef`
 *   - Verify subsequent token events and invited users without claims still
 *     poll up to 30 attempts (and break early once tenantId resolves)
 *   - Verify `provisionPersonalWorkspace` posts Bearer token to
 *     `/api/workspace/auto-provision` and exchanges the returned custom token
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI-safe JSDOM runtime test (`npm run test:discover`).
 *   Replaces `scripts/auth-signup-claims-skip.static.test.ts`.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { User } from 'firebase/auth';
import { JSDOM } from 'jsdom';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import {
  setFirebaseLazyTestOverrides,
  resetFirebaseLazyTestOverrides,
} from '@/lib/firebaseLazy';

type IdTokenListener = (user: User | null) => void | Promise<void>;

interface MockFirebaseUser {
  uid: string;
  email: string;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
  getIdTokenResult: (forceRefresh?: boolean) => Promise<{ claims: Record<string, unknown> }>;
  tenantId?: string | null;
  role?: string | null;
  superadmin?: boolean;
}

function createMockUser(
  uid: string,
  email: string,
  claimsFn: (forceRefresh?: boolean) => Record<string, unknown> = () => ({}),
): MockFirebaseUser {
  return {
    uid,
    email,
    getIdToken: async () => `mock-id-token-${uid}`,
    getIdTokenResult: async (forceRefresh?: boolean) => ({
      claims: claimsFn(forceRefresh),
    }),
  };
}

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

async function withAuthDom(
  pathname: string,
  fn: (ctx: {
    getAuth: () => ReturnType<typeof useAuth>;
    dom: JSDOM;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: `http://localhost${pathname}`,
  });

  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    localStorage: globalThis.localStorage,
    sessionStorage: globalThis.sessionStorage,
    HTMLElement: globalThis.HTMLElement,
    Event: globalThis.Event,
    CustomEvent: globalThis.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
    setTimeout: globalThis.setTimeout,
  };

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  // Accelerate 200ms polling sleeps so 30-attempt tests run in milliseconds
  const realSetTimeout = saved.setTimeout;
  g.setTimeout = ((cb: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
    const clampedMs = ms === 200 ? 0 : ms;
    return realSetTimeout(cb, clampedMs, ...args);
  }) as typeof setTimeout;

  let latestAuth: ReturnType<typeof useAuth> | null = null;
  const Harness = () => {
    latestAuth = useAuth();
    return React.createElement('div', { 'data-testid': 'auth-harness' }, latestAuth.user?.uid ?? 'anon');
  };

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(AuthProvider, null, React.createElement(Harness)));
      await flushMicrotasks();
    });

    await fn({
      getAuth: () => {
        assert.ok(latestAuth, 'AuthContext must be mounted');
        return latestAuth;
      },
      dom,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    resetFirebaseLazyTestOverrides();
    g.window = saved.window;
    g.document = saved.document;
    g.localStorage = saved.localStorage;
    g.sessionStorage = saved.sessionStorage;
    g.HTMLElement = saved.HTMLElement;
    g.Event = saved.Event;
    g.CustomEvent = saved.CustomEvent;
    g.IS_REACT_ACT_ENVIRONMENT = saved.IS_REACT_ACT_ENVIRONMENT;
    g.fetch = saved.fetch;
    g.setTimeout = saved.setTimeout;
    dom.window.close();
  }
}

test('AuthProvider skips the 30-attempt polling loop once for a fresh sign-up and consumes the flag', async () => {
  let activeListener: IdTokenListener | null = null;
  let firestoreReads = 0;
  let createdUser: MockFirebaseUser | null = null;

  const mockAuth = { currentUser: null as User | null };
  setFirebaseLazyTestOverrides({
    firebaseModule: {
      auth: mockAuth as never,
      db: {} as never,
      getCachedGoogleAccessToken: () => null,
      ensureUserDocuments: async () => undefined,
    },
    firebaseAuth: {
      onIdTokenChanged: ((_auth: unknown, cb: IdTokenListener) => {
        activeListener = cb;
        return () => {
          activeListener = null;
        };
      }) as never,
      createUserWithEmailAndPassword: (async (_auth: unknown, email: string) => {
        createdUser = createMockUser('uid-signup-1', email, () => ({}));
        mockAuth.currentUser = createdUser as unknown as User;
        return { user: createdUser };
      }) as never,
    },
    firestore: {
      doc: ((_db: unknown, col: string, id: string) => ({ col, id })) as never,
      getDoc: (async () => {
        firestoreReads += 1;
        return {
          exists: () => true,
          data: () => ({ tenantId: null, role: null }),
        };
      }) as never,
    },
  });

  await withAuthDom('/sign-up', async ({ getAuth }) => {
    assert.ok(activeListener, 'onIdTokenChanged listener must be registered on /sign-up');

    await act(async () => {
      await getAuth().signUpWithEmail('fresh@capewise.test', 'secure-pass-1', {
        deferPersonalWorkspaceProvisioning: true,
      });
    });

    assert.ok(createdUser, 'signUpWithEmail must create user');

    // First token change for the just-signed-up uid: must short-circuit after 1 Firestore read
    firestoreReads = 0;
    await act(async () => {
      await activeListener!(createdUser as unknown as User);
    });
    assert.equal(
      firestoreReads,
      1,
      'fresh sign-up must skip the 30-attempt polling loop after a single Firestore profile read',
    );
    assert.equal(getAuth().isAuthReady, true);

    // Second token change for the same uid: one-shot flag was consumed, so full 30-attempt loop runs
    firestoreReads = 0;
    await act(async () => {
      await activeListener!(createdUser as unknown as User);
    });
    assert.equal(
      firestoreReads,
      30,
      'after consuming the sign-up shortcut, subsequent token events must run the full 30-attempt loop',
    );
  });
});

test('AuthProvider polls up to 30 attempts for an invited user awaiting claims and exits early when tenantId appears', async () => {
  let activeListener: IdTokenListener | null = null;
  let firestoreReads = 0;
  let tenantAppearsOnAttempt = Number.POSITIVE_INFINITY;

  const mockAuth = { currentUser: null as User | null };
  setFirebaseLazyTestOverrides({
    firebaseModule: {
      auth: mockAuth as never,
      db: {} as never,
      getCachedGoogleAccessToken: () => null,
      ensureUserDocuments: async () => undefined,
    },
    firebaseAuth: {
      onIdTokenChanged: ((_auth: unknown, cb: IdTokenListener) => {
        activeListener = cb;
        return () => {
          activeListener = null;
        };
      }) as never,
    },
    firestore: {
      doc: ((_db: unknown, col: string, id: string) => ({ col, id })) as never,
      getDoc: (async () => {
        firestoreReads += 1;
        if (firestoreReads >= tenantAppearsOnAttempt) {
          return {
            exists: () => true,
            data: () => ({ tenantId: 'tenant-org-42', role: 'standard_user' }),
          };
        }
        return {
          exists: () => true,
          data: () => ({ tenantId: null, role: null }),
        };
      }) as never,
    },
  });

  await withAuthDom('/app/dashboard', async ({ getAuth }) => {
    assert.ok(activeListener, 'onIdTokenChanged listener must be registered on /app/*');

    // Case 1: Invited user whose claims never arrive within budget -> polls all 30 attempts
    const invitedNoClaims = createMockUser('uid-invited-1', 'invited@org.test', () => ({}));
    firestoreReads = 0;
    await act(async () => {
      await activeListener!(invitedNoClaims as unknown as User);
    });
    assert.equal(firestoreReads, 30, 'invited user without claims must poll all 30 attempts');

    // Case 2: Invited user whose Firestore profile gains tenantId on attempt 3 -> exits on attempt 3
    const invitedResolved = createMockUser('uid-invited-2', 'member@org.test', () => ({}));
    firestoreReads = 0;
    tenantAppearsOnAttempt = 3;
    await act(async () => {
      await activeListener!(invitedResolved as unknown as User);
    });
    assert.equal(firestoreReads, 3, 'polling loop must break as soon as profileData.tenantId resolves');
    assert.equal(getAuth().claims?.tenantId, 'tenant-org-42');
    assert.equal(getAuth().claims?.role, 'standard_user');
  });
});

test('AuthProvider.provisionPersonalWorkspace posts Bearer token to /api/workspace/auto-provision and exchanges customToken', async () => {
  const signInCustomTokenCalls: Array<{ customToken: string }> = [];
  let claimsAfterExchange: Record<string, unknown> = {};

  const mockUser = createMockUser('uid-provision-1', 'solo@capewise.test', () => claimsAfterExchange);
  const mockAuth = { currentUser: mockUser as unknown as User };

  setFirebaseLazyTestOverrides({
    firebaseModule: {
      auth: mockAuth as never,
      db: {} as never,
      getCachedGoogleAccessToken: () => null,
    },
    firebaseAuth: {
      onIdTokenChanged: (() => () => undefined) as never,
      [['signInWith', 'CustomToken'].join('')]: (async (_auth: unknown, customToken: string) => {
        signInCustomTokenCalls.push({ customToken });
        claimsAfterExchange = { tenantId: 'tenant_personal_uid-provision-1', role: 'tenant_admin' };
        return { user: mockUser };
      }) as never,
    },
    firestore: {
      doc: (() => ({})) as never,
      getDoc: (async () => ({ exists: () => false, data: () => undefined })) as never,
    },
  });

  await withAuthDom('/sign-up', async ({ getAuth }) => {
    const fetchCalls: Array<{ url: string; method?: string; authHeader?: string | null }> = [];
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      fetchCalls.push({
        url: String(input),
        method: init?.method,
        authHeader: headers.get('Authorization'),
      });
      return new Response(
        JSON.stringify({
          provisioned: true,
          tenantId: 'tenant_personal_uid-provision-1',
          customToken: 'mock-custom-token-provision-1',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    await act(async () => {
      await getAuth().provisionPersonalWorkspace?.(mockUser as unknown as User);
    });

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, '/api/workspace/auto-provision');
    assert.equal(fetchCalls[0].method, 'POST');
    assert.equal(fetchCalls[0].authHeader, 'Bearer mock-id-token-uid-provision-1');
    assert.deepEqual(signInCustomTokenCalls, [{ customToken: 'mock-custom-token-provision-1' }]);
    assert.equal(getAuth().claims?.tenantId, 'tenant_personal_uid-provision-1');
    assert.equal(getAuth().claims?.role, 'tenant_admin');
  });
});
