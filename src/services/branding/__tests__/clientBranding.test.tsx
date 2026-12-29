/**
 * ============================================================
 * FILE: src/services/branding/__tests__/clientBranding.test.tsx
 * PURPOSE:
 *   Unit and integration tests for multi-tenant branding cache isolation,
 *   composite session keying, keyed in-flight deduplication, race-safe
 *   cache writes, session boundary invalidation, and useTenantBranding()
 *   hook reactivity.
 *
 * RESPONSIBILITIES:
 *   - Verify tenant switching with identical uid isolates cached branding
 *   - Verify concurrent in-flight deduplication for matching composite keys
 *   - Verify overlapping in-flight requests across tenant switches never
 *     leak into or overwrite the new session's cache
 *   - Verify impersonation start/stop and logout clear cached and pending state
 *   - Verify unauthenticated, offline, and non-enterprise fallback safety
 *   - Verify useTenantBranding() re-fetches on uid, tenantId, and impersonation
 *     changes and safely works inside or outside Auth/Impersonation providers
 *   - Verify session boundary callers invoke invalidateTenantBrandingCache()
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit and integration test suite run by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - createMockUser / installMockAuthUser
 *   - deferred promise helper for deterministic overlap testing
 *   - withDom JSDOM + React 19 createRoot/act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:url
 *   - jsdom, react, react-dom/client
 *   - @/lib/firebaseLazy, @/contexts/AuthContext, @/contexts/ImpersonationContext
 *   - ../clientBranding, ../pdfBrandingAdapter
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive multi-tenant branding cache isolation
 *     and hook reactivity test suite.
 * ============================================================
 */

import { afterEach, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ImpersonationContext } from '@/contexts/ImpersonationContext';
import { loadFirebaseModule } from '@/lib/firebaseLazy';
import {
  fetchActiveTenantBranding,
  invalidateTenantBrandingCache,
  useTenantBranding,
} from '../clientBranding';
import { CANONICAL_CAPEWISE_BRANDING } from '../pdfBrandingAdapter';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

interface MockAuthUser {
  uid: string;
  getIdToken: () => Promise<string>;
  getIdTokenResult: () => Promise<{ token: string; claims: Record<string, unknown> }>;
}

function createMockUser(
  uid: string,
  claims: Record<string, unknown>,
  token = `token-${uid}-${String(claims.tenantId ?? 'none')}-${String(claims.impersonatedBy ?? 'none')}`
): MockAuthUser {
  return {
    uid,
    getIdToken: async () => token,
    getIdTokenResult: async () => ({ token, claims }),
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeBrandingResponse(
  agencyName: string,
  primaryColorHex: string,
  options?: { enterpriseEligible?: boolean; customDisclaimer?: string }
): Response {
  return new Response(
    JSON.stringify({
      enterpriseEligible: options?.enterpriseEligible ?? true,
      branding: {
        agencyName,
        primaryColorHex,
        whiteLabeling: true,
        customDisclaimer: options?.customDisclaimer ?? `${agencyName} disclaimer`,
      },
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

let activeMockUser: MockAuthUser | null = null;
let originalCurrentUserDesc: PropertyDescriptor | undefined;
let originalFetch: typeof globalThis.fetch;
let firebaseAuthObj: Record<string, unknown> | null = null;

async function ensureAuthStubInstalled(): Promise<void> {
  if (firebaseAuthObj) return;
  const { auth } = await loadFirebaseModule();
  firebaseAuthObj = auth as unknown as Record<string, unknown>;
  originalCurrentUserDesc = Object.getOwnPropertyDescriptor(firebaseAuthObj, 'currentUser');
  Object.defineProperty(firebaseAuthObj, 'currentUser', {
    configurable: true,
    get: () => activeMockUser,
  });
}

function restoreAuthStub(): void {
  if (!firebaseAuthObj) return;
  if (originalCurrentUserDesc) {
    Object.defineProperty(firebaseAuthObj, 'currentUser', originalCurrentUserDesc);
  } else {
    delete firebaseAuthObj.currentUser;
  }
  firebaseAuthObj = null;
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

async function withDom(
  fn: (harness: {
    container: HTMLElement;
    render: (el: React.ReactElement) => Promise<void>;
    unmount: () => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await fn({
      container,
      render: async (el: React.ReactElement) => {
        await act(async () => {
          root.render(el);
          await flushMicrotasks();
        });
      },
      unmount: async () => {
        await act(async () => {
          root.unmount();
          await flushMicrotasks();
        });
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    g.Event = prev.Event;
    g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  }
}

function makeAuthValue(
  user: MockAuthUser | null,
  claims: Record<string, unknown> | null
) {
  return {
    user: user as unknown as import('firebase/auth').User | null,
    claims,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => user as unknown as import('firebase/auth').User,
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: (claims?.role as string) ?? null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeImpersonationValue(
  isImpersonating: boolean,
  impersonatingAdminUid: string | null = null
) {
  return {
    isImpersonating,
    impersonatingAdminUid,
    impersonatorRole: isImpersonating ? 'super_admin' : null,
    isReadOnly: isImpersonating,
    viewAsToken: null,
    sessionId: null,
    expiresAt: null,
    justification: null,
    targetUser: null,
    impersonateUser: async () => {},
    stopImpersonation: async () => {},
    error: null,
  };
}

describe('clientBranding multi-tenant cache isolation', () => {
  beforeEach(async () => {
    originalFetch = globalThis.fetch;
    await ensureAuthStubInstalled();
    activeMockUser = null;
    invalidateTenantBrandingCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    activeMockUser = null;
    invalidateTenantBrandingCache();
    restoreAuthStub();
  });

  it('isolates cached branding across tenant switches with identical uid within 60s TTL', async () => {
    const requestedTokens: string[] = [];
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const authHeader = new Headers(init?.headers).get('Authorization') ?? '';
      requestedTokens.push(authHeader);
      if (authHeader.includes('tenant-alpha')) {
        return makeBrandingResponse('Alpha Realty', '#112233');
      }
      if (authHeader.includes('tenant-beta')) {
        return makeBrandingResponse('Beta Properties', '#445566');
      }
      return makeBrandingResponse('Unexpected', '#000000');
    }) as typeof fetch;

    // Tenant A
    activeMockUser = createMockUser('same-uid-1', { tenantId: 'tenant-alpha' });
    const firstA = await fetchActiveTenantBranding();
    assert.equal(firstA.displayName, 'Alpha Realty');
    assert.equal(firstA.primaryColorHex, '#112233');
    assert.equal(requestedTokens.length, 1);

    // Cache hit within 60s for same uid + same tenant
    const secondA = await fetchActiveTenantBranding();
    assert.equal(secondA.displayName, 'Alpha Realty');
    assert.equal(requestedTokens.length, 1, 'identical session key should hit cache');

    // Switch tenant while keeping the EXACT same uid (no TTL wait, no manual invalidation)
    activeMockUser = createMockUser('same-uid-1', { tenantId: 'tenant-beta' });
    const firstB = await fetchActiveTenantBranding();
    assert.equal(firstB.displayName, 'Beta Properties');
    assert.equal(firstB.primaryColorHex, '#445566');
    assert.equal(firstB.customDisclaimer, 'Beta Properties disclaimer');
    assert.equal(requestedTokens.length, 2, 'new tenantId must bypass old tenant cache');
  });

  it('deduplicates concurrent in-flight requests for the same composite session key', async () => {
    const deferred = createDeferred<Response>();
    let fetchCount = 0;

    globalThis.fetch = (async () => {
      fetchCount += 1;
      return deferred.promise;
    }) as typeof fetch;

    activeMockUser = createMockUser('uid-dedup', { tenantId: 'tenant-shared' });

    const p1 = fetchActiveTenantBranding();
    const p2 = fetchActiveTenantBranding();
    await flushMicrotasks();

    assert.equal(fetchCount, 1, 'concurrent calls for identical session must share one HTTP request');

    deferred.resolve(makeBrandingResponse('Shared Agency', '#0d9488'));
    const [r1, r2] = await Promise.all([p1, p2]);
    assert.equal(r1.displayName, 'Shared Agency');
    assert.equal(r2.displayName, 'Shared Agency');
  });

  it('prevents overlapping in-flight fetches across a tenant switch from leaking or overwriting cache', async () => {
    const tenantADeferred = createDeferred<Response>();
    const tenantBDeferred = createDeferred<Response>();
    let fetchCalls = 0;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls += 1;
      const authHeader = new Headers(init?.headers).get('Authorization') ?? '';
      if (authHeader.includes('tenant-a')) {
        return tenantADeferred.promise;
      }
      return tenantBDeferred.promise;
    }) as typeof fetch;

    // 1. Start slow request for Tenant A
    activeMockUser = createMockUser('uid-race', { tenantId: 'tenant-a' });
    const reqA = fetchActiveTenantBranding();
    await flushMicrotasks();
    assert.equal(fetchCalls, 1);

    // 2. Switch to Tenant B (same uid) while Tenant A request is still in-flight
    activeMockUser = createMockUser('uid-race', { tenantId: 'tenant-b' });
    const reqB = fetchActiveTenantBranding();
    await flushMicrotasks();
    assert.equal(fetchCalls, 2, 'Tenant B must not join Tenant A in-flight promise');

    // 3. Tenant B resolves first
    tenantBDeferred.resolve(makeBrandingResponse('Beta Estates', '#059669'));
    const resB = await reqB;
    assert.equal(resB.displayName, 'Beta Estates');

    // 4. Slow Tenant A resolves AFTER Tenant B is active
    tenantADeferred.resolve(makeBrandingResponse('Alpha Estates', '#dc2626'));
    await reqA;

    // 5. Subsequent export in Tenant B must still return Beta Estates (from cache)
    const afterB = await fetchActiveTenantBranding();
    assert.equal(afterB.displayName, 'Beta Estates');
    assert.equal(fetchCalls, 2, 'Tenant B cache entry must remain intact');

    // 6. Even switching back to Tenant A must re-fetch because Tenant A late write was rejected
    activeMockUser = createMockUser('uid-race', { tenantId: 'tenant-a' });
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      return makeBrandingResponse('Fresh Alpha', '#0284c7');
    }) as typeof fetch;
    const freshA = await fetchActiveTenantBranding();
    assert.equal(freshA.displayName, 'Fresh Alpha');
    assert.equal(fetchCalls, 3, 'late superseded response must not have populated Tenant A cache');
  });

  it('rejects cache write when invalidateTenantBrandingCache is called while a fetch is in flight', async () => {
    const slowDeferred = createDeferred<Response>();
    let fetchCalls = 0;

    globalThis.fetch = (async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return slowDeferred.promise;
      }
      return makeBrandingResponse('Post-Invalidation Agency', '#0e98d9');
    }) as typeof fetch;

    activeMockUser = createMockUser('uid-inv', { tenantId: 'tenant-inv' });
    const stalePromise = fetchActiveTenantBranding();
    await flushMicrotasks();

    // Invalidate (e.g. logout or settings save) before first fetch completes
    invalidateTenantBrandingCache();

    // First fetch finishes late
    slowDeferred.resolve(makeBrandingResponse('Stale Pre-Invalidation', '#991b1b'));
    await stalePromise;

    // Next fetch must not see the stale pre-invalidation response in cache
    const fresh = await fetchActiveTenantBranding();
    assert.equal(fresh.displayName, 'Post-Invalidation Agency');
    assert.equal(fetchCalls, 2);
  });

  it('isolates impersonation start and stop via impersonatedBy claim and invalidation', async () => {
    let fetchCalls = 0;
    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCalls += 1;
      const authHeader = new Headers(init?.headers).get('Authorization') ?? '';
      if (authHeader.includes('admin-root')) {
        return makeBrandingResponse('Impersonated Customer Co', '#7c3aed');
      }
      return makeBrandingResponse('Direct Workspace Co', '#0284c7');
    }) as typeof fetch;

    // Normal session
    activeMockUser = createMockUser('uid-shared', { tenantId: 'tenant-1' });
    const direct = await fetchActiveTenantBranding();
    assert.equal(direct.displayName, 'Direct Workspace Co');
    assert.equal(fetchCalls, 1);

    // Start impersonation (even if uid/tenantId matched, impersonatedBy changes the composite key)
    invalidateTenantBrandingCache();
    activeMockUser = createMockUser('uid-shared', {
      tenantId: 'tenant-1',
      impersonatedBy: 'admin-root',
    });
    const imp = await fetchActiveTenantBranding();
    assert.equal(imp.displayName, 'Impersonated Customer Co');
    assert.equal(fetchCalls, 2);

    // Stop impersonation
    invalidateTenantBrandingCache();
    activeMockUser = createMockUser('uid-shared', { tenantId: 'tenant-1' });
    const restored = await fetchActiveTenantBranding();
    assert.equal(restored.displayName, 'Direct Workspace Co');
    assert.equal(fetchCalls, 3);
  });

  it('falls back safely to canonical CapeWise branding when logged out, offline, or non-enterprise', async () => {
    // Unauthenticated / logged out
    activeMockUser = null;
    const loggedOut = await fetchActiveTenantBranding();
    assert.equal(loggedOut.displayName, CANONICAL_CAPEWISE_BRANDING.agencyName);
    assert.equal(loggedOut.isWhiteLabeled, false);

    // Offline / network error
    activeMockUser = createMockUser('uid-offline', { tenantId: 'tenant-offline' });
    globalThis.fetch = (async () => {
      throw new Error('Network offline');
    }) as typeof fetch;
    const offline = await fetchActiveTenantBranding();
    assert.equal(offline.displayName, CANONICAL_CAPEWISE_BRANDING.agencyName);
    assert.equal(offline.isWhiteLabeled, false);

    // Non-enterprise tenant
    globalThis.fetch = (async () =>
      makeBrandingResponse('Starter Agency', '#111111', { enterpriseEligible: false })) as typeof fetch;
    const nonEnterprise = await fetchActiveTenantBranding();
    assert.equal(nonEnterprise.displayName, CANONICAL_CAPEWISE_BRANDING.agencyName);
    assert.equal(nonEnterprise.isWhiteLabeled, false);
  });

  it('useTenantBranding refreshes automatically when uid, claims.tenantId, or isImpersonating changes and ignores late responses', async () => {
    const slowAlpha = createDeferred<Response>();
    let fetchCount = 0;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      fetchCount += 1;
      const authHeader = new Headers(init?.headers).get('Authorization') ?? '';
      if (authHeader.includes('tenant-alpha')) {
        return slowAlpha.promise;
      }
      if (authHeader.includes('tenant-beta')) {
        return makeBrandingResponse('Beta Map Print Co', '#059669');
      }
      if (authHeader.includes('tenant-customer')) {
        return makeBrandingResponse('Impersonated Print Co', '#0d9488');
      }
      return makeBrandingResponse('Admin Print Co', '#0284c7');
    }) as typeof fetch;

    const PrintableHarness: React.FC = () => {
      const branding = useTenantBranding();
      return (
        <div data-testid="branding-output">
          <span data-testid="agency-name">{branding.displayName}</span>
          <span data-testid="primary-hex">{branding.primaryColorHex}</span>
        </div>
      );
    };

    await withDom(async ({ container, render }) => {
      // 1. Mount in Tenant A (slow response pending)
      const userAlpha = createMockUser('uid-hook', { tenantId: 'tenant-alpha' });
      activeMockUser = userAlpha;

      await render(
        <AuthContext.Provider value={makeAuthValue(userAlpha, { tenantId: 'tenant-alpha' })}>
          <ImpersonationContext.Provider value={makeImpersonationValue(false)}>
            <PrintableHarness />
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      assert.equal(fetchCount, 1);

      // 2. Switch to Tenant B (same uid!) before Tenant A resolves
      invalidateTenantBrandingCache();
      const userBeta = createMockUser('uid-hook', { tenantId: 'tenant-beta' });
      activeMockUser = userBeta;

      await render(
        <AuthContext.Provider value={makeAuthValue(userBeta, { tenantId: 'tenant-beta' })}>
          <ImpersonationContext.Provider value={makeImpersonationValue(false)}>
            <PrintableHarness />
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      assert.equal(
        container.querySelector('[data-testid="agency-name"]')?.textContent,
        'Beta Map Print Co'
      );

      // 3. Late Tenant A response resolves after Tenant B is mounted — must NOT overwrite state
      await act(async () => {
        slowAlpha.resolve(makeBrandingResponse('Stale Alpha Co', '#dc2626'));
        await flushMicrotasks();
      });

      assert.equal(
        container.querySelector('[data-testid="agency-name"]')?.textContent,
        'Beta Map Print Co',
        'late response from superseded tenant must not overwrite mounted component state'
      );

      // 4. Start impersonation -> hook refreshes automatically
      invalidateTenantBrandingCache();
      const userImp = createMockUser('uid-target', {
        tenantId: 'tenant-customer',
        impersonatedBy: 'admin-1',
      });
      activeMockUser = userImp;

      await render(
        <AuthContext.Provider
          value={makeAuthValue(userImp, { tenantId: 'tenant-customer', impersonatedBy: 'admin-1' })}
        >
          <ImpersonationContext.Provider value={makeImpersonationValue(true, 'admin-1')}>
            <PrintableHarness />
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      assert.equal(
        container.querySelector('[data-testid="agency-name"]')?.textContent,
        'Impersonated Print Co'
      );

      // 5. Stop impersonation -> hook refreshes automatically
      invalidateTenantBrandingCache();
      const userAdmin = createMockUser('admin-1', { tenantId: 'tenant-admin' });
      activeMockUser = userAdmin;

      await render(
        <AuthContext.Provider value={makeAuthValue(userAdmin, { tenantId: 'tenant-admin' })}>
          <ImpersonationContext.Provider value={makeImpersonationValue(false, null)}>
            <PrintableHarness />
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      assert.equal(
        container.querySelector('[data-testid="agency-name"]')?.textContent,
        'Admin Print Co'
      );

      // 6. Logout (user -> null) resets immediately to canonical CapeWise branding without fetching
      const countBeforeLogout = fetchCount;
      invalidateTenantBrandingCache();
      activeMockUser = null;

      await render(
        <AuthContext.Provider value={makeAuthValue(null, null)}>
          <ImpersonationContext.Provider value={makeImpersonationValue(false, null)}>
            <PrintableHarness />
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      assert.equal(
        container.querySelector('[data-testid="agency-name"]')?.textContent,
        CANONICAL_CAPEWISE_BRANDING.agencyName
      );
      assert.equal(fetchCount, countBeforeLogout, 'logout must not issue an extra branding fetch');
    });
  });

  it('useTenantBranding works safely when mounted outside AuthProvider and ImpersonationProvider', async () => {
    const StandaloneHarness: React.FC = () => {
      const explicit = useTenantBranding({
        agencyName: 'Standalone Explicit Co',
        primaryColorHex: '#0284c7',
        whiteLabeling: true,
      });
      const fallback = useTenantBranding();
      return (
        <div>
          <span data-testid="explicit">{explicit.displayName}</span>
          <span data-testid="fallback">{fallback.displayName}</span>
        </div>
      );
    };

    await withDom(async ({ container, render }) => {
      activeMockUser = null;
      await render(<StandaloneHarness />);
      assert.equal(
        container.querySelector('[data-testid="explicit"]')?.textContent,
        'Standalone Explicit Co'
      );
      assert.equal(
        container.querySelector('[data-testid="fallback"]')?.textContent,
        CANONICAL_CAPEWISE_BRANDING.agencyName
      );
    });
  });

  it('wires invalidateTenantBrandingCache across TenantSwitcher, ImpersonationContext, AuthContext, and TenantSettingsPage', () => {
    const tenantSwitcherSrc = fs.readFileSync(
      path.join(ROOT, 'src/components/TenantSwitcher.tsx'),
      'utf8'
    );
    const impersonationSrc = fs.readFileSync(
      path.join(ROOT, 'src/contexts/ImpersonationContext.tsx'),
      'utf8'
    );
    const authSrc = fs.readFileSync(
      path.join(ROOT, 'src/contexts/AuthContext.tsx'),
      'utf8'
    );
    const settingsSrc = fs.readFileSync(
      path.join(ROOT, 'src/pages/app/TenantSettingsPage.tsx'),
      'utf8'
    );

    assert.match(tenantSwitcherSrc, /invalidateTenantBrandingCache\(\)/);
    assert.match(authSrc, /invalidateTenantBrandingCache\(\)/);
    assert.match(settingsSrc, /invalidateTenantBrandingCache\(\)/);

    const impMatches = impersonationSrc.match(/invalidateTenantBrandingCache\(\)/g) ?? [];
    assert.ok(
      impMatches.length >= 2,
      'ImpersonationContext must call invalidateTenantBrandingCache() in both impersonateUser and stopImpersonation'
    );
  });
});
