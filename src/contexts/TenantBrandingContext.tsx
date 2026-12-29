/**
 * ============================================================
 * FILE: src/contexts/TenantBrandingContext.tsx
 * PURPOSE:
 *   Session-scoped React provider managing active tenant branding state,
 *   loading status, manual refresh, and AbortController-backed request
 *   cancellation keyed by authenticated user, tenant claim, and
 *   impersonation identity.
 *
 * RESPONSIBILITIES:
 *   - Derive composite session key `${user.uid}:${claims.tenantId}:${impersonatingAdminUid}`
 *   - Immediately reset branding to canonical CapeWise defaults and abort
 *     superseded fetches on logout, tenant switch, or impersonation toggle
 *   - Expose reactive useTenantBranding(explicitBranding?) hook for printable
 *     views and modals (PrintMapSheetModal, PropertyPDFReport, DealMemoPDFReport)
 *   - Expose refreshBranding() for TenantSettingsPage after persisting changes
 *   - Expose getActiveBranding() async getter for imperative PDF export flows
 *   - Memoize context value and guard state updates by value equality so
 *     unrelated AuthContext refreshes do not re-render consumers
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside AppRouteShell (src/layouts/AppRouteShell.tsx) beneath
 *   AuthProvider and ImpersonationProvider so public marketing routes never
 *   load authenticated branding state or call /api/tenants/branding.
 *
 * KEY ELEMENTS:
 *   - TenantBrandingContext
 *   - TenantBrandingProvider
 *   - useTenantBrandingContext
 *   - useTenantBranding
 *
 * DEPENDENCIES:
 *   - react (createContext, useCallback, useContext, useEffect, useMemo, useRef, useState)
 *   - @/contexts/AuthContext (AuthContext)
 *   - @/contexts/ImpersonationContext (ImpersonationContext)
 *   - @/services/branding/clientBranding (CANONICAL_DEFAULT_BRANDING, areResolvedPdfBrandingsEqual, fetchTenantBranding)
 *   - @/services/branding/pdfBrandingAdapter (resolvePdfBranding)
 *   - @/services/branding/types (BrandingResolutionInput, ResolvedPdfBranding)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created session-scoped TenantBrandingProvider to replace
 *     module-level brandingCache and inflightRequest singletons.
 * ============================================================
 */

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AuthContext } from '@/contexts/AuthContext';
import { ImpersonationContext } from '@/contexts/ImpersonationContext';
import {
  CANONICAL_DEFAULT_BRANDING,
  areResolvedPdfBrandingsEqual,
  fetchTenantBranding,
  type FetchTenantBrandingOptions,
} from '@/services/branding/clientBranding';
import { resolvePdfBranding } from '@/services/branding/pdfBrandingAdapter';
import type {
  BrandingResolutionInput,
  ResolvedPdfBranding,
} from '@/services/branding/types';

export interface TenantBrandingContextValue {
  branding: ResolvedPdfBranding;
  loading: boolean;
  refreshBranding: () => Promise<ResolvedPdfBranding>;
  getActiveBranding: () => Promise<ResolvedPdfBranding>;
}

const DEFAULT_CONTEXT_VALUE: TenantBrandingContextValue = {
  branding: CANONICAL_DEFAULT_BRANDING,
  loading: false,
  refreshBranding: async () => CANONICAL_DEFAULT_BRANDING,
  getActiveBranding: async () => CANONICAL_DEFAULT_BRANDING,
};

export const TenantBrandingContext =
  createContext<TenantBrandingContextValue>(DEFAULT_CONTEXT_VALUE);

export interface TenantBrandingProviderProps {
  children: React.ReactNode;
  /** Optional fetcher override for deterministic unit testing. */
  fetchBranding?: (options?: FetchTenantBrandingOptions) => Promise<ResolvedPdfBranding>;
}

interface InflightBrandingRequest {
  sessionKey: string;
  controller: AbortController;
  promise: Promise<ResolvedPdfBranding>;
}

export const TenantBrandingProvider: React.FC<TenantBrandingProviderProps> = ({
  children,
  fetchBranding = fetchTenantBranding,
}) => {
  const authCtx = useContext(AuthContext);
  const impersonationCtx = useContext(ImpersonationContext);

  const user = authCtx?.user ?? null;
  const userUid = user?.uid ?? null;
  const rawTenantId = authCtx?.claims?.tenantId;
  const claimsTenantId = typeof rawTenantId === 'string' ? rawTenantId : '';
  const impersonatingAdminUid = impersonationCtx?.impersonatingAdminUid ?? '';

  const sessionKey = userUid ? `${userUid}:${claimsTenantId}:${impersonatingAdminUid}` : null;

  const [branding, setBranding] = useState<ResolvedPdfBranding>(CANONICAL_DEFAULT_BRANDING);
  const [loading, setLoading] = useState<boolean>(false);

  const userRef = useRef(user);
  userRef.current = user;

  const sessionKeyRef = useRef<string | null>(sessionKey);
  sessionKeyRef.current = sessionKey;

  const fetchBrandingRef = useRef(fetchBranding);
  fetchBrandingRef.current = fetchBranding;

  const brandingRef = useRef<ResolvedPdfBranding>(branding);
  brandingRef.current = branding;

  const resolvedSessionKeyRef = useRef<string | null>(null);
  const inflightRef = useRef<InflightBrandingRequest | null>(null);
  const isMountedRef = useRef<boolean>(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (inflightRef.current) {
        inflightRef.current.controller.abort();
        inflightRef.current = null;
      }
    };
  }, []);

  const startSessionFetch = useCallback((targetSessionKey: string): Promise<ResolvedPdfBranding> => {
    if (inflightRef.current) {
      inflightRef.current.controller.abort();
      inflightRef.current = null;
    }

    const controller = new AbortController();
    const currentUser = userRef.current;
    const getIdToken =
      typeof currentUser?.getIdToken === 'function'
        ? () => currentUser.getIdToken()
        : undefined;

    if (isMountedRef.current) {
      setLoading(true);
    }

    const fetchOptions: FetchTenantBrandingOptions = getIdToken
      ? { getIdToken, signal: controller.signal }
      : { signal: controller.signal };

    const promise = fetchBrandingRef
      .current(fetchOptions)
      .then((resolved) => {
        if (
          !isMountedRef.current ||
          controller.signal.aborted ||
          sessionKeyRef.current !== targetSessionKey
        ) {
          return CANONICAL_DEFAULT_BRANDING;
        }

        resolvedSessionKeyRef.current = targetSessionKey;
        const nextBranding = areResolvedPdfBrandingsEqual(brandingRef.current, resolved)
          ? brandingRef.current
          : resolved;
        brandingRef.current = nextBranding;
        setBranding((prev) => (areResolvedPdfBrandingsEqual(prev, nextBranding) ? prev : nextBranding));
        return nextBranding;
      })
      .catch(() => CANONICAL_DEFAULT_BRANDING)
      .finally(() => {
        if (inflightRef.current?.controller === controller) {
          inflightRef.current = null;
          if (isMountedRef.current) {
            setLoading(false);
          }
        }
      });

    inflightRef.current = {
      sessionKey: targetSessionKey,
      controller,
      promise,
    };

    return promise;
  }, []);

  useEffect(() => {
    if (!sessionKey) {
      if (inflightRef.current) {
        inflightRef.current.controller.abort();
        inflightRef.current = null;
      }
      resolvedSessionKeyRef.current = null;
      brandingRef.current = CANONICAL_DEFAULT_BRANDING;
      setBranding((prev) =>
        areResolvedPdfBrandingsEqual(prev, CANONICAL_DEFAULT_BRANDING)
          ? prev
          : CANONICAL_DEFAULT_BRANDING
      );
      setLoading(false);
      return;
    }

    if (inflightRef.current && inflightRef.current.sessionKey !== sessionKey) {
      inflightRef.current.controller.abort();
      inflightRef.current = null;
    }

    if (resolvedSessionKeyRef.current !== sessionKey) {
      resolvedSessionKeyRef.current = null;
      brandingRef.current = CANONICAL_DEFAULT_BRANDING;
      setBranding((prev) =>
        areResolvedPdfBrandingsEqual(prev, CANONICAL_DEFAULT_BRANDING)
          ? prev
          : CANONICAL_DEFAULT_BRANDING
      );
    }

    if (inflightRef.current?.sessionKey === sessionKey) {
      return;
    }

    void startSessionFetch(sessionKey);

    return () => {
      if (inflightRef.current?.sessionKey === sessionKey) {
        inflightRef.current.controller.abort();
        inflightRef.current = null;
      }
    };
  }, [sessionKey, startSessionFetch]);

  const refreshBranding = useCallback(async (): Promise<ResolvedPdfBranding> => {
    const activeSessionKey = sessionKeyRef.current;
    if (!activeSessionKey) {
      if (inflightRef.current) {
        inflightRef.current.controller.abort();
        inflightRef.current = null;
      }
      resolvedSessionKeyRef.current = null;
      brandingRef.current = CANONICAL_DEFAULT_BRANDING;
      if (isMountedRef.current) {
        setBranding((prev) =>
          areResolvedPdfBrandingsEqual(prev, CANONICAL_DEFAULT_BRANDING)
            ? prev
            : CANONICAL_DEFAULT_BRANDING
        );
        setLoading(false);
      }
      return CANONICAL_DEFAULT_BRANDING;
    }

    return startSessionFetch(activeSessionKey);
  }, [startSessionFetch]);

  const getActiveBranding = useCallback(async (): Promise<ResolvedPdfBranding> => {
    const activeSessionKey = sessionKeyRef.current;
    if (!activeSessionKey) {
      return CANONICAL_DEFAULT_BRANDING;
    }

    if (inflightRef.current && inflightRef.current.sessionKey === activeSessionKey) {
      return inflightRef.current.promise;
    }

    if (resolvedSessionKeyRef.current === activeSessionKey) {
      return brandingRef.current;
    }

    return startSessionFetch(activeSessionKey);
  }, [startSessionFetch]);

  const value = useMemo<TenantBrandingContextValue>(
    () => ({
      branding,
      loading,
      refreshBranding,
      getActiveBranding,
    }),
    [branding, loading, refreshBranding, getActiveBranding]
  );

  return (
    <TenantBrandingContext.Provider value={value}>
      {children}
    </TenantBrandingContext.Provider>
  );
};

export function useTenantBrandingContext(): TenantBrandingContextValue {
  return useContext(TenantBrandingContext);
}

export function useTenantBranding(
  explicitBranding?: ResolvedPdfBranding | BrandingResolutionInput | null
): ResolvedPdfBranding {
  const { branding } = useContext(TenantBrandingContext);
  return useMemo(
    () => (explicitBranding ? resolvePdfBranding(explicitBranding) : branding),
    [explicitBranding, branding]
  );
}
