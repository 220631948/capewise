/**
 * ============================================================
 * FILE: src/hooks/useTenantOverlaySource.ts
 * PURPOSE:
 *   Authenticated client hook for fetching the tenant's pre-built
 *   property overlay descriptor from GET /api/tiles/tenant-overlay/descriptor.
 *   Enables ActiveVectorLayer to overlay dynamic tenant property attributes
 *   above the public PMTiles cadastral base layer without triggering live
 *   Firestore queries on map load or zoom.
 *
 * RESPONSIBILITIES:
 *   - Skip fetching for guest sessions or when disabled
 *   - Attach the authenticated Firebase ID token via Authorization header
 *   - Validate the returned descriptor via parseTenantOverlayDescriptor
 *   - Cache the short-lived descriptor per user UID until near expiry
 *   - Fail closed (return null) on 404/network/validation errors so the
 *     public PMTiles base layer keeps rendering uninterrupted
 *
 * ARCHITECTURE ROLE:
 *   Bridges the authenticated tenant overlay descriptor route to MapLibre
 *   GeoJSON sources in ActiveVectorLayer.
 *
 * KEY ELEMENTS:
 *   - useTenantOverlaySource({ enabled, user })
 *   - buildTenantOverlaySourceSpec (pure helper)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - ../utils/apiConfig (resolveApiUrl)
 *   - ../types/tenantOverlay (parseTenantOverlayDescriptor)
 *
 * DATA FLOW:
 *   Input: authenticated user handle + enabled boolean
 *   Output: validated TenantOverlayDescriptor | null
 *
 * AI AGENT NOTES:
 *   - Never persist SAS URLs in localStorage or sessionStorage.
 *   - Always clear cached descriptors when user identity changes.
 * ============================================================
 */

import { useEffect, useState } from 'react';
import {
  parseTenantOverlayDescriptor,
  type TenantOverlayDescriptor,
} from '../types/tenantOverlay';

import { apiFetch } from '@/lib/apiClient';
export interface TenantOverlayAuthUser {
  uid: string;
  getIdToken: () => Promise<string>;
}

export interface TenantOverlaySourceSpec {
  kind: 'overlay';
  artifactUrl: string;
  version: string;
  tenantId: string;
  featureCount: number;
  builtAt: string;
}

interface CacheEntry {
  uid: string;
  descriptor: TenantOverlayDescriptor;
  expiresAtMs: number;
}

const EXPIRY_SAFETY_MARGIN_MS = 60_000;
let overlayCache: CacheEntry | null = null;
let overlayInFlight: Promise<TenantOverlayDescriptor | null> | null = null;

/** Pure helper: convert a validated descriptor into a MapLibre-ready overlay spec. */
export function buildTenantOverlaySourceSpec(
  descriptorInput: unknown,
): TenantOverlaySourceSpec | null {
  const parsed = parseTenantOverlayDescriptor(descriptorInput);
  if (!parsed.ok) return null;
  return {
    kind: 'overlay',
    artifactUrl: parsed.value.artifactUrl,
    version: parsed.value.version,
    tenantId: parsed.value.tenantId,
    featureCount: parsed.value.featureCount,
    builtAt: parsed.value.builtAt,
  };
}

async function fetchTenantOverlayDescriptor(
  user: TenantOverlayAuthUser,
): Promise<TenantOverlayDescriptor | null> {
  const now = Date.now();
  if (
    overlayCache &&
    overlayCache.uid === user.uid &&
    overlayCache.expiresAtMs - EXPIRY_SAFETY_MARGIN_MS > now
  ) {
    return overlayCache.descriptor;
  }

  if (overlayInFlight) {
    return overlayInFlight;
  }

  overlayInFlight = (async () => {
    try {
      const idToken = await user.getIdToken();
      if (!idToken) return null;

      const response = await apiFetch('/api/tiles/tenant-overlay/descriptor', {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        retryOn5xx: false,
        silentAuthProbe: true,
      });
      if (!response.ok) return null;

      const json: unknown = await response.json();
      const parsed = parseTenantOverlayDescriptor(json);
      if (!parsed.ok) return null;

      overlayCache = {
        uid: user.uid,
        descriptor: parsed.value,
        expiresAtMs: Date.parse(parsed.value.expiresOn),
      };
      return parsed.value;
    } catch {
      return null;
    } finally {
      overlayInFlight = null;
    }
  })();

  return overlayInFlight;
}

export function useTenantOverlaySource(options: {
  enabled: boolean;
  user: TenantOverlayAuthUser | null | undefined;
}): {
  spec: TenantOverlaySourceSpec | null;
  descriptor: TenantOverlayDescriptor | null;
  loaded: boolean;
} {
  const { enabled, user } = options;
  const uid = user?.uid ?? null;
  const [descriptor, setDescriptor] = useState<TenantOverlayDescriptor | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled || !user || !uid) {
      setDescriptor(null);
      setLoaded(false);
      return;
    }

    let cancelled = false;
    fetchTenantOverlayDescriptor(user).then((resolved) => {
      if (cancelled) return;
      setDescriptor(resolved);
      setLoaded(true);
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, uid, user]);

  return {
    spec: descriptor ? buildTenantOverlaySourceSpec(descriptor) : null,
    descriptor,
    loaded,
  };
}
