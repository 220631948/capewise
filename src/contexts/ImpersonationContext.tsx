/**
 * ============================================================
 * FILE: src/contexts/ImpersonationContext.tsx
 * PURPOSE:
 *   Enables super-admins to impersonate other users. Calls backend
 *   /api/auth endpoints to validate and mint custom tokens, signs
 *   in with the token, tracks impersonation claims, enforces
 *   read-only mode and writes audit log entries.
 *
 * RESPONSIBILITIES:
 *   - Detect active impersonation from ID token claims
 *   - Start/stop impersonation via backend endpoints
 *   - Render an impersonation error/toast UI
 *
 * ARCHITECTURE ROLE:
 *   Global provider gating admin-to-user impersonation flows.
 *
 * KEY ELEMENTS:
 *   - ImpersonationProvider, useImpersonation
 *   - impersonateUser / stopImpersonation
 *   - fetchSecureJson response guard
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth), firebase/auth (signInWithCustomToken)
 *   - @/services/AuditService (auditService)
 *   - lucide-react (AlertTriangle)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     Impersonation context; backend POSTs to /api/auth/*; audit logs
 *
 * CHANGE NOTES:
 *   - Read-only mode applies when impersonator role is super_admin.
 *   - 2026-11-07: Added 30-minute inactivity auto-timeout on active impersonation sessions.
 *   - 2026-12-24: Memoized impersonateUser, stopImpersonation, and provider value
 *     (reading impersonatingAdminUid via ref) so AuthContext refreshes do not
 *     re-render consumers when impersonation state is unchanged.
 *
 * AI AGENT NOTES:
 *   - Server must return strict JSON; HTML responses are rejected.
 * ============================================================
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { AuthContext } from '@/contexts/AuthContext';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { usePausableDismiss } from '@/hooks/usePausableDismiss';
import { loadFirebaseModule, loadFirebaseAuth } from '@/lib/firebaseLazy';
import { invalidateTenantBrandingCache } from '@/services/branding/brandingCacheStore';

interface ImpersonationContextType {
  isImpersonating: boolean;
  impersonatingAdminUid: string | null;
  impersonatorRole: string | null;
  isReadOnly: boolean;
  impersonateUser: (targetUid: string) => Promise<void>;
  stopImpersonation: () => Promise<void>;
  error: string | null;
}

export const ImpersonationContext = createContext<ImpersonationContextType | null>(null);

export const ImpersonationProvider: React.FC<{children: React.ReactNode}> = ({ children }) => {
  const authCtx = useContext(AuthContext);
  const authUser = authCtx?.user ?? null;
  const [isImpersonating, setIsImpersonating] = useState<boolean>(false);
  const [impersonatingAdminUid, setImpersonatingAdminUid] = useState<string | null>(null);
  const [impersonatorRole, setImpersonatorRole] = useState<string | null>(null);
  const [isReadOnly, setIsReadOnly] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  const handleDismissToast = useCallback(() => {
    setToast(null);
  }, []);

  const toastDismiss = usePausableDismiss({
    isOpen: Boolean(toast),
    durationMs: toast?.type === 'error' ? Infinity : 6000,
    onDismiss: handleDismissToast,
    resetKey: toast?.message ?? null,
  });

  // Check ID token on active auth session to see if we're currently impersonating
  const authUserUid = authUser?.uid;

  useEffect(() => {
    if (!authUserUid) {
      setIsImpersonating(false);
      setImpersonatingAdminUid(null);
      setImpersonatorRole(null);
      setIsReadOnly(false);
      return;
    }

    let cancelled = false;
    let unsubscribe: (() => void) | null = null;

    void loadFirebaseModule()
      .then(({ auth }) => {
        if (cancelled) return;
        unsubscribe = auth.onIdTokenChanged(async (user) => {
          if (cancelled) return;
          if (user) {
            try {
              const result = await user.getIdTokenResult();
              if (cancelled) return;
              if (result.claims.impersonatedBy) {
                setIsImpersonating(true);
                setImpersonatingAdminUid(result.claims.impersonatedBy as string);
                const impRole = (result.claims.impersonatorRole as string) || null;
                setImpersonatorRole(impRole);
                setIsReadOnly(impRole === 'super_admin' || impRole === 'superadmin');
              } else {
                setIsImpersonating(false);
                setImpersonatingAdminUid(null);
                setImpersonatorRole(null);
                setIsReadOnly(false);
              }
            } catch (e) {
              console.error("Error reading token claims:", e);
            }
          } else {
            setIsImpersonating(false);
            setImpersonatingAdminUid(null);
            setImpersonatorRole(null);
            setIsReadOnly(false);
          }
        });
      })
      .catch((e) => {
        console.error("Error loading Firebase Auth for impersonation listener:", e);
      });

    return () => {
      cancelled = true;
      if (unsubscribe) {
        unsubscribe();
      }
    };
  }, [authUserUid]);

  // 30-minute inactivity auto-timeout for active impersonation sessions
  const stopImpersonationRef = useRef<() => Promise<void>>(async () => {});
  const impersonatingAdminUidRef = useRef<string | null>(impersonatingAdminUid);
  impersonatingAdminUidRef.current = impersonatingAdminUid;

  useEffect(() => {
    if (!isImpersonating) return;

    let lastActivity = Date.now();
    const INACTIVITY_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

    const updateActivity = () => {
      lastActivity = Date.now();
    };

    window.addEventListener('mousemove', updateActivity, { passive: true });
    window.addEventListener('keydown', updateActivity, { passive: true });
    window.addEventListener('click', updateActivity, { passive: true });
    window.addEventListener('touchstart', updateActivity, { passive: true });

    const interval = setInterval(() => {
      if (Date.now() - lastActivity > INACTIVITY_TIMEOUT_MS) {
        console.warn('[ImpersonationContext] Active impersonation session timed out due to 30m inactivity.');
        setToast({
          message: 'Impersonation session timed out after 30 minutes of inactivity for security compliance.',
          type: 'error'
        });
        stopImpersonationRef.current().catch((err) => {
          console.error('[ImpersonationContext] Error during auto-timeout stopImpersonation:', err);
        });
      }
    }, 30000);

    return () => {
      clearInterval(interval);
      window.removeEventListener('mousemove', updateActivity);
      window.removeEventListener('keydown', updateActivity);
      window.removeEventListener('click', updateActivity);
      window.removeEventListener('touchstart', updateActivity);
    };
  }, [isImpersonating]);

  const fetchSecureJson = useCallback(async (url: string, options: RequestInit) => {
    const res = await fetch(url, options);
    const contentType = res.headers.get("content-type") || "";
    const status = res.status;

    if (contentType.includes("text/html") || contentType.includes("html")) {
      throw new Error(`Authentication server returned HTML error response [HTTP ${status}]. Please check endpoint configuration and permissions.`);
    }

    let textBody: string;
    try {
      textBody = await res.text();
    } catch (readErr) {
      throw new Error(`Failed to read response body [HTTP ${status}].`, { cause: readErr });
    }

    if (textBody.trim().startsWith("<!DOCTYPE html>") || textBody.trim().startsWith("<html")) {
      throw new Error(`Authentication endpoint returned unexpected HTML document [HTTP ${status}]. Please verify proxy bindings and access paths.`);
    }

    let data;
    try {
      data = textBody ? JSON.parse(textBody) : {};
    } catch (parseErr) {
      throw new Error(`Failed to parse response payload as valid JSON [HTTP ${status}]. Raw: ${textBody.substring(0, 100)}`, { cause: parseErr });
    }

    if (!res.ok) {
      throw new Error(data.error || `Authentication request rejected [HTTP ${status}].`);
    }

    return data;
  }, []);

  const impersonateUser = useCallback(async (targetUid: string) => {
    setError(null);
    try {
      const [{ auth }, { signInWithCustomToken }, { auditService }] = await Promise.all([
        loadFirebaseModule(),
        loadFirebaseAuth(),
        import('@/services/AuditService'),
      ]);
      if (!auth.currentUser) throw new Error("Must be logged in to impersonate");
      const idToken = await auth.currentUser.getIdToken();
      
      const adminUid = auth.currentUser.uid;

      // Pre-flight server-side check using Firebase Admin SDK
      const checkData = await fetchSecureJson('/api/auth/check-user-exists', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ targetUid })
      });

      if (!checkData || !checkData.exists) {
        throw new Error(`The target user account '${targetUid}' does not exist in the system. Impersonation aborted.`);
      }

      const resolvedUid = checkData.uid || targetUid;

      const data = await fetchSecureJson('/api/auth/impersonate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({ targetUid: resolvedUid })
      });
      
      invalidateTenantBrandingCache();
      await signInWithCustomToken(auth, data.customToken);
      invalidateTenantBrandingCache();

      // Audit Log for impersonation start
      try {
        await auditService.logAction({
          action: 'impersonation_start',
          targetId: targetUid,
          targetTenant: 'system',
          metadata: { adminUid }
        });
      } catch (logErr) {
        console.error("Failed to log impersonation_start", logErr);
      }

    } catch (err: any) {
      console.error("[IMPERSONATION CALLBACK ERROR]", err);
      setImpersonatingAdminUid(null);
      setImpersonatorRole(null);
      setIsImpersonating(false);
      
      const errorMsg = err.message || "An unexpected impersonation error occurred.";
      setError(errorMsg);
      setToast({ message: errorMsg, type: 'error' });
      throw err;
    }
  }, [fetchSecureJson]);

  const stopImpersonation = useCallback(async () => {
    setError(null);
    try {
      const [{ auth }, { signInWithCustomToken }, { auditService }] = await Promise.all([
        loadFirebaseModule(),
        loadFirebaseAuth(),
        import('@/services/AuditService'),
      ]);
      if (!auth.currentUser) throw new Error("Not logged in");
      const idToken = await auth.currentUser.getIdToken();
      
      const impersonatedUid = auth.currentUser.uid;
      const adminUid = impersonatingAdminUidRef.current;

      const data = await fetchSecureJson('/api/auth/stop-impersonation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${idToken}`
        }
      });
      
      invalidateTenantBrandingCache();
      await signInWithCustomToken(auth, data.customToken);
      invalidateTenantBrandingCache();

      // Audit Log for impersonation end
      if (adminUid) {
        try {
          await auditService.logAction({
            action: 'impersonation_end',
            targetId: impersonatedUid,
            targetTenant: 'system',
            metadata: { adminUid }
          });
        } catch (logErr) {
          console.error("Failed to log impersonation_end", logErr);
        }
      }

    } catch (err: any) {
      console.error(err);
      setError(err.message);
      setToast({ message: err.message || "Failed to stop impersonation", type: 'error' });
      throw err;
    }
  }, [fetchSecureJson]);
  stopImpersonationRef.current = stopImpersonation;

  const value = useMemo<ImpersonationContextType>(
    () => ({
      isImpersonating,
      impersonatingAdminUid,
      impersonatorRole,
      isReadOnly,
      impersonateUser,
      stopImpersonation,
      error,
    }),
    [
      isImpersonating,
      impersonatingAdminUid,
      impersonatorRole,
      isReadOnly,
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
          dismissLabel="Dismiss impersonation notice"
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
