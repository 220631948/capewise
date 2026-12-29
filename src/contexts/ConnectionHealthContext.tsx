/**
 * ============================================================
 * FILE: src/contexts/ConnectionHealthContext.tsx
 * PURPOSE:
 *   Monitors connectivity of platform and external data services
 *   (Firestore, CoCT open-data parcel/zoning endpoints, and API/tile
 *   health) by polling the cached backend readiness endpoint
 *   `GET /api/health/services`.
 *
 * RESPONSIBILITIES:
 *   - Maintain the list of monitored services and their status
 *   - Fetch aggregated readiness from GET /api/health/services with a 3000ms timeout
 *   - Mark services offline with clear error messages when the readiness fetch fails
 *   - Keep probing consumer-aware so landing and auth routes issue zero health requests
 *
 * ARCHITECTURE ROLE:
 *   Global provider feeding connection/health status to banners,
 *   layout status indicators, and diagnostics panels.
 *
 * KEY ELEMENTS:
 *   - ConnectionHealthProvider, useConnectionHealth
 *   - fetchServicesHealth, resolveProbeErrorMessage
 *   - ServiceHealth / ServiceStatus types, INITIAL_SERVICES (exported)
 *
 * DEPENDENCIES:
 *   - react
 *   - @/config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     services array; periodic checkAllServices() calls against GET /api/health/services
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced client-side firebase/firestore and direct ArcGIS probes with
 *     GET /api/health/services so Firestore outages/timeouts and network errors surface
 *     as `offline` and public `/sources` visits never load the Firebase client SDK.
 *   - 2026-10-09 (OPT-053 / PERF-023): consumer-aware scheduling preserved so `/`,
 *     `/sign-in`, `/sign-up`, and `/register-tenant` issue 0 health requests.
 *   - 2026-09-08: Memoized getServiceStatus and ConnectionHealthContext value with useMemo.
 *
 * AI AGENT NOTES:
 *   - Keep health check timeouts at 3000ms via AbortSignal.timeout(3000).
 *   - Never import firebase/firestore or firebaseLazy here.
 *   - Do NOT relocate the provider into `AppLayout`: `/sources` and `/sources/:sourceId`
 *     are public routes that render consumers via SourcesHealthLayout.
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';

export type ServiceStatus = 'operational' | 'degraded' | 'offline' | 'checking';

export interface ServiceHealth {
  id: string;
  name: string;
  endpoint: string;
  status: ServiceStatus;
  lastChecked: Date | null;
  errorMessage?: string;
  httpCode?: number;
}

interface ConnectionHealthContextType {
  services: ServiceHealth[];
  checkAllServices: () => Promise<void>;
  getServiceStatus: (id: string) => ServiceStatus;
  registerConsumer: () => () => void;
}

export interface FetchServicesHealthOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  fallbackServices?: ServiceHealth[];
}

interface RawServiceHealthItem {
  id?: unknown;
  name?: unknown;
  endpoint?: unknown;
  status?: unknown;
  lastChecked?: unknown;
  httpCode?: unknown;
  errorMessage?: unknown;
}

const VALID_STATUSES: ReadonlySet<ServiceStatus> = new Set([
  'operational',
  'degraded',
  'offline',
  'checking',
]);

export function resolveProbeErrorMessage(error: unknown): string {
  const errName = error instanceof Error ? error.name : (error as { name?: unknown } | null)?.name;
  if (errName === 'AbortError' || errName === 'TimeoutError') {
    return 'Probe timed out';
  }
  const errMessage =
    error instanceof Error ? error.message : (error as { message?: unknown } | null)?.message;
  return typeof errMessage === 'string' && errMessage.length > 0
    ? errMessage
    : 'Network probe failed';
}

const ConnectionHealthContext = createContext<ConnectionHealthContextType | undefined>(undefined);

export const INITIAL_SERVICES: ServiceHealth[] = [
  {
    id: 'firestore',
    name: 'Firebase Database',
    endpoint: 'Firestore',
    status: 'operational',
    lastChecked: null,
  },
  {
    id: 'cct-parcels',
    name: 'CCT Cadastral Parcels (Open Data)',
    endpoint: `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}?f=json`,
    status: 'operational',
    lastChecked: null,
  },
  {
    id: 'cct-zoning',
    name: 'CCT Zoning Base (Open Data)',
    endpoint: `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}?f=json`,
    status: 'operational',
    lastChecked: null,
  },
  {
    id: 'open-basemap',
    name: 'Open MapGL Tile Services',
    endpoint: '/api/health',
    status: 'operational',
    lastChecked: null,
  },
];

function markAllOffline(
  fallbackServices: ServiceHealth[],
  errorMessage: string,
  httpCode?: number,
): ServiceHealth[] {
  const checkedAt = new Date();
  return fallbackServices.map((service) => ({
    id: service.id,
    name: service.name,
    endpoint: service.endpoint,
    status: 'offline',
    lastChecked: checkedAt,
    ...(typeof httpCode === 'number' ? { httpCode } : {}),
    errorMessage,
  }));
}

function normalizeServiceItem(item: RawServiceHealthItem, checkedAt: Date): ServiceHealth | null {
  if (typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.endpoint !== 'string') {
    return null;
  }
  const status: ServiceStatus =
    typeof item.status === 'string' && VALID_STATUSES.has(item.status as ServiceStatus)
      ? (item.status as ServiceStatus)
      : 'offline';

  let lastChecked = checkedAt;
  if (typeof item.lastChecked === 'string') {
    const parsed = new Date(item.lastChecked);
    if (!Number.isNaN(parsed.getTime())) {
      lastChecked = parsed;
    }
  }

  return {
    id: item.id,
    name: item.name,
    endpoint: item.endpoint,
    status,
    lastChecked,
    ...(typeof item.httpCode === 'number' ? { httpCode: item.httpCode } : {}),
    ...(typeof item.errorMessage === 'string' && item.errorMessage.length > 0
      ? { errorMessage: item.errorMessage }
      : {}),
  };
}

export async function fetchServicesHealth(
  options: FetchServicesHealthOptions = {},
): Promise<ServiceHealth[]> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 3000;
  const fallbackServices = options.fallbackServices ?? INITIAL_SERVICES;

  try {
    const response = await fetchImpl('/api/health/services', {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      return markAllOffline(fallbackServices, `HTTP ${response.status}`, response.status);
    }

    const payload = (await response.json()) as { services?: unknown } | null;
    if (!payload || !Array.isArray(payload.services) || payload.services.length === 0) {
      return markAllOffline(fallbackServices, 'Invalid health response');
    }

    const now = new Date();
    const normalized = payload.services
      .map((entry) => normalizeServiceItem(entry as RawServiceHealthItem, now))
      .filter((entry): entry is ServiceHealth => entry !== null);

    if (normalized.length === 0) {
      return markAllOffline(fallbackServices, 'Invalid health response');
    }

    return normalized;
  } catch (error: unknown) {
    return markAllOffline(fallbackServices, resolveProbeErrorMessage(error));
  }
}

export const ConnectionHealthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [services, setServices] = useState<ServiceHealth[]>(INITIAL_SERVICES);
  const isCheckingRef = useRef(false);
  const consumerCountRef = useRef(0);
  // State, not just the ref, so the scheduling effect re-runs when the count leaves zero.
  const [consumerCount, setConsumerCount] = useState(0);
  // The effect must react to the zero/non-zero TRANSITION only: depending on the raw count
  // would re-arm (and double-fire) the probe on every additional consumer mount.
  const hasConsumers = consumerCount > 0;

  const registerConsumer = useCallback(() => {
    consumerCountRef.current += 1;
    setConsumerCount(consumerCountRef.current);
    return () => {
      consumerCountRef.current -= 1;
      setConsumerCount(consumerCountRef.current);
    };
  }, []);

  const checkAllServices = useCallback(async () => {
    if (isCheckingRef.current) return;
    isCheckingRef.current = true;
    try {
      const updatedServices = await fetchServicesHealth();
      setServices(updatedServices);
    } finally {
      isCheckingRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOffline = () => {
      setServices((prev) =>
        prev.map((s) => ({
          ...s,
          status: 'offline',
          lastChecked: new Date(),
          errorMessage: 'Browser offline',
        })),
      );
    };
    const handleOnline = () => {
      if (hasConsumers) {
        void checkAllServices();
      }
    };
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [checkAllServices, hasConsumers]);

  useEffect(() => {
    // Nothing on this route reads connection state, so nothing is probed. The effect
    // re-runs when a consumer mounts, which is what arms the check on /sources and /app/*.
    if (!hasConsumers) return;

    // Schedule health checks during idle time after map/route is fully painted
    const scheduleIdleCheck = () => {
      if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
        return (window as unknown as {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }).requestIdleCallback(() => {
          void checkAllServices();
        }, { timeout: 8000 });
      } else {
        return setTimeout(() => {
          void checkAllServices();
        }, 4000);
      }
    };

    const timerId = scheduleIdleCheck();

    // Re-check periodically every 5 minutes
    const interval = setInterval(() => {
      scheduleIdleCheck();
    }, 5 * 60 * 1000);

    return () => {
      if (typeof window !== 'undefined' && 'cancelIdleCallback' in window && typeof timerId === 'number') {
        try {
          (window as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(timerId);
        } catch (e) {
          void e;
        }
      } else {
        clearTimeout(timerId);
      }
      clearInterval(interval);
    };
  }, [checkAllServices, hasConsumers]);

  const getServiceStatus = useCallback((id: string) => {
    return services.find((s) => s.id === id)?.status || 'offline';
  }, [services]);

  const value = useMemo(() => ({
    services,
    checkAllServices,
    getServiceStatus,
    registerConsumer,
  }), [services, checkAllServices, getServiceStatus, registerConsumer]);

  return (
    <ConnectionHealthContext.Provider value={value}>
      {children}
    </ConnectionHealthContext.Provider>
  );
};

export const useConnectionHealth = () => {
  const context = useContext(ConnectionHealthContext);
  const registerConsumer = context?.registerConsumer;

  // Registration is what tells the provider that some mounted component actually reads
  // connection state. Hook order stays unconditional, so the throw below is still reached.
  useEffect(() => {
    if (!registerConsumer) return;
    return registerConsumer();
  }, [registerConsumer]);

  if (context === undefined) {
    throw new Error('useConnectionHealth must be used within a ConnectionHealthProvider');
  }
  return context;
};
