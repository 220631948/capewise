/**
 * ============================================================
 * FILE: src/services/googleMeetService.ts
 * PURPOSE:
 *   Shared client service for provisioning real Google Meet rooms via the
 *   Google Meet REST API (spaces.create) and formatting spatial review invites.
 *
 * RESPONSIBILITIES:
 *   - Call POST https://meet.googleapis.com/v2/spaces with the caller's Google Workspace OAuth token
 *   - Validate and normalize the returned meetingUri, meetingCode, and spaceName
 *   - Classify missing-token, auth/scope, quota, network, and API errors into typed GoogleMeetSpaceError instances
 *   - Format combined spatial review invite text containing the Meet link and canonical map share URL
 *
 * ARCHITECTURE ROLE:
 *   Shared client-side integration helper consumed by CollaborationPanel and
 *   PropertyWorkspacePanel so both surfaces share identical Meet API provisioning
 *   and error-handling contracts.
 *
 * KEY ELEMENTS:
 *   - GOOGLE_MEET_SPACES_ENDPOINT
 *   - GoogleMeetSpace, GoogleMeetErrorCode, GoogleMeetSpaceError
 *   - createGoogleMeetSpace()
 *   - buildSpatialReviewInviteText()
 *   - formatGoogleMeetAuthError()
 *
 * DEPENDENCIES:
 *   - Browser / Node Fetch API (injectable via options.fetchImpl for unit tests)
 *
 * DATA FLOW:
 *   Input:
 *     Google Workspace OAuth bearer token (from AuthContext.googleAccessToken)
 *   Output:
 *     Provisioned GoogleMeetSpace { meetingUri, meetingCode, spaceName } or typed GoogleMeetSpaceError
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Added formatGoogleMeetAuthError() to map auth/user-mismatch,
 *     auth/credential-already-in-use, and session-lock errors to actionable copy.
 *   - 2026-12-26: Extracted from PropertyWorkspacePanel and wired into CollaborationPanel;
 *     never falls back to synthetic or randomly generated meet.google.com URLs.
 *
 * AI AGENT NOTES:
 *   - Never generate fake or fallback Meet URLs under any error condition.
 *   - Keep user-facing error messages free of internal jargon or governance markers.
 * ============================================================
 */

export const GOOGLE_MEET_SPACES_ENDPOINT = 'https://meet.googleapis.com/v2/spaces';

export type GoogleMeetErrorCode =
  | 'missing_token'
  | 'auth_required'
  | 'permission_denied'
  | 'quota_exceeded'
  | 'network'
  | 'invalid_response'
  | 'api_error';

export interface GoogleMeetSpace {
  meetingUri: string;
  meetingCode: string;
  spaceName: string | null;
}

export interface GoogleMeetSpaceErrorOptions {
  code: GoogleMeetErrorCode;
  status?: number | null;
  retryable: boolean;
  requiresGoogleAuth: boolean;
  cause?: unknown;
}

export class GoogleMeetSpaceError extends Error {
  readonly code: GoogleMeetErrorCode;
  readonly status: number | null;
  readonly retryable: boolean;
  readonly requiresGoogleAuth: boolean;

  constructor(message: string, options: GoogleMeetSpaceErrorOptions) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'GoogleMeetSpaceError';
    this.code = options.code;
    this.status = options.status ?? null;
    this.retryable = options.retryable;
    this.requiresGoogleAuth = options.requiresGoogleAuth;
  }
}

interface GoogleMeetSpacesApiResponse {
  name?: unknown;
  meetingUri?: unknown;
  meetingCode?: unknown;
  error?: {
    message?: unknown;
    status?: unknown;
    details?: unknown;
  };
}

export interface CreateGoogleMeetSpaceOptions {
  fetchImpl?: typeof fetch;
}

function extractApiErrorMessage(payload: GoogleMeetSpacesApiResponse | null): string {
  const raw = payload?.error?.message;
  return typeof raw === 'string' ? raw.trim() : '';
}

function isQuotaMessage(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('ratelimit') ||
    lower.includes('resource_exhausted') ||
    lower.includes('too many requests')
  );
}

/**
 * Provisions a real Google Meet space using the Google Meet REST API.
 * Throws a typed GoogleMeetSpaceError on missing token, auth/scope failure,
 * quota limit, network error, or malformed response.
 */
export async function createGoogleMeetSpace(
  accessToken: string | null | undefined,
  options: CreateGoogleMeetSpaceOptions = {}
): Promise<GoogleMeetSpace> {
  const trimmedToken = typeof accessToken === 'string' ? accessToken.trim() : '';
  if (!trimmedToken) {
    throw new GoogleMeetSpaceError(
      'Google Workspace access is required to create a Google Meet room.',
      {
        code: 'missing_token',
        status: null,
        retryable: false,
        requiresGoogleAuth: true,
      }
    );
  }

  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new GoogleMeetSpaceError(
      'Unable to reach Google Meet right now. Please try again.',
      {
        code: 'network',
        status: null,
        retryable: true,
        requiresGoogleAuth: false,
      }
    );
  }

  let response: Response;
  try {
    response = await fetchFn(GOOGLE_MEET_SPACES_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${trimmedToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    });
  } catch (err) {
    throw new GoogleMeetSpaceError(
      'Could not connect to Google Meet. Check your internet connection and try again.',
      {
        code: 'network',
        status: null,
        retryable: true,
        requiresGoogleAuth: false,
        cause: err,
      }
    );
  }

  let payload: GoogleMeetSpacesApiResponse | null = null;
  try {
    payload = (await response.json()) as GoogleMeetSpacesApiResponse;
  } catch {
    payload = null;
  }

  if (!response.ok) {
    const apiMessage = extractApiErrorMessage(payload);
    const apiStatus = typeof payload?.error?.status === 'string' ? payload.error.status : '';
    const combinedSignal = `${apiStatus} ${apiMessage} ${response.statusText}`.trim();

    if (response.status === 401) {
      throw new GoogleMeetSpaceError(
        'Your Google Workspace session has expired. Reconnect Google Workspace to create a meeting.',
        {
          code: 'auth_required',
          status: response.status,
          retryable: false,
          requiresGoogleAuth: true,
        }
      );
    }

    if (response.status === 429 || (response.status === 403 && isQuotaMessage(combinedSignal))) {
      throw new GoogleMeetSpaceError(
        'Google Meet creation limit reached. Please wait a moment and try again.',
        {
          code: 'quota_exceeded',
          status: response.status,
          retryable: true,
          requiresGoogleAuth: false,
        }
      );
    }

    if (response.status === 403) {
      throw new GoogleMeetSpaceError(
        'Your Google Workspace account is missing permission to create Google Meet rooms. Reconnect Google Workspace to grant access.',
        {
          code: 'permission_denied',
          status: response.status,
          retryable: true,
          requiresGoogleAuth: true,
        }
      );
    }

    throw new GoogleMeetSpaceError(
      apiMessage
        ? `Google Meet could not create a room: ${apiMessage}`
        : `Google Meet could not create a room (${response.status} ${response.statusText || 'Error'}). Please try again.`,
      {
        code: 'api_error',
        status: response.status,
        retryable: true,
        requiresGoogleAuth: false,
      }
    );
  }

  const rawUri = typeof payload?.meetingUri === 'string' ? payload.meetingUri.trim() : '';
  const rawCode = typeof payload?.meetingCode === 'string' ? payload.meetingCode.trim() : '';
  const rawName = typeof payload?.name === 'string' ? payload.name.trim() : '';

  const meetingUri = rawUri || (rawCode ? `https://meet.google.com/${rawCode}` : '');
  if (!meetingUri) {
    throw new GoogleMeetSpaceError(
      'Google Meet returned an unexpected response without a meeting link. Please try again.',
      {
        code: 'invalid_response',
        status: response.status,
        retryable: true,
        requiresGoogleAuth: false,
      }
    );
  }

  const meetingCode = rawCode || rawName.split('/')[1] || meetingUri.split('/').pop() || 'Meet';

  return {
    meetingUri,
    meetingCode,
    spaceName: rawName || null,
  };
}

/**
 * Formats a shareable plain-text invite combining the provisioned Google Meet link
 * and the current canonical map view URL.
 */
export function buildSpatialReviewInviteText(
  meetingUrl: string,
  mapShareUrl?: string | null
): string {
  const cleanMeetUrl = meetingUrl.trim();
  const cleanMapUrl = typeof mapShareUrl === 'string' ? mapShareUrl.trim() : '';

  if (!cleanMapUrl) {
    return `Spatial Review Meeting\nGoogle Meet: ${cleanMeetUrl}`;
  }

  return `Spatial Review Meeting\nGoogle Meet: ${cleanMeetUrl}\nMap View: ${cleanMapUrl}`;
}

function extractAuthErrorCode(err: unknown): string {
  if (!err || typeof err !== 'object') return '';
  const rawCode = (err as { code?: unknown }).code;
  return typeof rawCode === 'string' ? rawCode.trim() : '';
}

/**
 * Maps Google Meet authorization errors (including account mismatch and
 * already-linked credential collisions) to clear, actionable messages.
 */
export function formatGoogleMeetAuthError(
  err: unknown,
  fallback: string,
  signedInEmail?: string | null
): string {
  const code = extractAuthErrorCode(err);
  const cleanEmail = typeof signedInEmail === 'string' ? signedInEmail.trim() : '';

  if (code === 'auth/user-mismatch') {
    return cleanEmail
      ? `Please authorize Google Meet using your signed-in Google account (${cleanEmail}). Selecting a different Google account is not allowed during an active session.`
      : 'Please authorize Google Meet using your signed-in Google account. Selecting a different Google account is not allowed during an active session.';
  }

  if (code === 'auth/credential-already-in-use') {
    return cleanEmail
      ? `That Google account is already linked to another CapeWise account. Please authorize Google Meet using your signed-in Google account (${cleanEmail}) or sign in with that Google account instead.`
      : 'That Google account is already linked to another CapeWise account. Please authorize Google Meet using a Google account that matches your signed-in session, or sign in with that Google account instead.';
  }

  if (code === 'auth/no-current-user') {
    return 'Please sign in to your CapeWise account before authorizing Google Meet.';
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Google Meet authorization was cancelled. Please try again and approve with your signed-in Google account.';
  }

  if (err instanceof Error && err.message.trim()) {
    return err.message;
  }

  return fallback;
}
