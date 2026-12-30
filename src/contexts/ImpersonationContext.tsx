/**
 * ============================================================
 * FILE: src/contexts/ImpersonationContext.tsx
 * PURPOSE:
 *   Manages scoped, read-only admin View-As sessions using server-issued
 *   `X-View-As-Token` credentials while keeping the administrator signed
 *   in as themselves (zero Firebase custom-token switching).
 *
 * RESPONSIBILITIES:
 *   - Start a server-validated 30-minute read-only View-As session with
 *     mandatory justification via POST /api/auth/impersonate
 *   - Persist active View-As token & target metadata in React state and
 *     viewAsTokenStore so /api/* requests attach X-View-As-Token
 *   - End View-As sessions via POST /api/auth/stop-impersonation without
 *     re-authenticating or minting custom tokens
 *   - Auto-clear expired sessions when expiresAt elapses
 *   - Render an impersonation error/notice toast UI
 *
 * ARCHITECTURE ROLE:
 *   Global provider gating admin read-only View-As flows.
 *
 * KEY ELEMENTS:
 *   - ImpersonationProvider, useImpersonation
 *   - impersonateUser(targetUid, justification) / stopImpersonation()
 *   - fetchSecureJson response guard
 *
 * DEPENDENCIES:
 *   - @/contexts/AuthContext (AuthContext)
 *   - @/lib/firebaseLazy (loadFirebaseModule)
 *   - @/utils/viewAsTokenStore
 *   - @/components/ui/InlineAlert
 *   - lucide-react (AlertTriangle)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     Impersonation context; backend POSTs to /api/auth/impersonate and
 *     /api/auth/stop-impersonation; X-View-As-Token header state
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced Firebase custom-token switching (signInWithCustomToken)
 *     and client-side auditService.logAction calls with scoped read-only
 *     View-As session tokens validated server-side via X-View-As-Token.
 *   - 2026-12-24: Memoized impersonateUser, stopImpersonation, and provider value
 *     so AuthContext refreshes do not re-render consumers when state is unchanged.
 *
 * AI AGENT NOTES:
 *   - Never call signInWithCustomToken in this file.
 *   - Server must return strict JSON; HTML responses are rejected.
 *   - Keep provider value strictly memoized (no per-second timer state here).
 * ============================================================
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { AuthContext } from '@/contexts/AuthContext';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { usePausableDismiss } from '@/hooks/usePausableDismiss';
import { loadFirebaseModule } from '@/lib/firebaseLazy';
import { invalidateTenantBrandingCache } from '@/services/branding/brandingCacheStore';
import {
  VIEW_AS_HEADER_NAME,
  clearStoredViewAsSession,
  loadStoredViewAsSession,
  saveStoredViewAsSession,
  setActiveViewAsToken,
  type ViewAsTargetProfile,
} from '@/utils/viewAsTokenStore';

import { apiFetch } from '@/lib/apiClient';

export interface ImpersonationContextType {
  isImpersonating: boolean;
  impersonatingAdminUid: string | null;
  impersonatorRole: string | null;
  isReadOnly: boolean;
  viewAsToken: string | null;
  sessionId: string | null;
  expiresAt: string | null;
  justification: string | null;
  targetUser: ViewAsTargetProfile | null;
  impersonateUser: (targetUid: string, justification: string) => Promise<void>;
  stopImpersonation: () => Promise<void>;
  error: string | null;
}

export const ImpersonationContext = createContext<ImpersonationContextType | null>(null);

export const ImpersonationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const authCtx = useContext(AuthContext);
  const authUser = authCtx?.user ?? null;
  const authClaims = authCtx?.claims ?? null;

  const [isImpersonating, setIsImpersonating] = useState<boolean>(false);
  const [impersonatingAdminUid, setImpersonatingAdminUid] = useState<string | null>(null);
  const [impersonatorRole, setImpersonatorRole] = useState<string | null>(null);
  const [viewAsToken, setViewAsToken] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<string | null>(null);
  const [justification, setJustification] = useState<string | null>(null);
  const [targetUser, setTargetUser] = useState<ViewAsTargetProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const isReadOnly = isImpersonating;

  const clearLocalSession = useCallback(() => {
    clearStoredViewAsSession();
    setIsImpersonating(false);
    setImpersonatingAdminUid(null);
    setImpersonatorRole(null);
    setViewAsToken(null);
    setSessionId(null);
    setExpiresAt(null);
    setJustification(null);
    setTargetUser(null);
  }, []);

  const handleDismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const toastDismiss = usePausableDismiss({
    isOpen: Boolean(toast),
    durationMs: toast?.type === 'error' ? Infinity : 6000,
    onDismiss: handleDismissToast,
    resetKey: toast?.message ?? null,
  });

  const authUserUid = authUser?.uid ?? null;
  const authRoleRef = useRef<string | null>(null);
  authRoleRef.current =
    typeof authClaims?.role === 'string'
      ? authClaims.role
      : authClaims?.isSuperAdmin
        ? 'super_admin'
        : null;

  // Restore or clear View-As session when authUser changes
  useEffect(() => {
    if (!authUserUid) {
      clearLocalSession();
      return;
    }

    const stored = loadStoredViewAsSession();
    if (!stored || stored.adminUid !== authUserUid) {
      if (stored && stored.adminUid !== authUserUid) {
        clearLocalSession();
      }
      return;
    }

    setActiveViewAsToken(stored.viewAsToken);
    setIsImpersonating(true);
    setImpersonatingAdminUid(stored.adminUid);
    setImpersonatorRole(stored.adminRole);
    setViewAsToken(stored.viewAsToken);
    setSessionId(stored.sessionId);
    setExpiresAt(stored.expiresAt);
    setJustification(stored.justification);
    setTargetUser(stored.target);

    let cancelled = false;
    void loadFirebaseModule()
      .then(async ({ auth }) => {
        if (cancelled || !auth.currentUser) return;
        const idToken = await auth.currentUser.getIdToken();
        const res = await apiFetch('/api/view-as/user-context', {
          method: 'GET',
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
            [VIEW_AS_HEADER_NAME]: stored.viewAsToken,
          },
          silentAuthProbe: true,
        });
        if (!cancelled && (res.status === 401 || res.status === 403)) {
          clearLocalSession();
        }
      })
      .catch(() => {
        // Network failures will be re-validated on subsequent API calls
      });

    return () => {
      cancelled = true;
    };
  }, [authUserUid, clearLocalSession]);

  // Server-aligned expiry timer based on expiresAt
  const stopImpersonationRef = useRef<() => Promise<void>>(async () => {});
  const viewAsTokenRef = useRef<string | null>(viewAsToken);
  viewAsTokenRef.current = viewAsToken;
  const sessionIdRef = useRef<string | null>(sessionId);
  sessionIdRef.current = sessionId;

  useEffect(() => {
    if (!isImpersonating || !expiresAt) return;
    const expiresMs = Date.parse(expiresAt);
    if (!Number.isFinite(expiresMs)) return;

    const remainingMs = expiresMs - Date.now();
    if (remainingMs <= 0) {
      clearLocalSession();
      setToast({
        message: 'Read-only View-As session expired.',
        type: 'error',
      });
      return;
    }

    const timer = setTimeout(() => {
      setToast({
        message: 'Read-only View-As session expired after 30 minutes.',
        type: 'error',
      });
      clearLocalSession();
    }, remainingMs);

    return () => clearTimeout(timer);
  }, [isImpersonating, expiresAt, clearLocalSession]);

  const fetchSecureJson = useCallback(async (url: string, options: RequestInit) => {
    const res = await apiFetch(url, options);
    const contentType = res.headers.get('content-type') || '';
    const status = res.status;

    if (contentType.includes('text/html') || contentType.includes('html')) {
      throw new Error(
        `Authentication server returned HTML error response [HTTP ${status}]. Please check endpoint configuration and permissions.`
      );
    }

    let textBody: string;
    try {
      textBody = await res.text();
    } catch (readErr) {
      throw new Error(`Failed to read response body [HTTP ${status}].`, { cause: readErr });
    }

    if (textBody.trim().startsWith('<!DOCTYPE html>') || textBody.trim().startsWith('<html')) {
      throw new Error(
        `Authentication endpoint returned unexpected HTML document [HTTP ${status}]. Please verify proxy bindings and access paths.`
      );
    }

    let data: Record<string, any>;
    try {
      data = textBody ? JSON.parse(textBody) : {};
    } catch (parseErr) {
      throw new Error(
        `Failed to parse response payload as valid JSON [HTTP ${status}]. Raw: ${textBody.substring(0, 100)}`,
        { cause: parseErr }
      );
    }

    if (!res.ok) {
      throw new Error(data.error || `Authentication request rejected [HTTP ${status}].`);
    }

    return data;
  }, []);

  const impersonateUser = useCallback(
    async (targetUid: string, rawJustification: string) => {
      setError(null);
      const trimmedJustification = typeof rawJustification === 'string' ? rawJustification.trim() : '';
      if (!trimmedJustification) {
        const msg = 'A ticket reference or justification is required to start a View-As session.';
        setError(msg);
        setToast({ message: msg, type: 'error' });
        throw new Error(msg);
      }

      try {
        const { auth } = await loadFirebaseModule();
        if (!auth.currentUser) throw new Error('Must be logged in to start a View-As session');
        const idToken = await auth.currentUser.getIdToken();
        const adminUid = auth.currentUser.uid;

        // Pre-flight server-side check using Firebase Admin SDK
        const checkData = await fetchSecureJson('/api/auth/check-user-exists', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ targetUid }),
        });

        if (!checkData || !checkData.exists) {
          throw new Error(
            `The target user account '${targetUid}' does not exist in the system. View-As aborted.`
          );
        }

        const resolvedUid = checkData.uid || targetUid;

        const data = await fetchSecureJson('/api/auth/impersonate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            targetUid: resolvedUid,
            justification: trimmedJustification,
          }),
        });

        if (!data.viewAsToken || !data.expiresAt) {
          throw new Error('Server did not return a valid View-As session token.');
        }

        const target: ViewAsTargetProfile = {
          uid: data.target?.uid || resolvedUid,
          email: data.target?.email ?? null,
          role: data.target?.role ?? null,
          tenantId: data.target?.tenantId ?? null,
        };

        const sessionState = {
          viewAsToken: String(data.viewAsToken),
          sessionId: String(data.sessionId || data.viewAsToken),
          expiresAt: String(data.expiresAt),
          justification: trimmedJustification,
          adminUid,
          adminRole: authRoleRef.current,
          target,
        };

        invalidateTenantBrandingCache();
        saveStoredViewAsSession(sessionState);
        setIsImpersonating(true);
        setImpersonatingAdminUid(adminUid);
        setImpersonatorRole(authRoleRef.current);
        setViewAsToken(sessionState.viewAsToken);
        setSessionId(sessionState.sessionId);
        setExpiresAt(sessionState.expiresAt);
        setJustification(sessionState.justification);
        setTargetUser(target);
      } catch (err: unknown) {
        console.error('[VIEW_AS_START_ERROR]', err);
        clearLocalSession();

        const errorMsg = err instanceof Error && err.message ? err.message : 'An unexpected View-As error occurred.';
        setError(errorMsg);
        setToast({ message: errorMsg, type: 'error' });
        throw err;
      }
    },
    [fetchSecureJson, clearLocalSession]
  );

  const stopImpersonation = useCallback(async () => {
    setError(null);
    const currentToken = viewAsTokenRef.current;
    const currentSessionId = sessionIdRef.current;

    try {
      const { auth } = await loadFirebaseModule();
      if (!auth.currentUser) {
        clearLocalSession();
        return;
      }
      const idToken = await auth.currentUser.getIdToken();

      if (currentToken || currentSessionId) {
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${idToken}`,
        };
        if (currentToken) {
          headers[VIEW_AS_HEADER_NAME] = currentToken;
        }

        await fetchSecureJson('/api/auth/stop-impersonation', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            viewAsToken: currentToken,
            sessionId: currentSessionId,
          }),
        });
      }
    } catch (err: unknown) {
      console.error('[VIEW_AS_STOP_ERROR]', err);
      // Always clear local read-only View-As state even if the session had
      // already expired or been revoked server-side.
      const errorMsg = err instanceof Error && err.message ? err.message : 'View-As session ended locally.';
      setError(errorMsg);
      setToast({ message: errorMsg, type: 'error' });
    } finally {
      invalidateTenantBrandingCache();
      clearLocalSession();
    }
  }, [fetchSecureJson, clearLocalSession]);

  stopImpersonationRef.current = stopImpersonation;

  const value = useMemo<ImpersonationContextType>(
    () => ({
      isImpersonating,
      impersonatingAdminUid,
      impersonatorRole,
      isReadOnly,
      viewAsToken,
      sessionId,
      expiresAt,
      justification,
      targetUser,
      impersonateUser,
      stopImpersonation,
      error,
    }),
    [
      isImpersonating,
      impersonatingAdminUid,
      impersonatorRole,
      isReadOnly,
      viewAsToken,
      sessionId,
      expiresAt,
      justification,
      targetUser,
      impersonateUser,
      stopImpersonation,
      error,
    ]
  );

  return (
    <ImpersonationContext.Provider value={value}>
      {children}
      {toast && (
        <InlineAlert
          id="impersonation-toast"
          variant={toast.type === 'error' ? 'error' : 'success'}
          emphasis="solid"
          icon={<AlertTriangle className="h-5 w-5 text-state-error-on-solid shrink-0" aria-hidden="true" />}
          onDismiss={toastDismiss.dismiss}
          dismissLabel="Dismiss View-As notice"
          keepOpen={toastDismiss.keepOpen}
          onToggleKeepOpen={toast.type === 'error' ? undefined : toastDismiss.toggleKeepOpen}
          className="fixed bottom-6 right-6 z-50 items-center gap-3 px-4 py-3.5 text-sm font-semibold shadow-2xl max-w-sm"
          {...toastDismiss.containerProps}
        >
          <span>{toast.message}</span>
        </InlineAlert>
      )}
    </ImpersonationContext.Provider>
  );
};

export const useImpersonation = () => {
  const ctx = useContext(ImpersonationContext);
  if (!ctx) throw new Error('useImpersonation must be used inside ImpersonationProvider');
  return ctx;
};

export const useOptionalImpersonation = () => {
  return useContext(ImpersonationContext) ?? null;
};
