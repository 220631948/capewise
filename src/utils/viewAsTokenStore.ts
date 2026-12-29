/**
 * ============================================================
 * FILE: src/utils/viewAsTokenStore.ts
 * PURPOSE:
 *   Lightweight module-level and sessionStorage holder for the active
 *   scoped read-only View-As session token (`X-View-As-Token`).
 *
 * RESPONSIBILITIES:
 *   - Store and retrieve the active `viewAsToken` without importing Firebase
 *   - Persist active View-As session metadata across page reloads in sessionStorage
 *   - Clear stored state cleanly on session stop, expiry, or logout
 *
 * ARCHITECTURE ROLE:
 *   Shared bridge between src/contexts/ImpersonationContext.tsx (writer)
 *   and src/utils/apiConfig.ts (reader for fetchWithAuthRetry & fetch interceptor).
 *
 * KEY ELEMENTS:
 *   - VIEW_AS_HEADER_NAME
 *   - ViewAsSessionState
 *   - getActiveViewAsToken, setActiveViewAsToken
 *   - loadStoredViewAsSession, saveStoredViewAsSession, clearStoredViewAsSession
 *
 * DEPENDENCIES:
 *   - None (browser sessionStorage guarded for SSR/test environments)
 *
 * DATA FLOW:
 *   Input: View-As token & session metadata from ImpersonationContext
 *   Output: Active token read by apiConfig.ts to attach X-View-As-Token header
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for scoped read-only View-As token flow.
 *
 * AI AGENT NOTES:
 *   - Never store Firebase ID tokens or custom tokens here.
 * ============================================================
 */

export const VIEW_AS_HEADER_NAME = 'X-View-As-Token';
const STORAGE_KEY = 'capewise_view_as_session_v1';

export interface ViewAsTargetProfile {
  uid: string;
  email: string | null;
  role: string | null;
  tenantId: string | null;
}

export interface ViewAsSessionState {
  viewAsToken: string;
  sessionId: string;
  expiresAt: string;
  justification: string;
  adminUid: string;
  adminRole: string | null;
  target: ViewAsTargetProfile;
}

let activeViewAsToken: string | null = null;

export function getActiveViewAsToken(): string | null {
  return activeViewAsToken;
}

export function setActiveViewAsToken(token: string | null): void {
  activeViewAsToken = token && token.trim() ? token.trim() : null;
}

export function saveStoredViewAsSession(session: ViewAsSessionState): void {
  setActiveViewAsToken(session.viewAsToken);
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadStoredViewAsSession(): ViewAsSessionState | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ViewAsSessionState>;
    if (
      !parsed ||
      typeof parsed.viewAsToken !== 'string' ||
      typeof parsed.sessionId !== 'string' ||
      typeof parsed.expiresAt !== 'string' ||
      typeof parsed.adminUid !== 'string' ||
      !parsed.target ||
      typeof parsed.target.uid !== 'string'
    ) {
      return null;
    }
    const expiresMs = Date.parse(parsed.expiresAt);
    if (!Number.isFinite(expiresMs) || expiresMs <= Date.now()) {
      clearStoredViewAsSession();
      return null;
    }
    return {
      viewAsToken: parsed.viewAsToken,
      sessionId: parsed.sessionId,
      expiresAt: parsed.expiresAt,
      justification: typeof parsed.justification === 'string' ? parsed.justification : '',
      adminUid: parsed.adminUid,
      adminRole: typeof parsed.adminRole === 'string' ? parsed.adminRole : null,
      target: {
        uid: parsed.target.uid,
        email: typeof parsed.target.email === 'string' ? parsed.target.email : null,
        role: typeof parsed.target.role === 'string' ? parsed.target.role : null,
        tenantId: typeof parsed.target.tenantId === 'string' ? parsed.target.tenantId : null,
      },
    };
  } catch {
    return null;
  }
}

export function clearStoredViewAsSession(): void {
  setActiveViewAsToken(null);
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    window.sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
