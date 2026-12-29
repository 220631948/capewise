/**
 * ============================================================
 * FILE: src/contexts/__tests__/TenantBrandingContext.unit.test.tsx
 * PURPOSE:
 *   Unit and component tests for TenantBrandingProvider, useTenantBranding,
 *   useTenantBrandingContext, stateless fetchTenantBranding, and non-React
 *   pdfGenerator fallback behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify session-scoped branding load keyed by uid, tenantId, and impersonation
 *   - Verify immediate reset to canonical CapeWise branding and AbortController
 *     cancellation on tenant switch, impersonation toggle, and logout
 *   - Verify manual refreshBranding() updates mounted consumers after settings save
 *   - Verify context value memoization prevents re-renders on unrelated AuthContext updates
 *   - Verify safe canonical fallback outside TenantBrandingProvider and in pdfGenerator
 *   - Verify mounted printable report components update reactively across session transitions
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite under src/contexts/__tests__/.
 *
 * KEY ELEMENTS:
 *   - withDom JSDOM + react-dom/client harness
 *   - Deferred promise helpers for deterministic race/abort testing
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/contexts/AuthContext, @/contexts/ImpersonationContext
 *   - @/contexts/TenantBrandingContext
 *   - @/services/branding/clientBranding, @/services/branding/pdfBrandingAdapter
 *   - @/utils/pdfGenerator, @/components/deals/dossier/DealMemoPDFReport
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created comprehensive provider lifecycle, abort, memoization,
 *     and component integration tests.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { ImpersonationContext } from '@/contexts/ImpersonationContext';
import {
  TenantBrandingProvider,
  useTenantBranding,
  useTenantBrandingContext,
  type TenantBrandingContextValue,
} from '@/contexts/TenantBrandingContext';
import {
  CANONICAL_DEFAULT_BRANDING,
  fetchTenantBranding,
  type FetchTenantBrandingOptions,
} from '@/services/branding/clientBranding';
import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import type { ResolvedPdfBranding } from '@/services/branding/types';
import { buildPropertyPDFReportBytes } from '@/utils/pdfGenerator';
import { DealMemoPDFReport } from '@/components/deals/dossier/DealMemoPDFReport';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

interface DomHarness {
  container: HTMLElement;
  render: (element: React.ReactElement) => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/test',
  });

  const keys = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'MouseEvent',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {};
  for (const k of keys) {
    saved[k] = g[k];
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await fn({
      container,
      render: async (element: React.ReactElement) => {
        await act(async () => {
          root.render(element);
        });
      },
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const k of keys) {
      if (saved[k] === undefined) {
        delete g[k];
      } else {
        g[k] = saved[k];
      }
    }
    dom.window.close();
  }
}

function makeAuthValue(opts: {
  uid: string | null;
  tenantId?: string | null;
  googleAccessToken?: string | null;
  loading?: boolean;
}) {
  const user = opts.uid
    ? ({
        uid: opts.uid,
        getIdToken: async () => `id-token-${opts.uid}-${opts.tenantId ?? 'none'}`,
      } as unknown as import('firebase/auth').User)
    : null;

  const claims = opts.tenantId ? { tenantId: opts.tenantId, role: 'tenant_admin' } : null;

  return {
    user,
    claims,
    loading: opts.loading ?? false,
    isAuthReady: true,
    googleAccessToken: opts.googleAccessToken ?? null,
    signInWithGoogle: async () => user!,
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: opts.uid ? 'tenant_admin' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeImpersonationValue(impersonatingAdminUid: string | null) {
  return {
    isImpersonating: Boolean(impersonatingAdminUid),
    impersonatingAdminUid,
    impersonatorRole: impersonatingAdminUid ? 'super_admin' : null,
    isReadOnly: Boolean(impersonatingAdminUid),
    impersonateUser: async () => {},
    stopImpersonation: async () => {},
    error: null,
  };
}

const ALPHA_BRANDING = resolvePdfBranding(
  {
    agencyName: 'Alpha Atlantic Realty',
    primaryColorHex: '#0d9488',
    whiteLabeling: true,
    customDisclaimer: 'Alpha Atlantic Advisory Notice',
  },
  { enterpriseEligible: true }
);

const BETA_BRANDING = resolvePdfBranding(
  {
    agencyName: 'Beta Peninsula Properties',
    primaryColorHex: '#059669',
    whiteLabeling: true,
    customDisclaimer: 'Beta Peninsula Advisory Notice',
  },
  { enterpriseEligible: true }
);

const IMPERSONATED_BRANDING = resolvePdfBranding(
  {
    agencyName: 'Customer Estates Cape Town',
    primaryColorHex: '#1d4ed8',
    whiteLabeling: true,
  },
  { enterpriseEligible: true }
);

describe('TenantBrandingProvider and clientBranding', () => {
  it('resets branding immediately, aborts stale fetches, and loads new branding on tenant switch with same uid', async () => {
    await withDom(async ({ container, render }) => {
      const fetchCalls: Array<{
        signal?: AbortSignal;
        deferred: Deferred<ResolvedPdfBranding>;
      }> = [];

      const mockFetchBranding = (options?: FetchTenantBrandingOptions) => {
        const deferred = createDeferred<ResolvedPdfBranding>();
        fetchCalls.push({ signal: options?.signal, deferred });
        return deferred.promise;
      };

      let latestCtx: TenantBrandingContextValue | null = null;
      const Inspector: React.FC = () => {
        const ctx = useTenantBrandingContext();
        const branding = useTenantBranding();
        latestCtx = ctx;
        return React.createElement(
          'div',
          { 'data-testid': 'branding-view' },
          `${branding.displayName}|loading=${String(ctx.loading)}`
        );
      };

      const renderTree = (tenantId: string) => (
        <AuthContext.Provider value={makeAuthValue({ uid: 'user-same-uid', tenantId })}>
          <ImpersonationContext.Provider value={makeImpersonationValue(null)}>
            <TenantBrandingProvider fetchBranding={mockFetchBranding}>
              <Inspector />
            </TenantBrandingProvider>
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      // 1. Mount on tenant-alpha
      await render(renderTree('tenant-alpha'));
      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0].signal?.aborted, false);
      assert.equal(
        container.textContent,
        `${CANONICAL_DEFAULT_BRANDING.displayName}|loading=true`
      );

      // 2. Resolve tenant-alpha branding
      await act(async () => {
        fetchCalls[0].deferred.resolve(ALPHA_BRANDING);
        await fetchCalls[0].deferred.promise;
      });
      assert.equal(container.textContent, 'Alpha Atlantic Realty|loading=false');
      assert.equal((await latestCtx!.getActiveBranding()).displayName, 'Alpha Atlantic Realty');

      // 3. Switch to tenant-beta with the SAME uid
      await render(renderTree('tenant-beta'));
      assert.equal(fetchCalls.length, 2);
      // Immediately reset to canonical branding while tenant-beta is in flight
      assert.equal(
        container.textContent,
        `${CANONICAL_DEFAULT_BRANDING.displayName}|loading=true`
      );

      // 4. Switch to tenant-gamma BEFORE tenant-beta resolves -> tenant-beta MUST be aborted
      await render(renderTree('tenant-gamma'));
      assert.equal(fetchCalls.length, 3);
      assert.equal(fetchCalls[1].signal?.aborted, true, 'superseded tenant-beta fetch must be aborted');
      assert.equal(fetchCalls[2].signal?.aborted, false);

      // Even if stale tenant-beta promise resolves late, it must be ignored
      await act(async () => {
        fetchCalls[1].deferred.resolve(ALPHA_BRANDING);
        await fetchCalls[1].deferred.promise;
      });
      assert.equal(
        container.textContent,
        `${CANONICAL_DEFAULT_BRANDING.displayName}|loading=true`,
        'aborted tenant fetch must never overwrite state'
      );

      // 5. Resolve active tenant-gamma fetch
      await act(async () => {
        fetchCalls[2].deferred.resolve(BETA_BRANDING);
        await fetchCalls[2].deferred.promise;
      });
      assert.equal(container.textContent, 'Beta Peninsula Properties|loading=false');
      assert.equal((await latestCtx!.getActiveBranding()).displayName, 'Beta Peninsula Properties');
    });
  });

  it('resets branding and reloads automatically when admin impersonation starts and stops', async () => {
    await withDom(async ({ container, render }) => {
      const fetchCalls: Array<{
        signal?: AbortSignal;
        deferred: Deferred<ResolvedPdfBranding>;
      }> = [];

      const mockFetchBranding = (options?: FetchTenantBrandingOptions) => {
        const deferred = createDeferred<ResolvedPdfBranding>();
        fetchCalls.push({ signal: options?.signal, deferred });
        return deferred.promise;
      };

      const Inspector: React.FC = () => {
        const branding = useTenantBranding();
        return React.createElement('span', null, branding.displayName);
      };

      const renderTree = (uid: string, tenantId: string, adminUid: string | null) => (
        <AuthContext.Provider value={makeAuthValue({ uid, tenantId })}>
          <ImpersonationContext.Provider value={makeImpersonationValue(adminUid)}>
            <TenantBrandingProvider fetchBranding={mockFetchBranding}>
              <Inspector />
            </TenantBrandingProvider>
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      // Admin session
      await render(renderTree('admin-1', 'tenant-admin', null));
      await act(async () => {
        fetchCalls[0].deferred.resolve(ALPHA_BRANDING);
        await fetchCalls[0].deferred.promise;
      });
      assert.equal(container.textContent, 'Alpha Atlantic Realty');

      // Start impersonating customer user (even if same tenantId, impersonatingAdminUid changes key)
      await render(renderTree('customer-1', 'tenant-customer', 'admin-1'));
      assert.equal(fetchCalls.length, 2);
      assert.equal(container.textContent, CANONICAL_DEFAULT_BRANDING.displayName);

      await act(async () => {
        fetchCalls[1].deferred.resolve(IMPERSONATED_BRANDING);
        await fetchCalls[1].deferred.promise;
      });
      assert.equal(container.textContent, 'Customer Estates Cape Town');

      // Stop impersonation -> immediately resets and fetches admin branding
      await render(renderTree('admin-1', 'tenant-admin', null));
      assert.equal(fetchCalls.length, 3);
      assert.equal(container.textContent, CANONICAL_DEFAULT_BRANDING.displayName);

      await act(async () => {
        fetchCalls[2].deferred.resolve(ALPHA_BRANDING);
        await fetchCalls[2].deferred.promise;
      });
      assert.equal(container.textContent, 'Alpha Atlantic Realty');
    });
  });

  it('resets immediately to canonical branding and aborts in-flight fetch on logout', async () => {
    await withDom(async ({ container, render }) => {
      const fetchCalls: Array<{
        signal?: AbortSignal;
        deferred: Deferred<ResolvedPdfBranding>;
      }> = [];

      const mockFetchBranding = (options?: FetchTenantBrandingOptions) => {
        const deferred = createDeferred<ResolvedPdfBranding>();
        fetchCalls.push({ signal: options?.signal, deferred });
        return deferred.promise;
      };

      let latestCtx: TenantBrandingContextValue | null = null;
      const Inspector: React.FC = () => {
        const ctx = useTenantBrandingContext();
        latestCtx = ctx;
        return React.createElement(
          'span',
          null,
          `${ctx.branding.displayName}|loading=${String(ctx.loading)}`
        );
      };

      const renderTree = (uid: string | null, tenantId: string | null) => (
        <AuthContext.Provider value={makeAuthValue({ uid, tenantId })}>
          <ImpersonationContext.Provider value={makeImpersonationValue(null)}>
            <TenantBrandingProvider fetchBranding={mockFetchBranding}>
              <Inspector />
            </TenantBrandingProvider>
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      // Start authenticated with in-flight request
      await render(renderTree('user-1', 'tenant-alpha'));
      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0].signal?.aborted, false);

      // Logout while request is in-flight
      await render(renderTree(null, null));
      assert.equal(fetchCalls.length, 1, 'logout must not trigger a new branding fetch');
      assert.equal(fetchCalls[0].signal?.aborted, true, 'logout must abort in-flight branding fetch');
      assert.equal(
        container.textContent,
        `${CANONICAL_DEFAULT_BRANDING.displayName}|loading=false`
      );
      assert.equal(
        (await latestCtx!.getActiveBranding()).displayName,
        CANONICAL_DEFAULT_BRANDING.displayName
      );

      // Late resolution of aborted request must not leak into logged-out state
      await act(async () => {
        fetchCalls[0].deferred.resolve(ALPHA_BRANDING);
        await fetchCalls[0].deferred.promise;
      });
      assert.equal(
        container.textContent,
        `${CANONICAL_DEFAULT_BRANDING.displayName}|loading=false`
      );
    });
  });

  it('supports manual refreshBranding() after settings save and updates mounted components', async () => {
    await withDom(async ({ container, render }) => {
      let fetchCount = 0;
      const mockFetchBranding = async () => {
        fetchCount += 1;
        return fetchCount === 1 ? ALPHA_BRANDING : BETA_BRANDING;
      };

      let latestCtx: TenantBrandingContextValue | null = null;
      const demoDeal = {
        id: 'deal-1',
        parcelId: 'ERF-100',
        projectName: 'Sea Point Towers',
        stage: 'due_diligence' as const,
        value: 5_000_000,
        ownerUid: 'user-1',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      };

      const SettingsAndReportView: React.FC = () => {
        const ctx = useTenantBrandingContext();
        latestCtx = ctx;
        return <DealMemoPDFReport deal={demoDeal} />;
      };

      await render(
        <AuthContext.Provider value={makeAuthValue({ uid: 'user-1', tenantId: 'tenant-alpha' })}>
          <ImpersonationContext.Provider value={makeImpersonationValue(null)}>
            <TenantBrandingProvider fetchBranding={mockFetchBranding}>
              <SettingsAndReportView />
            </TenantBrandingProvider>
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      assert.equal(fetchCount, 1);
      assert.ok(
        container.textContent?.includes('Alpha Atlantic Realty'),
        'initial DealMemoPDFReport should render Alpha Atlantic Realty'
      );

      // Simulate TenantSettingsPage calling refreshBranding() after saving new branding
      let refreshed: ResolvedPdfBranding | null = null;
      await act(async () => {
        refreshed = await latestCtx!.refreshBranding();
      });

      assert.equal(fetchCount, 2);
      assert.equal(refreshed!.displayName, 'Beta Peninsula Properties');
      assert.ok(
        container.textContent?.includes('Beta Peninsula Properties'),
        'mounted DealMemoPDFReport should reactively update after refreshBranding()'
      );
      assert.equal((await latestCtx!.getActiveBranding()).displayName, 'Beta Peninsula Properties');
    });
  });

  it('memoizes provider context value so unrelated AuthContext refreshes do not re-render consumers', async () => {
    await withDom(async ({ render }) => {
      let fetchCount = 0;
      let consumerRenderCount = 0;

      const mockFetchBranding = async () => {
        fetchCount += 1;
        return ALPHA_BRANDING;
      };

      const MemoConsumer = React.memo(() => {
        const branding = useTenantBranding();
        consumerRenderCount += 1;
        return React.createElement('div', null, branding.displayName);
      });

      const renderTree = (googleAccessToken: string | null) => (
        <AuthContext.Provider
          value={makeAuthValue({
            uid: 'user-1',
            tenantId: 'tenant-alpha',
            googleAccessToken,
          })}
        >
          <ImpersonationContext.Provider value={makeImpersonationValue(null)}>
            <TenantBrandingProvider fetchBranding={mockFetchBranding}>
              <MemoConsumer />
            </TenantBrandingProvider>
          </ImpersonationContext.Provider>
        </AuthContext.Provider>
      );

      await render(renderTree('access-1'));
      assert.equal(fetchCount, 1);
      const rendersAfterLoad = consumerRenderCount;

      // Re-render AuthContext with a new object reference & different googleAccessToken,
      // but identical uid, claims.tenantId, and impersonatingAdminUid
      await render(renderTree('access-2'));
      await render(renderTree('access-3'));

      assert.equal(fetchCount, 1, 'unrelated AuthContext refresh must not re-fetch branding');
      assert.equal(
        consumerRenderCount,
        rendersAfterLoad,
        'MemoConsumer must not re-render when resolved branding is unchanged'
      );
    });
  });

  it('falls back safely to canonical branding outside TenantBrandingProvider and in pdfGenerator', async () => {
    await withDom(async ({ container, render }) => {
      const originalFetch = globalThis.fetch;
      const requestedUrls: string[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        throw new Error('Network disabled in offline test');
      }) as typeof fetch;

      try {
        const StandaloneConsumer: React.FC = () => {
          const defaultBranding = useTenantBranding();
          const explicitBranding = useTenantBranding(ALPHA_BRANDING);
          return React.createElement(
            'div',
            null,
            `${defaultBranding.displayName}::${explicitBranding.displayName}`
          );
        };

        await render(React.createElement(StandaloneConsumer));
        assert.equal(
          container.textContent,
          `${CANONICAL_DEFAULT_BRANDING.displayName}::Alpha Atlantic Realty`
        );
        assert.equal(requestedUrls.length, 0);

        const pdfResult = await buildPropertyPDFReportBytes({
          erfNumber: '42',
          suburb: 'Sea Point',
          zoningCode: 'GR4',
          lngLat: [18.385, -33.918],
        });
        assert.equal(pdfResult.branding.displayName, CANONICAL_DEFAULT_BRANDING.displayName);
        assert.deepEqual(
          requestedUrls.filter((u) => u.includes('/api/tenants/branding')),
          [],
          'pdfGenerator must not call /api/tenants/branding when branding is omitted'
        );
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  it('fetchTenantBranding sends Bearer token + AbortSignal and falls back safely on abort or error', async () => {
    const originalFetch = globalThis.fetch;
    let capturedAuthHeader: string | null = null;
    let capturedSignal: AbortSignal | undefined;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string> | undefined;
      capturedAuthHeader = headers?.Authorization ?? null;
      capturedSignal = init?.signal ?? undefined;
      return new Response(
        JSON.stringify({
          branding: {
            agencyName: 'Atlantic Crest Advisory',
            primaryColorHex: '#0d9488',
            whiteLabeling: true,
          },
          enterpriseEligible: true,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    try {
      const controller = new AbortController();
      const resolved = await fetchTenantBranding({
        getIdToken: async () => 'test-bearer-token',
        signal: controller.signal,
      });

      assert.equal(capturedAuthHeader, 'Bearer test-bearer-token');
      assert.equal(capturedSignal, controller.signal);
      assert.equal(resolved.displayName, 'Atlantic Crest Advisory');
      assert.equal(resolved.isWhiteLabeled, true);

      // Already-aborted signal returns canonical branding without throwing
      const abortedController = new AbortController();
      abortedController.abort();
      const abortedResult = await fetchTenantBranding({
        getIdToken: async () => 'test-bearer-token',
        signal: abortedController.signal,
      });
      assert.equal(abortedResult.displayName, CANONICAL_DEFAULT_BRANDING.displayName);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
