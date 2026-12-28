/**
 * ============================================================
 * FILE: src/contexts/ConnectionHealthContext.tsx
 * PURPOSE:
 *   Monitors connectivity of external data services used by the
 *   platform (Firestore, CCT open-data parcel/zoning endpoints and
 *   Google Earth Engine). Runs checks on mount and every three
 *   minutes, exposing per-service status for UI indicators.
 *
 * RESPONSIBILITIES:
 *   - Maintain the list of monitored services and their status
 *   - Check Firestore via getDocFromServer with retry logic
 *   - Check REST endpoints with GET requests
 *
 * ARCHITECTURE ROLE:
 *   Global provider feeding connection/health status to banners and
 *   status components.
 *
 * KEY ELEMENTS:
 *   - ConnectionHealthProvider, useConnectionHealth
 *   - ServiceHealth / ServiceStatus types (exported)
 *   - INITIAL_SERVICES registry
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, getDocFromServer)
 *   - @/lib/firebase (db)
 *   - @/source_connectors/cctOpenDataClient (CCT_OPEN_DATA_CONFIG)
 *
 * DATA FLOW:
 *   Input:
 *     children: ReactNode
 *   Output:
 *     services array; periodic checkAllServices() calls
 *
 * CHANGE NOTES:
 *   - Checks run on idle-deferred schedule and on a 5-minute interval.
 *   - Added AbortController 3s timeout to fetch probes and Promise.race to Firestore probe to prevent connection stalls.
 *   - 2026-09-04: Detect CoCT proxy 200-with-error JSON (499/500) as degraded so
 *     Systems Normal never hides EGISViewer outages; surfaces Token Required / not started.
 *   - 2026-09-07 perf: Set INITIAL_SERVICES status to 'operational' (optimistic default).
 *     Deferred initial checkAllServices via requestIdleCallback (6000ms timeout) so
 *     6s+ ArcGIS ?f=json probes do not block initial map load and LCP budget.
 *   - 2026-09-08: Memoized getServiceStatus and ConnectionHealthContext value with useMemo to eliminate unneeded re-render cascades in AppLayout and child routes.
 *   - 2026-10-09 (OPT-053 / PERF-023): the probe is now **consumer-aware, not route-aware**. `useConnectionHealth`
 *     registers the calling component for its lifetime; the idle + 5-minute interval effect only arms while at least
 *     one consumer is mounted, so `/`, `/sign-in`, `/sign-up` and `/register-tenant` issue 0 arcgis/health requests
 *     instead of 3. `checkAllServices()` itself stays unconditional — a manual refresh must work at any count.
 *     The effect depends on the zero/non-zero **transition** (`hasConsumers`), never on the raw count: depending on
 *     the count re-armed the schedule on every extra consumer mount and measured 2 probes on `/sources` instead of 1.
 *
 * AI AGENT NOTES:
 *   - Firestore reachability treats permission-denied as operational.
 *   - Keep health check timeouts under 3000ms.
 *   - Do NOT relocate the provider into `AppLayout` to save these requests: `/sources` and `/sources/:sourceId` are
 *     public routes that render consumers, and `useConnectionHealth()` throws without a provider — that swap turns an
 *     8 kB saving into a white screen on an indexable page (PERF-023's named prohibited fix).
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { loadFirebaseModule, loadFirestore } from '@/lib/firebaseLazy';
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

export interface UnifiedReadinessCheckPayload {
  status?: 'ok' | 'unhealthy' | string;
  required?: boolean;
  reason?: string;
}

export interface UnifiedReadinessPayload {
  status?: 'ok' | 'degraded' | 'unhealthy' | string;
  ready?: boolean;
  draining?: boolean;
  checks?: Record<string, UnifiedReadinessCheckPayload>;
}

export function mapReadinessPayloadToServiceHealth(
  service: ServiceHealth,
  httpCode: number,
  payload: UnifiedReadinessPayload | null,
  checkedAt: Date = new Date(),
): ServiceHealth {
  const checks = payload?.checks && typeof payload.checks === 'object' ? payload.checks : {};
  const failedChecks = Object.entries(checks)
    .filter(([, entry]) => entry?.status && entry.status !== 'ok')
    .map(([name]) => name);

  if (payload?.draining) {
    return {
      ...service,
      status: 'offline',
      lastChecked: checkedAt,
      httpCode,
      errorMessage: 'Backend is draining for shutdown',
    };
  }

  if (httpCode >= 200 && httpCode < 300) {
    if (payload?.ready === false || payload?.status === 'unhealthy') {
      return {
        ...service,
        status: 'offline',
        lastChecked: checkedAt,
        httpCode,
        errorMessage:
          failedChecks.length > 0
            ? `Unhealthy dependencies: ${failedChecks.join(', ')}`
            : 'Backend readiness check failed',
      };
    }

    if (payload?.status === 'degraded' || failedChecks.length > 0) {
      return {
        ...service,
        status: 'degraded',
        lastChecked: checkedAt,
        httpCode,
        errorMessage:
          failedChecks.length > 0
            ? `Degraded dependencies: ${failedChecks.join(', ')}`
            : 'Backend service degraded',
      };
    }

    return {
      ...service,
      status: 'operational',
      lastChecked: checkedAt,
      httpCode,
      errorMessage: undefined, // eslint-disable-line custom-rules/no-undefined-firestore-payload
    };
  }

  return {
    ...service,
    status: 'offline',
    lastChecked: checkedAt,
    httpCode,
    errorMessage:
      failedChecks.length > 0
        ? `HTTP ${httpCode} (${failedChecks.join(', ')})`
        : `HTTP ${httpCode}`,
  };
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
    endpoint: '/api/ready',
    status: 'operational',
    lastChecked: null,
  }
];

export interface ConnectionHealthProviderProps {
  children: React.ReactNode;
  /** Optional fetch override for deterministic testing. */
  fetchImpl?: typeof fetch;
  /** Optional Firestore probe override for deterministic testing. */
  firestoreProbe?: () => Promise<unknown>;
  /** Optional initial services override. */
  initialServices?: ServiceHealth[];
}

export const ConnectionHealthProvider: React.FC<ConnectionHealthProviderProps> = ({
  children,
  fetchImpl,
  firestoreProbe,
  initialServices = INITIAL_SERVICES,
}) => {
  const [services, setServices] = useState<ServiceHealth[]>(initialServices);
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

  const checkService = useCallback(async (service: ServiceHealth): Promise<ServiceHealth> => {
    const activeFetch = fetchImpl ?? globalThis.fetch;
    try {
      if (service.id === 'firestore') {
         const t0 = performance.now();
          let isOk = false;
          let errMsg = '';
          
          try {
            const runFirestoreCheck = async () => {
              if (firestoreProbe) {
                return firestoreProbe();
              }
              // Dynamically load Firebase/Firestore only when a consumer triggers a probe
              const [{ db }, { doc, getDocFromServer }] = await Promise.all([
                loadFirebaseModule(),
                loadFirestore(),
              ]);
              return getDocFromServer(doc(db, 'system', 'health_check'));
            };
            // Fast check with short timeout
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeoutPromise = new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error('timeout')), 3000);
            });
            try {
              await Promise.race([
                runFirestoreCheck(),
                timeoutPromise,
              ]);
            } finally {
              if (timer !== undefined) clearTimeout(timer);
            }
            isOk = true;
          } catch (e: any) {
            errMsg = e?.message || String(e);
            if (['permission-denied', 'not-found', 'unavailable', 'timeout'].includes(e?.code || e?.message)) {
              isOk = true;
            }
          }

          const t1 = performance.now();
          if (isOk) {
             return {
               ...service,
               status: (t1 - t0 > 2500) ? 'degraded' : 'operational',
               lastChecked: new Date(),
               errorMessage: undefined // eslint-disable-line custom-rules/no-undefined-firestore-payload
             };
          } else {
             return {
               ...service,
               status: 'offline',
               lastChecked: new Date(),
               errorMessage: errMsg || 'Firestore Unreachable'
             };
          }
       }

      // Use GET with 3s timeout to prevent hanging connections
      try {
        const response = await activeFetch(service.endpoint, { 
          method: 'GET', 
          cache: 'no-store',
          signal: AbortSignal.timeout(3000)
        });

        const isUnifiedBackendProbe =
          service.endpoint.endsWith('/api/ready') || service.endpoint.endsWith('/api/health');

        if (isUnifiedBackendProbe) {
          const body = (await response
            .clone()
            .json()
            .catch(() => null)) as UnifiedReadinessPayload | null;
          return mapReadinessPayloadToServiceHealth(service, response.status, body);
        }
        
        if (response.ok) {
          // CoCT proxies return HTTP 200 with {error:{code,message}} JSON when EGISViewer
          // is down (499 Token Required / 500 Service not started). Detect body errors
          // so Systems Normal never hides an upstream outage.
          try {
            const clone = response.clone();
            const ctype = response.headers.get('content-type') || '';
            if (ctype.includes('json') || service.id.startsWith('cct-')) {
              const body: any = await clone.json().catch(() => null);
              const errCode = body?.error?.code;
              const errMsg = typeof body?.error === 'string' ? body.error : body?.error?.message;
              if (errCode === 499 || errCode === 500 || (typeof errMsg === 'string' && (errMsg.includes('Token Required') || errMsg.includes('not started')))) {
                return {
                  ...service,
                  status: 'degraded',
                  lastChecked: new Date(),
                  httpCode: response.status,
                  errorMessage: `CoCT EGISViewer ${errCode ?? 'unavailable'}: ${errMsg}`,
                };
              }
            }
          } catch {
            // ignore body probe failures, fall through to operational
          }
          return {
            ...service,
            status: 'operational',
            lastChecked: new Date(),
            httpCode: response.status,
            errorMessage: undefined, // eslint-disable-line custom-rules/no-undefined-firestore-payload
          };
        } else {
          return {
            ...service,
            status: 'offline',
            lastChecked: new Date(),
            httpCode: response.status,
            errorMessage: `HTTP ${response.status}`,
          };
        }
      } catch (e: unknown) {
        return {
          ...service,
          status: 'degraded',
          lastChecked: new Date(),
          errorMessage: resolveProbeErrorMessage(e)
        };
      }
    } catch (error) {
      return {
        ...service,
        status: 'offline',
        lastChecked: new Date(),
        errorMessage: error instanceof Error ? error.message : 'Network Error',
      };
    }
  }, [fetchImpl, firestoreProbe]);

  const checkAllServices = useCallback(async () => {
    if (isCheckingRef.current) return;
    isCheckingRef.current = true;
    try {
      const updatedServices = await Promise.all(initialServices.map(checkService));
      setServices(updatedServices);
    } finally {
      isCheckingRef.current = false;
    }
  }, [checkService, initialServices]);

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
        return (window as any).requestIdleCallback(() => {
          checkAllServices();
        }, { timeout: 8000 });
      } else {
        return setTimeout(checkAllServices, 4000);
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
          (window as any).cancelIdleCallback(timerId); 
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
    return services.find(s => s.id === id)?.status || 'offline';
  }, [services]);

  const value = useMemo(() => ({
    services,
    checkAllServices,
    getServiceStatus,
    registerConsumer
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
