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
 *
 * AI AGENT NOTES:
 *   - Firestore reachability treats permission-denied as operational.
 *   - Keep health check timeouts under 3000ms.
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import { doc, getDocFromServer } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { CCT_OPEN_DATA_CONFIG } from '@/source_connectors/cctOpenDataClient';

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
}

const ConnectionHealthContext = createContext<ConnectionHealthContextType | undefined>(undefined);

const INITIAL_SERVICES: ServiceHealth[] = [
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
  }
];

export const ConnectionHealthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [services, setServices] = useState<ServiceHealth[]>(INITIAL_SERVICES);
  const isCheckingRef = useRef(false);

  const checkService = async (service: ServiceHealth): Promise<ServiceHealth> => {
    try {
      if (service.id === 'firestore') {
         const t0 = performance.now();
          let isOk = false;
          let errMsg = '';
          
          try {
            // Fast check with short timeout
            const timeoutPromise = new Promise((_, reject) => 
              setTimeout(() => reject(new Error('timeout')), 3000)
            );
            await Promise.race([
              getDocFromServer(doc(db, 'system', 'health_check')),
              timeoutPromise
            ]);
            isOk = true;
          } catch (e: any) {
            errMsg = e.message || String(e);
            if (['permission-denied', 'not-found', 'unavailable', 'timeout'].includes(e.code || e.message)) {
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
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      
      try {
        const response = await fetch(service.endpoint, { 
          method: 'GET', 
          cache: 'no-store',
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        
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
      } catch (e: any) {
        clearTimeout(timeoutId);
        return {
          ...service,
          status: 'degraded',
          lastChecked: new Date(),
          errorMessage: e.name === 'AbortError' ? 'Probe timed out' : (e.message || 'Network probe failed')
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
  };

  const checkAllServices = useCallback(async () => {
    if (isCheckingRef.current) return;
    isCheckingRef.current = true;
    try {
      const updatedServices = await Promise.all(INITIAL_SERVICES.map(checkService));
      setServices(updatedServices);
    } finally {
      isCheckingRef.current = false;
    }
  }, []);

  useEffect(() => {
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
  }, [checkAllServices]);

  const getServiceStatus = useCallback((id: string) => {
    return services.find(s => s.id === id)?.status || 'offline';
  }, [services]);

  const value = useMemo(() => ({
    services,
    checkAllServices,
    getServiceStatus
  }), [services, checkAllServices, getServiceStatus]);

  return (
    <ConnectionHealthContext.Provider value={value}>
      {children}
    </ConnectionHealthContext.Provider>
  );
};

export const useConnectionHealth = () => {
  const context = useContext(ConnectionHealthContext);
  if (context === undefined) {
    throw new Error('useConnectionHealth must be used within a ConnectionHealthProvider');
  }
  return context;
};
