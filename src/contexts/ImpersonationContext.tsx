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
import { loadFirebaseModule, loadFirebaseAuth } from '@/lib/firebaseLazy';

export interface ImpersonationContextType {
  isImpersonating: boolean;
  impersonatingAdminUid: string | null;
  impersonatorRole: string | null;
  isReadOnly: boolean;
  impersonationExpiresAt: number | null;
  impersonationSessionId: string | null;
  impersonationJustification: string | null;
  impersonateUser: (targetUid: string, justification: string) => Promise<void>;
  stopImpersonation: () => Promise<void>;
  error: string | null;
}

const JUSTIFICATION_STORAGE_KEY = 'capewise_impersonation_justification';

function readStoredJustification(sessionId: string | null): string | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(JUSTIFICATION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { sessionId?: string | null; justification?: string | null };
    if (sessionId && parsed.sessionId && parsed.sessionId !== sessionId) return null;
    return typeof parsed.justification === 'string' && parsed.justification.trim()
      ? parsed.justification.trim()
      : null;
  } catch {
    return null;
  }
}

function writeStoredJustification(sessionId: string | null, justification: string | null): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    if (!justification) {
      window.sessionStorage.removeItem(JUSTIFICATION_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(
        JUSTIFICATION_STORAGE_KEY,
        JSON.stringify({ sessionId, justification }),
      );
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export const ImpersonationContext = createContext<ImpersonationContextType | null>(null);

export const ImpersonationProvider: React.FC<{children: React.ReactNode}> = ({ children }) => {
  const authCtx = useContext(AuthContext);
  const authUser = authCtx?.user ?? null;
  const [isImpersonating, setIsImpersonating] = useState<boolean>(false);
  const [impersonatingAdminUid, setImpersonatingAdminUid] = useState<string | null>(null);
  const [impersonatorRole, setImpersonatorRole] = useState<string | null>(null);
  const [isReadOnly, setIsReadOnly] = useState<boolean>(false);
  const [impersonationExpiresAt, setImpersonationExpiresAt] = useState<number | null>(null);
  const [impersonationSessionId, setImpersonationSessionId] = useState<string | null>(null);
  const [impersonationJustification, setImpersonationJustification] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  // Auto-dismiss toast
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => {
        setToast(null);
      }, 6000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  // Check ID token on active auth session to see if we're currently impersonating
  const authUserUid = authUser?.uid;

  useEffect(() => {
    if (!authUserUid) {
      setIsImpersonating(false);
      setImpersonatingAdminUid(null);
      setImpersonatorRole(null);
      setIsReadOnly(false);
      setImpersonationExpiresAt(null);
      setImpersonationSessionId(null);
      setImpersonationJustification(null);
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
                const sessionId =
                  typeof result.claims.impersonationSessionId === 'string' &&
                  result.claims.impersonationSessionId.trim()
                    ? result.claims.impersonationSessionId.trim()
                    : null;
                const expiresAt =
                  typeof result.claims.impersonationExpiresAt === 'number' &&
                  Number.isFinite(result.claims.impersonationExpiresAt)
                    ? result.claims.impersonationExpiresAt
                    : null;
                setIsImpersonating(true);
                setImpersonatingAdminUid(result.claims.impersonatedBy as string);
                const impRole = (result.claims.impersonatorRole as string) || null;
                setImpersonatorRole(impRole);
                setIsReadOnly(
                  result.claims.impersonationReadOnly === true ||
                  Boolean(result.claims.impersonatedBy)
                );
                setImpersonationExpiresAt(expiresAt);
                setImpersonationSessionId(sessionId);
                setImpersonationJustification((prev) => prev || readStoredJustification(sessionId));
              } else {
                setIsImpersonating(false);
                setImpersonatingAdminUid(null);
                setImpersonatorRole(null);
                setIsReadOnly(false);
                setImpersonationExpiresAt(null);
                setImpersonationSessionId(null);
                setImpersonationJustification(null);
                writeStoredJustification(null, null);
              }
            } catch (e) {
              console.error("Error reading token claims:", e);
            }
          } else {
            setIsImpersonating(false);
            setImpersonatingAdminUid(null);
            setImpersonatorRole(null);
            setIsReadOnly(false);
            setImpersonationExpiresAt(null);
            setImpersonationSessionId(null);
            setImpersonationJustification(null);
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

  // Server-backed hard expiry watcher for active impersonation sessions
  const stopImpersonationRef = useRef<() => Promise<void>>(async () => {});
  const autoStoppingRef = useRef<boolean>(false);

  useEffect(() => {
    if (!isImpersonating || !impersonationExpiresAt) {
      autoStoppingRef.current = false;
      return;
    }

    const checkExpiry = () => {
      if (autoStoppingRef.current) return;
      if (Date.now() >= impersonationExpiresAt * 1000) {
        autoStoppingRef.current = true;
        console.warn('[ImpersonationContext] Impersonation session reached server-enforced TTL expiry.');
        setToast({
          message: 'Impersonation session expired after the 30-minute limit. Returning to your admin session.',
          type: 'error',
        });
        stopImpersonationRef.current().catch((err) => {
          console.error('[ImpersonationContext] Error during expiry stopImpersonation:', err);
        });
      }
    };

    checkExpiry();
    const interval = setInterval(checkExpiry, 5000);
    return () => clearInterval(interval);
  }, [isImpersonating, impersonationExpiresAt]);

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

  const impersonateUser = useCallback(async (targetUid: string, justification: string) => {
    setError(null);
    const trimmedJustification = typeof justification === 'string' ? justification.trim() : '';
    if (!trimmedJustification) {
      const msg = 'A non-empty justification or support ticket reference is required to start impersonation.';
      setError(msg);
      setToast({ message: msg, type: 'error' });
      throw new Error(msg);
    }

    try {
      const [{ auth }, { signInWithCustomToken }] = await Promise.all([
        loadFirebaseModule(),
        loadFirebaseAuth(),
      ]);
      if (!auth.currentUser) throw new Error("Must be logged in to impersonate");
      const idToken = await auth.currentUser.getIdToken();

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
        body: JSON.stringify({ targetUid: resolvedUid, justification: trimmedJustification })
      });

      const returnedSessionId = typeof data.sessionId === 'string' ? data.sessionId : null;
      const returnedExpiresAt =
        typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)
          ? data.expiresAt
          : null;

      writeStoredJustification(returnedSessionId, trimmedJustification);
      setImpersonationJustification(trimmedJustification);
      if (returnedSessionId) setImpersonationSessionId(returnedSessionId);
      if (returnedExpiresAt) setImpersonationExpiresAt(returnedExpiresAt);

      await signInWithCustomToken(auth, data.customToken);
    } catch (err: any) {
      console.error("[IMPERSONATION CALLBACK ERROR]", err);
      setImpersonatingAdminUid(null);
      setImpersonatorRole(null);
      setIsImpersonating(false);
      setIsReadOnly(false);
      setImpersonationExpiresAt(null);
      setImpersonationSessionId(null);
      setImpersonationJustification(null);
      writeStoredJustification(null, null);

      const errorMsg = err.message || "An unexpected impersonation error occurred.";
      setError(errorMsg);
      setToast({ message: errorMsg, type: 'error' });
      throw err;
    }
  }, [fetchSecureJson]);

  const stopImpersonation = useCallback(async () => {
    setError(null);
    try {
      const [{ auth }, { signInWithCustomToken }] = await Promise.all([
        loadFirebaseModule(),
        loadFirebaseAuth(),
      ]);
      if (!auth.currentUser) throw new Error("Not logged in");
      const idToken = await auth.currentUser.getIdToken();

      const data = await fetchSecureJson('/api/auth/stop-impersonation', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Accept': 'application/json',
          'Authorization': `Bearer ${idToken}`
        }
      });

      writeStoredJustification(null, null);
      setImpersonationJustification(null);
      setImpersonationExpiresAt(null);
      setImpersonationSessionId(null);

      await signInWithCustomToken(auth, data.customToken);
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
      impersonationExpiresAt,
      impersonationSessionId,
      impersonationJustification,
      impersonateUser,
      stopImpersonation,
      error,
    }),
    [
      isImpersonating,
      impersonatingAdminUid,
      impersonatorRole,
      isReadOnly,
      impersonationExpiresAt,
      impersonationSessionId,
      impersonationJustification,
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
          variant="error"
          emphasis="solid"
          icon={<AlertTriangle className="h-5 w-5 text-state-error-on-solid shrink-0" aria-hidden="true" />}
          onDismiss={() => setToast(null)}
          dismissLabel="Dismiss impersonation notice"
          className="fixed bottom-6 right-6 z-50 items-center gap-3 px-4 py-3.5 text-sm font-semibold shadow-2xl animate-bounce max-w-sm"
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
