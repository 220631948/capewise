/**
 * ============================================================
 * FILE: src/lib/googleWorkspaceScopes.ts
 * PURPOSE:
 *   Canonical Google Workspace OAuth scope groups, baseline identity scopes,
 *   best-effort OAuth token revocation helper, and parcel flood-hazard
 *   verification label resolver. Kept free of Firebase SDK imports so UI
 *   components and unit tests can import it without pulling vendor-firebase
 *   into eager chunks.
 *
 * RESPONSIBILITIES:
 *   - Define minimal per-feature Google Workspace OAuth scope sets
 *   - Provide best-effort POST https://oauth2.googleapis.com/revoke helper
 *   - Resolve real parcel flood hazard verification text or 'Not verified'
 *
 * ARCHITECTURE ROLE:
 *   Shared pure helper imported by firebase.ts, AuthContext.tsx,
 *   CollaborationPanel.tsx, and PropertyWorkspacePanel.tsx.
 * ============================================================
 */

export const BASELINE_GOOGLE_SCOPES = ['profile', 'email'] as const;

export const GOOGLE_OAUTH_REVOKE_ENDPOINT = 'https://oauth2.googleapis.com/revoke';

export const GOOGLE_WORKSPACE_SCOPES = {
  MEET: ['https://www.googleapis.com/auth/meetings.space.created'] as readonly string[],
  SHEETS: ['https://www.googleapis.com/auth/spreadsheets'] as readonly string[],
  DOCS: ['https://www.googleapis.com/auth/documents'] as readonly string[],
  SLIDES: ['https://www.googleapis.com/auth/presentations'] as readonly string[],
  DRIVE: ['https://www.googleapis.com/auth/drive.file'] as readonly string[],
  CALENDAR: ['https://www.googleapis.com/auth/calendar.events'] as readonly string[],
  TASKS: ['https://www.googleapis.com/auth/tasks'] as readonly string[],
  GMAIL_SEND: ['https://www.googleapis.com/auth/gmail.send'] as readonly string[],
  CONTACTS_READ: ['https://www.googleapis.com/auth/contacts.readonly'] as readonly string[],
  FORMS: ['https://www.googleapis.com/auth/forms.body'] as readonly string[],
  CHAT_READ: ['https://www.googleapis.com/auth/chat.spaces.readonly'] as readonly string[],
  CHAT_SEND: ['https://www.googleapis.com/auth/chat.messages'] as readonly string[],
  KEEP: ['https://www.googleapis.com/auth/keep'] as readonly string[],
} as const;

export interface RevokeGoogleAccessTokenOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Best-effort revocation of an active Google OAuth 2.0 access token.
 * Never throws or blocks sign-out if Google's revocation endpoint is
 * unreachable, times out, or returns a non-2xx status.
 */
export async function revokeGoogleAccessToken(
  token: string | null | undefined,
  options: RevokeGoogleAccessTokenOptions = {}
): Promise<boolean> {
  const trimmed = typeof token === 'string' ? token.trim() : '';
  if (!trimmed) {
    return false;
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return false;
  }

  const timeoutMs = options.timeoutMs ?? 2500;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

  try {
    const body = new URLSearchParams({ token: trimmed }).toString();
    const res = await fetchFn(GOOGLE_OAUTH_REVOKE_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
      ...(controller ? { signal: controller.signal } : {}),
    });
    return Boolean(res?.ok);
  } catch (err) {
    console.warn('[GoogleOAuth] Best-effort token revocation failed:', err);
    return false;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
}

/**
 * Resolves the real flood hazard verification status from parcel risk data.
 * Never fabricates a "CLEAR" clearance when verified flood data is absent.
 */
export function resolveFloodVerificationStatus(risk: unknown): string {
  if (!risk || typeof risk !== 'object') {
    return 'Not verified';
  }
  const record = risk as Record<string, unknown>;
  const hazards =
    record.hazards && typeof record.hazards === 'object'
      ? (record.hazards as Record<string, unknown>)
      : null;

  const candidates = [
    record.floodRisk,
    record.flood_risk,
    record.floodHazardStatus,
    record.floodZone,
    hazards?.flood,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }

  return 'Not verified';
}
