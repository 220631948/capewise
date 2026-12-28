/*
 * FILE: src/hooks/useVerifiedLocations.ts
 * PURPOSE: Hook to fetch tenant-scoped verified location overrides from the
 *          server API with a tenant-keyed invalidatable cache.
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced unscoped Firestore singleton cache with a
 *     tenant-keyed client cache backed by GET /api/osint/verified-locations,
 *     supporting explicit invalidation after saveVerification, resetting on
 *     tenant switch, and never caching failed fetches as [].
 */

import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';

export interface VerifiedLocation {
  id: string;
  tenantId?: string;
  featureId?: string;
  erfNumber?: string;
  layerId: string;
  originalCoords: [number, number];
  newCoords: [number, number];
  reason: string;
  verifiedBy: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  verifiedAt: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  updatedAt?: any;
}

export type VerifiedLocationsFetcher = (
  tenantKey: string,
  getIdToken: () => Promise<string>,
) => Promise<VerifiedLocation[]>;

export interface VerifiedLocationsCacheStore {
  getCached: (tenantKey: string) => VerifiedLocation[] | undefined;
  fetchForTenant: (
    tenantKey: string,
    getIdToken: () => Promise<string>,
  ) => Promise<VerifiedLocation[]>;
  invalidate: (tenantKey?: string) => void;
  clear: () => void;
  subscribe: (listener: (invalidatedTenantKey?: string) => void) => () => void;
}

async function defaultFetchVerifiedLocations(
  _tenantKey: string,
  getIdToken: () => Promise<string>,
): Promise<VerifiedLocation[]> {
  const token = await getIdToken();
  const response = await fetch('/api/osint/verified-locations', {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    let message = `Failed to load verified locations (HTTP ${response.status})`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // Ignore non-JSON error bodies
    }
    throw new Error(message);
  }

  const payload = (await response.json()) as { locations?: VerifiedLocation[] };
  return Array.isArray(payload.locations) ? payload.locations : [];
}

export function createVerifiedLocationsCache(
  fetcher: VerifiedLocationsFetcher = defaultFetchVerifiedLocations,
): VerifiedLocationsCacheStore {
  const cacheByTenant = new Map<string, VerifiedLocation[]>();
  const inFlightByTenant = new Map<string, Promise<VerifiedLocation[]>>();
  const versionByTenant = new Map<string, number>();
  const listeners = new Set<(invalidatedTenantKey?: string) => void>();

  const bumpVersion = (tenantKey?: string) => {
    if (tenantKey) {
      versionByTenant.set(tenantKey, (versionByTenant.get(tenantKey) ?? 0) + 1);
    } else {
      for (const key of new Set([...cacheByTenant.keys(), ...inFlightByTenant.keys(), ...versionByTenant.keys()])) {
        versionByTenant.set(key, (versionByTenant.get(key) ?? 0) + 1);
      }
    }
  };

  const notify = (invalidatedTenantKey?: string) => {
    for (const listener of listeners) {
      listener(invalidatedTenantKey);
    }
  };

  return {
    getCached(tenantKey: string): VerifiedLocation[] | undefined {
      return cacheByTenant.get(tenantKey);
    },

    async fetchForTenant(
      tenantKey: string,
      getIdToken: () => Promise<string>,
    ): Promise<VerifiedLocation[]> {
      const cached = cacheByTenant.get(tenantKey);
      if (cached !== undefined) return cached;

      const existing = inFlightByTenant.get(tenantKey);
      if (existing) return existing;

      const requestVersion = versionByTenant.get(tenantKey) ?? 0;

      const promise = (async () => {
        try {
          const data = await fetcher(tenantKey, getIdToken);
          // Only populate cache if not invalidated while in flight
          if ((versionByTenant.get(tenantKey) ?? 0) === requestVersion) {
            cacheByTenant.set(tenantKey, data);
          }
          return data;
        } finally {
          if (inFlightByTenant.get(tenantKey) === promise) {
            inFlightByTenant.delete(tenantKey);
          }
        }
      })();

      inFlightByTenant.set(tenantKey, promise);
      return promise;
    },

    invalidate(tenantKey?: string): void {
      bumpVersion(tenantKey);
      if (tenantKey) {
        cacheByTenant.delete(tenantKey);
        inFlightByTenant.delete(tenantKey);
      } else {
        cacheByTenant.clear();
        inFlightByTenant.clear();
      }
      notify(tenantKey);
    },

    clear(): void {
      bumpVersion();
      cacheByTenant.clear();
      inFlightByTenant.clear();
      notify(undefined);
    },

    subscribe(listener: (invalidatedTenantKey?: string) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const defaultVerifiedLocationsCache = createVerifiedLocationsCache();

/**
 * Invalidate cached verified locations for a specific tenant (or all tenants
 * when omitted) and notify mounted `useVerifiedLocations` consumers to refresh.
 */
export function invalidateVerifiedLocationsCache(tenantId?: string): void {
  defaultVerifiedLocationsCache.invalidate(tenantId);
}

/** Clear all cached verified locations (e.g. on logout or test reset). */
export function clearVerifiedLocationsCache(): void {
  defaultVerifiedLocationsCache.clear();
}

export function useVerifiedLocations() {
  const { user, claims } = useAuth();
  const tenantKey =
    (typeof claims?.tenantId === 'string' && claims.tenantId.trim()) ||
    user?.uid ||
    null;

  const [verifiedLocations, setVerifiedLocations] = useState<VerifiedLocation[]>(() => {
    if (!tenantKey) return [];
    return defaultVerifiedLocationsCache.getCached(tenantKey) ?? [];
  });
  const [loading, setLoading] = useState<boolean>(() => {
    if (!tenantKey) return false;
    return defaultVerifiedLocationsCache.getCached(tenantKey) === undefined;
  });
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    if (!tenantKey) return;
    return defaultVerifiedLocationsCache.subscribe((invalidatedTenant) => {
      if (!invalidatedTenant || invalidatedTenant === tenantKey) {
        setRefreshTick((tick) => tick + 1);
      }
    });
  }, [tenantKey]);

  const refresh = useCallback(() => {
    if (!tenantKey) return;
    defaultVerifiedLocationsCache.invalidate(tenantKey);
  }, [tenantKey]);

  useEffect(() => {
    if (!user || !tenantKey) {
      setVerifiedLocations([]);
      setLoading(false);
      setError(null);
      return;
    }

    const cached = defaultVerifiedLocationsCache.getCached(tenantKey);
    if (cached !== undefined) {
      setVerifiedLocations(cached);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setVerifiedLocations([]);
    setLoading(true);
    setError(null);

    defaultVerifiedLocationsCache
      .fetchForTenant(tenantKey, () => user.getIdToken())
      .then((data) => {
        if (cancelled) return;
        setVerifiedLocations(data);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message =
          err instanceof Error ? err.message : 'Failed to load verified locations.';
        setError(message);
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, tenantKey, refreshTick]);

  return { verifiedLocations, loading, error, refresh };
}
