/**
 * ============================================================
 * FILE: src/services/share/snapshotShareClient.ts
 * PURPOSE:
 *   Browser-side API client for minting, listing, revoking (authenticated),
 *   and resolving (public read-only) tokenized snapshot share links.
 *
 * RESPONSIBILITIES:
 *   - Build canonical /share/compare/:token and /share/map/:token URLs
 *   - POST /api/share/snapshots with Firebase ID token to mint expiring links
 *   - GET /api/share/snapshots to list active/recent tenant snapshot links
 *   - POST /api/share/snapshots/:snapshotId/revoke to revoke links on demand
 *   - GET /api/share/snapshots/:token without authentication for external viewers
 *
 * ARCHITECTURE ROLE:
 *   Client service layer bridging ComparePage, SavedMapsPage, SnapshotShareDialog,
 *   SharedComparePage, and SharedMapPage with the Express snapshot share API.
 *
 * KEY ELEMENTS:
 *   - buildSnapshotShareUrl
 *   - createSnapshotShareLink, listSnapshotShareLinks, revokeSnapshotShareLink
 *   - resolvePublicSnapshot (discriminated union with fail-closed 401/410 states)
 *
 * DEPENDENCIES:
 *   - @/lib/firebase (auth)
 *   - ./snapshotShareTypes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial client adapter for read-only tokenized snapshot links.
 * ============================================================
 */

import { auth } from '@/lib/firebase';
import type {
  CreateSnapshotInput,
  CreateSnapshotResponse,
  PublicSnapshotResponse,
  SnapshotKind,
  SnapshotSummary,
} from './snapshotShareTypes';

export interface SnapshotClientAuthOptions {
  getIdToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
  origin?: string;
}

export interface CreatedShareLinkResult extends CreateSnapshotResponse {
  shareUrl: string;
}

export type PublicSnapshotResolution =
  | { ok: true; snapshot: PublicSnapshotResponse }
  | {
      ok: false;
      status: number;
      code: string;
      message: string;
    };

export function buildSnapshotShareUrl(
  origin: string,
  kind: SnapshotKind,
  token: string
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  return `${cleanOrigin}/share/${kind}/${encodeURIComponent(token)}`;
}

async function resolveBearerToken(options?: SnapshotClientAuthOptions): Promise<string> {
  if (options?.getIdToken) {
    const token = await options.getIdToken();
    if (token) return token;
  } else if (typeof auth?.currentUser?.getIdToken === 'function') {
    const token = await auth.currentUser.getIdToken();
    if (token) return token;
  }
  throw new Error('Sign in to your workspace to create or manage snapshot share links.');
}

export async function createSnapshotShareLink(
  input: CreateSnapshotInput,
  options?: SnapshotClientAuthOptions
): Promise<CreatedShareLinkResult> {
  const idToken = await resolveBearerToken(options);
  const fetchFn = options?.fetchImpl ?? fetch;

  const res = await fetchFn('/api/share/snapshots', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(input),
  });

  const data = (await res.json().catch(() => null)) as
    | (CreateSnapshotResponse & { error?: string })
    | { error?: string }
    | null;

  if (!res.ok || !data || !('token' in data)) {
    throw new Error(data?.error || 'Could not generate a snapshot share link.');
  }

  const origin =
    options?.origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const shareUrl = buildSnapshotShareUrl(origin, data.kind, data.token);

  return {
    ...data,
    shareUrl,
  };
}

export async function listSnapshotShareLinks(
  kind?: SnapshotKind,
  options?: SnapshotClientAuthOptions
): Promise<SnapshotSummary[]> {
  const idToken = await resolveBearerToken(options);
  const fetchFn = options?.fetchImpl ?? fetch;
  const query = kind ? `?kind=${encodeURIComponent(kind)}` : '';

  const res = await fetchFn(`/api/share/snapshots${query}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  const data = (await res.json().catch(() => null)) as
    | { snapshots?: SnapshotSummary[]; error?: string }
    | null;

  if (!res.ok || !Array.isArray(data?.snapshots)) {
    throw new Error(data?.error || 'Could not load existing snapshot links.');
  }

  return data.snapshots;
}

export async function revokeSnapshotShareLink(
  snapshotId: string,
  options?: SnapshotClientAuthOptions
): Promise<{ snapshotId: string; revokedAt: string }> {
  const idToken = await resolveBearerToken(options);
  const fetchFn = options?.fetchImpl ?? fetch;

  const res = await fetchFn(
    `/api/share/snapshots/${encodeURIComponent(snapshotId)}/revoke`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    }
  );

  const data = (await res.json().catch(() => null)) as
    | { snapshotId?: string; revokedAt?: string; error?: string }
    | null;

  if (!res.ok || !data?.revokedAt) {
    throw new Error(data?.error || 'Could not revoke this snapshot link.');
  }

  return {
    snapshotId: data.snapshotId ?? snapshotId,
    revokedAt: data.revokedAt,
  };
}

export async function resolvePublicSnapshot(
  token: string,
  expectedKind?: SnapshotKind,
  options?: { fetchImpl?: typeof fetch }
): Promise<PublicSnapshotResolution> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    return {
      ok: false,
      status: 401,
      code: 'SNAPSHOT_INVALID',
      message: 'This share link is invalid or incomplete.',
    };
  }

  const fetchFn = options?.fetchImpl ?? fetch;
  const query = expectedKind ? `?kind=${encodeURIComponent(expectedKind)}` : '';

  try {
    const res = await fetchFn(
      `/api/share/snapshots/${encodeURIComponent(cleanToken)}${query}`,
      {
        method: 'GET',
        headers: {
          Accept: 'application/json',
        },
      }
    );

    const data = (await res.json().catch(() => null)) as
      | { snapshot?: PublicSnapshotResponse; error?: string; code?: string }
      | null;

    if (!res.ok || !data?.snapshot) {
      const code = data?.code || (res.status === 410 ? 'SNAPSHOT_EXPIRED' : 'SNAPSHOT_INVALID');
      const fallbackMessage =
        res.status === 410
          ? 'This shared snapshot link has expired or been revoked.'
          : res.status === 401
            ? 'This share link is invalid or unrecognized.'
            : 'Unable to load this shared snapshot right now.';
      return {
        ok: false,
        status: res.status,
        code,
        message: data?.error || fallbackMessage,
      };
    }

    if (expectedKind && data.snapshot.kind !== expectedKind) {
      return {
        ok: false,
        status: 401,
        code: 'SNAPSHOT_INVALID',
        message: 'This share link does not match the requested view.',
      };
    }

    return { ok: true, snapshot: data.snapshot };
  } catch {
    return {
      ok: false,
      status: 0,
      code: 'NETWORK_ERROR',
      message: 'Unable to reach the snapshot service. Check your connection and try again.',
    };
  }
}
