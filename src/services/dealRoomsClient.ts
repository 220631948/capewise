/**
 * ============================================================
 * FILE: src/services/dealRoomsClient.ts
 * PURPOSE:
 *   Browser API client for authenticated tenant deal-room management
 *   (/api/deal-rooms*) and unauthenticated external client deal-room
 *   access (/api/share/rooms/:token*).
 *
 * RESPONSIBILITIES:
 *   - Attach Firebase ID tokens to authenticated tenant API calls
 *   - Keep public /api/share/rooms/:token* requests completely free of
 *     Firebase Auth dependencies so external clients never trigger sign-in
 *   - Surface structured HTTP status codes (401, 410, 403, 429) and
 *     optional expired-link contact fallback metadata
 *
 * ARCHITECTURE ROLE:
 *   Client service layer consumed by SharedDealRoomPage, DealRoomShareDialog,
 *   and DealRoomManagementPanel.
 *
 * KEY ELEMENTS:
 *   - createDealRoom, listDealRooms, getDealRoom, updateDealRoom,
 *     revokeDealRoom, postTeamDealRoomComment
 *   - fetchPublicDealRoom, postClientDealRoomComment, recordDealRoomTelemetry
 *   - DealRoomApiError
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - @/types/dealRoom
 * ============================================================
 */

import { auth } from '@/lib/firebase';
import type {
  CreateDealRoomInput,
  DealRoomComment,
  DealRoomContactFallback,
  DealRoomRecord,
  DealRoomSourceType,
  PostDealRoomCommentInput,
  PublicDealRoomPayload,
  RecordDealRoomTelemetryInput,
  UpdateDealRoomInput,
} from '@/types/dealRoom';

export class DealRoomApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly contactFallback?: DealRoomContactFallback;

  constructor(
    message: string,
    options: { status: number; code?: string; contactFallback?: DealRoomContactFallback },
  ) {
    super(message);
    this.name = 'DealRoomApiError';
    this.status = options.status;
    this.code = options.code;
    this.contactFallback = options.contactFallback;
  }
}

async function getAuthHeaders(getIdToken?: () => Promise<string | null>): Promise<Record<string, string>> {
  const token = getIdToken
    ? await getIdToken()
    : typeof auth?.currentUser?.getIdToken === 'function'
      ? await auth.currentUser.getIdToken()
      : null;

  if (!token) {
    throw new DealRoomApiError('Please sign in to manage client deal rooms.', {
      status: 401,
      code: 'UNAUTHENTICATED',
    });
  }

  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function parseJsonOrThrow<T>(res: Response, fallbackMessage: string): Promise<T> {
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const message =
      typeof data?.error === 'string' && data.error.trim()
        ? data.error.trim()
        : fallbackMessage;
    throw new DealRoomApiError(message, {
      status: res.status,
      code: typeof data?.code === 'string' ? data.code : undefined,
      contactFallback:
        data?.contactFallback && typeof data.contactFallback === 'object'
          ? (data.contactFallback as DealRoomContactFallback)
          : undefined,
    });
  }
  return (data ?? {}) as T;
}

export async function createDealRoom(
  input: CreateDealRoomInput,
  options?: { getIdToken?: () => Promise<string | null> },
): Promise<{ room: DealRoomRecord; token: string; sharePath: string }> {
  const headers = await getAuthHeaders(options?.getIdToken);
  const res = await fetch('/api/deal-rooms', {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, 'Failed to create deal room.');
}

export async function listDealRooms(
  filters?: { sourceType?: DealRoomSourceType; sourceId?: string },
  options?: { getIdToken?: () => Promise<string | null> },
): Promise<DealRoomRecord[]> {
  const headers = await getAuthHeaders(options?.getIdToken);
  const params = new URLSearchParams();
  if (filters?.sourceType) params.set('sourceType', filters.sourceType);
  if (filters?.sourceId) params.set('sourceId', filters.sourceId);
  const queryString = params.toString();
  const res = await fetch(`/api/deal-rooms${queryString ? `?${queryString}` : ''}`, {
    method: 'GET',
    headers,
  });
  const payload = await parseJsonOrThrow<{ rooms?: DealRoomRecord[] }>(
    res,
    'Failed to load deal rooms.',
  );
  return Array.isArray(payload.rooms) ? payload.rooms : [];
}

export async function getDealRoom(
  roomId: string,
  options?: { getIdToken?: () => Promise<string | null> },
): Promise<{ room: DealRoomRecord; comments: DealRoomComment[] }> {
  const headers = await getAuthHeaders(options?.getIdToken);
  const res = await fetch(`/api/deal-rooms/${encodeURIComponent(roomId)}`, {
    method: 'GET',
    headers,
  });
  const payload = await parseJsonOrThrow<{ room: DealRoomRecord; comments?: DealRoomComment[] }>(
    res,
    'Failed to load deal room details.',
  );
  return {
    room: payload.room,
    comments: Array.isArray(payload.comments) ? payload.comments : [],
  };
}

export async function updateDealRoom(
  roomId: string,
  updates: UpdateDealRoomInput,
  options?: { getIdToken?: () => Promise<string | null> },
): Promise<{ room: DealRoomRecord; token?: string; sharePath?: string }> {
  const headers = await getAuthHeaders(options?.getIdToken);
  const res = await fetch(`/api/deal-rooms/${encodeURIComponent(roomId)}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify(updates),
  });
  return parseJsonOrThrow(res, 'Failed to update deal room.');
}

export async function revokeDealRoom(
  roomId: string,
  options?: { getIdToken?: () => Promise<string | null> },
): Promise<{ room: DealRoomRecord | null }> {
  const headers = await getAuthHeaders(options?.getIdToken);
  const res = await fetch(`/api/deal-rooms/${encodeURIComponent(roomId)}/revoke`, {
    method: 'POST',
    headers,
  });
  return parseJsonOrThrow(res, 'Failed to revoke deal room.');
}

export async function postTeamDealRoomComment(
  roomId: string,
  input: PostDealRoomCommentInput,
  options?: { getIdToken?: () => Promise<string | null> },
): Promise<{ comment: DealRoomComment; totalCount: number }> {
  const headers = await getAuthHeaders(options?.getIdToken);
  const res = await fetch(`/api/deal-rooms/${encodeURIComponent(roomId)}/comments`, {
    method: 'POST',
    headers,
    body: JSON.stringify(input),
  });
  return parseJsonOrThrow(res, 'Failed to post reply.');
}

/** Public external client viewer calls (zero Firebase Auth required) */

export async function fetchPublicDealRoom(token: string): Promise<PublicDealRoomPayload> {
  const res = await fetch(`/api/share/rooms/${encodeURIComponent(token)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  const payload = await parseJsonOrThrow<{ room: PublicDealRoomPayload }>(
    res,
    'Unable to load this deal room.',
  );
  return payload.room;
}

export async function postClientDealRoomComment(
  token: string,
  input: PostDealRoomCommentInput,
): Promise<DealRoomComment> {
  const res = await fetch(`/api/share/rooms/${encodeURIComponent(token)}/comments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(input),
  });
  const payload = await parseJsonOrThrow<{ comment: DealRoomComment }>(
    res,
    'Unable to submit your question.',
  );
  return payload.comment;
}

export async function recordDealRoomTelemetry(
  token: string,
  input: RecordDealRoomTelemetryInput,
): Promise<void> {
  try {
    await fetch(`/api/share/rooms/${encodeURIComponent(token)}/telemetry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      keepalive: true,
    });
  } catch {
    // Telemetry is best-effort and must never interrupt the client experience
  }
}
