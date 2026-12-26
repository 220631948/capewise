/**
 * ============================================================
 * FILE: src/services/mapWorkspacesService.ts
 * PURPOSE:
 *   Frontend API client for shared map workspaces, role-based collaborator
 *   invites, revocable share links, location-pinned spatial comments, and
 *   real Google Meet REST API room provisioning.
 *
 * RESPONSIBILITIES:
 *   - Communicate with /api/workspaces/maps* endpoints using Firebase Bearer auth
 *   - Provision real Google Meet rooms via POST https://meet.googleapis.com/v2/spaces
 *   - Surface structured HTTP status codes (401, 403, 404, etc.) to UI state
 *
 * ARCHITECTURE ROLE:
 *   Service layer consumed by CollaborationPanel.tsx and MapPage.tsx.
 *
 * KEY ELEMENTS:
 *   - ClientSharedMapWorkspace, ClientSpatialComment, WorkspaceRole types
 *   - WorkspaceApiError
 *   - listSharedMapWorkspaces, createSharedMapWorkspace, getSharedMapWorkspace,
 *     updateSharedMapWorkspace, inviteWorkspaceCollaborator, revokeWorkspaceInvite,
 *     updateWorkspaceMember, logWorkspaceActivity, listWorkspaceComments,
 *     createWorkspaceComment, replyToWorkspaceComment, setWorkspaceCommentStatus
 *   - createGoogleMeetSpace
 *
 * DEPENDENCIES:
 *   - Global fetch API
 *
 * DATA FLOW:
 *   Input: Firebase ID token, workspace payloads, Google Workspace OAuth access token.
 *   Output: Typed workspace, comment, and Google Meet space records.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to replace simulated Math.random() Meet links and
 *     static Team Workspace placeholder with live backend-persisted collaboration.
 *
 * AI AGENT NOTES:
 *   - Never fabricate Google Meet URLs if googleAccessToken is missing or the
 *     Meet API call fails.
 * ============================================================
 */

export type WorkspaceRole = 'view' | 'comment' | 'edit';

export interface WorkspaceViewportSnapshot {
  lat: number;
  lng: number;
  zoom: number;
  activeLayers: string[];
  baseMap: string;
}

export interface WorkspaceMember {
  uid: string;
  email: string;
  role: WorkspaceRole;
  addedAt: string;
}

export interface WorkspaceInvite {
  id: string;
  email: string;
  role: WorkspaceRole;
  invitedByUid: string;
  invitedByEmail: string;
  status: 'pending' | 'accepted' | 'revoked';
  createdAt: string;
}

export interface WorkspaceActivityItem {
  id: string;
  type: 'meet_created' | 'invite_sent' | 'share_updated' | 'member_updated';
  message: string;
  url: string | null;
  actorUid: string;
  actorEmail: string;
  createdAt: string;
}

export interface ClientSharedMapWorkspace {
  id: string;
  name: string;
  tenantId: string;
  ownerUid: string;
  ownerEmail: string;
  viewport: WorkspaceViewportSnapshot;
  shareToken: string | null;
  shareRole: WorkspaceRole;
  members: Record<string, WorkspaceMember>;
  memberUids: string[];
  invites: WorkspaceInvite[];
  activity: WorkspaceActivityItem[];
  effectiveRole: WorkspaceRole;
  createdAt: string;
  updatedAt: string;
}

export interface ClientSpatialCommentReply {
  id: string;
  authorUid: string;
  authorEmail: string;
  body: string;
  createdAt: string;
}

export interface ClientSpatialComment {
  id: string;
  workspaceId: string;
  tenantId: string;
  ownerUid: string;
  authorEmail: string;
  body: string;
  lat: number;
  lng: number;
  viewport: WorkspaceViewportSnapshot;
  status: 'open' | 'resolved';
  resolvedByUid: string | null;
  resolvedAt: string | null;
  replies: ClientSpatialCommentReply[];
  createdAt: string;
  updatedAt: string;
}

export interface ProvisionedMeetSpace {
  meetingUri: string;
  meetingCode: string;
  name: string;
}

export class WorkspaceApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status: number, code = 'REQUEST_FAILED') {
    super(message);
    this.name = 'WorkspaceApiError';
    this.status = status;
    this.code = code;
  }
}

async function apiJson<T>(
  url: string,
  idToken: string,
  options: RequestInit = {},
  shareToken: string | null = null,
): Promise<T> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${idToken}`,
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(shareToken ? { 'X-Workspace-Share-Token': shareToken } : {}),
    ...((options.headers as Record<string, string>) || {}),
  };

  const res = await fetch(url, {
    ...options,
    headers,
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new WorkspaceApiError(
      payload?.error || `Request failed with status ${res.status}`,
      res.status,
      payload?.code || 'REQUEST_FAILED',
    );
  }
  return payload as T;
}

export async function listSharedMapWorkspaces(idToken: string): Promise<ClientSharedMapWorkspace[]> {
  const data = await apiJson<{ workspaces: ClientSharedMapWorkspace[] }>('/api/workspaces/maps', idToken);
  return data.workspaces || [];
}

export async function createSharedMapWorkspace(
  idToken: string,
  input: {
    name: string;
    viewport: WorkspaceViewportSnapshot;
    shareRole?: WorkspaceRole;
  },
): Promise<ClientSharedMapWorkspace> {
  const data = await apiJson<{ workspace: ClientSharedMapWorkspace }>('/api/workspaces/maps', idToken, {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.workspace;
}

export async function getSharedMapWorkspace(
  idToken: string,
  workspaceId: string,
  shareToken: string | null = null,
): Promise<ClientSharedMapWorkspace> {
  const qs = shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : '';
  const data = await apiJson<{ workspace: ClientSharedMapWorkspace }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}${qs}`,
    idToken,
    {},
    shareToken,
  );
  return data.workspace;
}

export async function updateSharedMapWorkspace(
  idToken: string,
  workspaceId: string,
  patch: {
    name?: string;
    viewport?: WorkspaceViewportSnapshot;
    shareRole?: WorkspaceRole;
    regenerateShareToken?: boolean;
    revokeShareLink?: boolean;
  },
  shareToken: string | null = null,
): Promise<ClientSharedMapWorkspace> {
  const data = await apiJson<{ workspace: ClientSharedMapWorkspace }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}`,
    idToken,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
    shareToken,
  );
  return data.workspace;
}

export async function inviteWorkspaceCollaborator(
  idToken: string,
  workspaceId: string,
  input: { email: string; role: WorkspaceRole },
  shareToken: string | null = null,
): Promise<ClientSharedMapWorkspace> {
  const data = await apiJson<{ workspace: ClientSharedMapWorkspace }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/invites`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    shareToken,
  );
  return data.workspace;
}

export async function revokeWorkspaceInvite(
  idToken: string,
  workspaceId: string,
  inviteId: string,
  shareToken: string | null = null,
): Promise<ClientSharedMapWorkspace> {
  const data = await apiJson<{ workspace: ClientSharedMapWorkspace }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/invites/${encodeURIComponent(inviteId)}`,
    idToken,
    { method: 'DELETE' },
    shareToken,
  );
  return data.workspace;
}

export async function updateWorkspaceMember(
  idToken: string,
  workspaceId: string,
  memberUid: string,
  input: { role?: WorkspaceRole; remove?: boolean },
  shareToken: string | null = null,
): Promise<ClientSharedMapWorkspace> {
  const data = await apiJson<{ workspace: ClientSharedMapWorkspace }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/members/${encodeURIComponent(memberUid)}`,
    idToken,
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    },
    shareToken,
  );
  return data.workspace;
}

export async function logWorkspaceActivity(
  idToken: string,
  workspaceId: string,
  input: { message: string; url: string | null },
  shareToken: string | null = null,
): Promise<ClientSharedMapWorkspace> {
  const data = await apiJson<{ workspace: ClientSharedMapWorkspace }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/activity`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    shareToken,
  );
  return data.workspace;
}

export async function listWorkspaceComments(
  idToken: string,
  workspaceId: string,
  shareToken: string | null = null,
): Promise<ClientSpatialComment[]> {
  const qs = shareToken ? `?shareToken=${encodeURIComponent(shareToken)}` : '';
  const data = await apiJson<{ comments: ClientSpatialComment[] }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/comments${qs}`,
    idToken,
    {},
    shareToken,
  );
  return data.comments || [];
}

export async function createWorkspaceComment(
  idToken: string,
  workspaceId: string,
  input: {
    body: string;
    lat: number;
    lng: number;
    viewport: WorkspaceViewportSnapshot;
  },
  shareToken: string | null = null,
): Promise<ClientSpatialComment> {
  const data = await apiJson<{ comment: ClientSpatialComment }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/comments`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify(input),
    },
    shareToken,
  );
  return data.comment;
}

export async function replyToWorkspaceComment(
  idToken: string,
  workspaceId: string,
  commentId: string,
  body: string,
  shareToken: string | null = null,
): Promise<ClientSpatialComment> {
  const data = await apiJson<{ comment: ClientSpatialComment }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/comments/${encodeURIComponent(commentId)}/replies`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify({ body }),
    },
    shareToken,
  );
  return data.comment;
}

export async function setWorkspaceCommentStatus(
  idToken: string,
  workspaceId: string,
  commentId: string,
  status: 'open' | 'resolved',
  shareToken: string | null = null,
): Promise<ClientSpatialComment> {
  const data = await apiJson<{ comment: ClientSpatialComment }>(
    `/api/workspaces/maps/${encodeURIComponent(workspaceId)}/comments/${encodeURIComponent(commentId)}`,
    idToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    },
    shareToken,
  );
  return data.comment;
}

/**
 * Provisions a real Google Meet room via the Google Meet REST API v2.
 * Throws if googleAccessToken is missing or the API returns a non-OK response;
 * never fabricates a random meeting URL.
 */
export async function createGoogleMeetSpace(
  googleAccessToken: string | null | undefined,
): Promise<ProvisionedMeetSpace> {
  if (!googleAccessToken || !googleAccessToken.trim()) {
    throw new WorkspaceApiError(
      'Google Workspace is not connected. Sign in with Google to create a Meet room.',
      401,
      'GOOGLE_WORKSPACE_NOT_CONNECTED',
    );
  }

  const res = await fetch('https://meet.googleapis.com/v2/spaces', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${googleAccessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const detail = errBody?.error?.message || res.statusText || 'Unable to provision Google Meet space';
    throw new WorkspaceApiError(detail, res.status, 'MEET_API_FAILED');
  }

  const data = await res.json();
  const meetingUri = typeof data?.meetingUri === 'string' && data.meetingUri.startsWith('https://')
    ? data.meetingUri
    : '';
  const meetingCode = typeof data?.meetingCode === 'string' && data.meetingCode.trim()
    ? data.meetingCode.trim()
    : (typeof data?.name === 'string' ? data.name.split('/').pop() || '' : '');

  if (!meetingUri) {
    throw new WorkspaceApiError(
      'Google Meet API returned an incomplete space response without a meetingUri.',
      502,
      'MEET_URI_MISSING',
    );
  }

  return {
    meetingUri,
    meetingCode,
    name: typeof data?.name === 'string' ? data.name : '',
  };
}
