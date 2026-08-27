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
 *   - Checks run on mount and on a 3-minute interval.
 *
 * AI AGENT NOTES:
 *   - Firestore reachability treats permission-denied as operational.
 * ============================================================
 */
import React, { createContext, useContext, useEffect, useState } from 'react';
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
    status: 'checking',
    lastChecked: null,
  },
  {
    id: 'cct-parcels',
    name: 'CCT Cadastral Parcels (Open Data)',
    endpoint: `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}?f=json`,
    status: 'checking',
    lastChecked: null,
  },
  {
    id: 'cct-zoning',
    name: 'CCT Zoning Base (Open Data)',
    endpoint: `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}?f=json`,
    status: 'checking',
    lastChecked: null,
  },
  {
    id: 'ee-api',
    name: 'Google Earth Engine API',
    endpoint: 'https://earthengine.googleapis.com/$discovery/rest?version=v1alpha',
    status: 'checking',
    lastChecked: null,
  }
];

export const ConnectionHealthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [services, setServices] = useState<ServiceHealth[]>(INITIAL_SERVICES);

  const checkService = async (service: ServiceHealth): Promise<ServiceHealth> => {
    try {
      if (service.id === 'firestore') {
         const t0 = performance.now();
         let isOk = false;
         let errMsg = '';
         
         // Retry logic for firestore to handle transient connection issues
         for (let attempt = 1; attempt <= 3; attempt++) {
           try {
              // We use getDocFromServer to bypass local cache and truly test the connection
              await getDocFromServer(doc(db, 'system', 'health_check'));
              isOk = true;
              break;
           } catch (e: any) {
              errMsg = e.message || String(e);
              // If it's just 'not-found' or 'permission-denied', the connection is actually working
              if (['permission-denied', 'not-found', 'unavailable'].includes(e.code)) {
                isOk = true;
                break;
              }
              // Wait before retry
              if (attempt < 3) await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
           }
         }

         const t1 = performance.now();
         if (isOk) {
            return {
              ...service,
              status: (t1 - t0 > 12000) ? 'degraded' : 'operational',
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

      // Use GET as HEAD might be blocked by some ArcGIS servers
      const response = await fetch(service.endpoint, { method: 'GET', cache: 'no-store' });
      
      if (response.ok) {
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
    } catch (error) {
      return {
        ...service,
        status: 'offline',
        lastChecked: new Date(),
        errorMessage: error instanceof Error ? error.message : 'Network Error',
      };
    }
  };

  const checkAllServices = async () => {
    setServices(prev => prev.map(s => ({ ...s, status: 'checking' })));
    const updatedServices = await Promise.all(services.map(checkService));
    setServices(updatedServices);
  };

  useEffect(() => {
    checkAllServices();
    // Re-check every 3 minutes
    const interval = setInterval(checkAllServices, 3 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);

  const getServiceStatus = (id: string) => {
    return services.find(s => s.id === id)?.status || 'offline';
  };

  return (
    <ConnectionHealthContext.Provider value={{ services, checkAllServices, getServiceStatus }}>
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
