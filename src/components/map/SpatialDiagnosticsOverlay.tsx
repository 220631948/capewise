/**
 * ============================================================
 * FILE: src/components/map/SpatialDiagnosticsOverlay.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/map/SpatialDiagnosticsOverlay.tsx
 * PURPOSE:
 *   Developer / GIS telemetry HUD for the map. A bottom-left floating
 *   button expands into a three-tab panel (Performance, Identity & DB,
 *   Services) showing live FPS, average network latency, filtered HTTP
 *   logs, diagnostic events, the current user's auth claims, the last
 *   Firestore safe-write trace, and real-time health checks for the
 *   Firebase, Google Maps and Algolia backends.
 *
 * RESPONSIBILITIES:
 *   - Gate HUD visibility behind SuperAdmin role or dev-mode hotkey (Ctrl+Shift+D)
 *   - Poll mapsDiagnostics HTTP logs every 1s + react to 'maps-diagnostic-update'
 *   - Track FPS via requestAnimationFrame counting
 *   - Run/refresh service health checks every 10s
 *   - Render auth tab from useAuth/useProfile (uid, email, tenantId, role)
 *   - Render last Firestore op trace from window.lastFirestoreOp
 *   - Provide compact FAB summary button (FPS | avg ms | AUTH/ANON)
 *
 * ARCHITECTURE ROLE:
 *   Self-contained dev-facing overlay rendered on the map page. Reads
 *   shared diagnostics state from src/utils/mapsDiagnostics and identity from
 *   AuthContext/useProfile. Gated from standard users per Requirement R4.
 *
 * KEY ELEMENTS:
 *   - SpatialDiagnosticsOverlay (exported component)
 *   - isTelemetryVisible gate (super_admin || devFlag via Ctrl+Shift+D)
 *   - activeTab: 'perf' | 'auth' | 'services'
 *   - checkServicesHealth() - Firestore / Google Maps / Algolia probes
 *
 * DEPENDENCIES:
 *   - @/contexts/useProfile (isSuperAdmin)
 *   - ../../utils/mapsDiagnostics (getHttpLogs, MapsDiagnostics, HttpDiagnosticLog, MapsDiagnosticEvent)
 *   - ../../contexts/AuthContext (useAuth); ../../lib/firebase (db)
 *   - dynamic imports: firebase/firestore, ../../lib/algolia
 *   - lucide-react icons; @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     module-level HTTP log buffer, auth claims, window.lastFirestoreOp,
 *     and live service probes.
 *   Output:
 *     Rendered telemetry for superadmins / dev mode; null for standard users.
 *
 * CHANGE NOTES:
 *   - Gated behind isSuperAdmin and Ctrl+Shift+D shortcut per Requirement R4
 *   - Return null early when !isTelemetryVisible to hide FAB trigger from non-admin users
 *   - Heavy polling and RAF loops remain gated behind isExpanded
 *   - Fixed FPS and latency threshold color coding
 *
 * AI AGENT NOTES:
 *   - Do not put secret checks here; it renders in the client.
 *   - Heavy polling and RAF loops MUST stay gated behind isExpanded.
 * ============================================================
 */
import React, { useState, useEffect } from 'react';
import { 
  Gauge, 
  Wifi, 
  Terminal, 
  AlertTriangle, 
  User, 
  Database, 
  Shield, 
  RefreshCw, 
  Activity,
  X
} from 'lucide-react';
import { getHttpLogs, MapsDiagnostics, HttpDiagnosticLog, MapsDiagnosticEvent } from '../../utils/mapsDiagnostics';
import { useAuth } from '../../contexts/AuthContext';
import { useProfile } from '@/contexts/useProfile';
import { db } from '../../lib/firebase';
import { cn } from '@/lib/utils';

interface SpatialDiagnosticsOverlayProps {
  className?: string;
}

export const SpatialDiagnosticsOverlay: React.FC<SpatialDiagnosticsOverlayProps> = ({ className }) => {
  const { user, claims, role, loading: authLoading } = useAuth();
  const { isSuperAdmin } = useProfile();
  const [devFlag, setDevFlag] = useState(() => Boolean(typeof window !== 'undefined' && (window as any).__capewise_dev_mode));

  // Listen for Ctrl+Shift+D to toggle developer telemetry
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'D' || e.key === 'd')) {
        e.preventDefault();
        setDevFlag(prev => {
          const next = !prev;
          if (typeof window !== 'undefined') {
            (window as any).__capewise_dev_mode = next;
            window.dispatchEvent(new CustomEvent('capewise:dev-mode-change', { detail: { devMode: next } }));
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const isSuperAdminUser = role === 'super_admin' || claims?.role === 'super_admin' || isSuperAdmin;
  const isTelemetryVisible = isSuperAdminUser || devFlag;
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'perf' | 'auth' | 'services'>('perf');
  const [fps, setFps] = useState(60);
  const [logs, setLogs] = useState<HttpDiagnosticLog[]>([]);
  const [events, setEvents] = useState<MapsDiagnosticEvent[]>([]);
  const [averageLatency, setAverageLatency] = useState(0);
  const [lastFsOp, setLastFsOp] = useState<any>(null);

  const [serviceStatus, setServiceStatus] = useState<any>({
    firebase: { status: 'checking', message: 'Initializing...', latency: 0 },
    maps: { status: 'checking', message: 'Detecting...', latency: 0 },
    algolia: { status: 'checking', message: 'Testing indices...', latency: 0 }
  });
  const [isCheckingServices, setIsCheckingServices] = useState(false);

  const checkServicesHealth = async () => {
    setIsCheckingServices(true);
    
    // 1. Check Google Maps API
    let mapsStatus = 'failed';
    let mapsMsg = 'Google Maps script not loaded';
    let mapsLatency = 0;
    
    if (typeof window !== 'undefined') {
      const startMaps = performance.now();
      if ((window as any).google && (window as any).google.maps) {
        if ((window as any).googleMapsAuthFailed) {
          mapsStatus = 'failed';
          mapsMsg = 'API Key authentication failed';
        } else {
          mapsStatus = 'healthy';
          mapsMsg = 'Google Maps JS SDK initialized';
          mapsLatency = Math.round(performance.now() - startMaps);
        }
      } else {
        mapsStatus = 'checking';
        mapsMsg = 'Waiting for maps script to initialize...';
      }
    }

    // 2. Check Firebase / Firestore Connection
    let firebaseStatus: string;
    let firebaseMsg: string;
    let firebaseLatency = 0;
    
    try {
      const startFb = performance.now();
      if (!window.navigator.onLine) {
        firebaseStatus = 'failed';
        firebaseMsg = 'Device offline (No connection)';
      } else {
        // Try a fast, light query or check auth state
        const { getDoc, doc } = await import('firebase/firestore');
        const testRef = doc(db, '_diagnostics_health_check_', 'ping');
        await getDoc(testRef); // This will resolve immediately regardless of existence
        
        firebaseStatus = 'healthy';
        firebaseMsg = user ? `Auth Active (${role || claims?.role || 'user'})` : 'Auth Connected';
        firebaseLatency = Math.round(performance.now() - startFb);
      }
    } catch (e: any) {
      if (e.code === 'permission-denied') {
        firebaseStatus = 'healthy'; // Still connected, rules are active!
        firebaseMsg = 'Connected (Firestore Rules Active)';
      } else {
        firebaseStatus = 'degraded';
        firebaseMsg = e.message || 'Firestore query error';
      }
    }

    // 3. Check Algolia Indices
    let algoliaStatus: string;
    let algoliaMsg: string;
    let algoliaLatency = 0;
    
    const algoliaAppId = import.meta.env.VITE_ALGOLIA_APP_ID || '';
    const algoliaSearchKey = import.meta.env.VITE_ALGOLIA_SEARCH_KEY || '';
    
    if (algoliaAppId && algoliaSearchKey) {
      try {
        const startAlgolia = performance.now();
        const { searchClient } = await import('../../lib/algolia');
        if (searchClient && typeof searchClient.search === 'function' && !searchClient.search.toString().includes('mockClient')) {
          const indexName = 'properties_index';
          const startSearch = performance.now();
          await searchClient.search([{ indexName, query: '', params: { hitsPerPage: 1 } }]);
          algoliaLatency = Math.round(performance.now() - startSearch);
          algoliaStatus = 'healthy';
          algoliaMsg = `Algolia responsive (${indexName})`;
        } else {
          algoliaStatus = 'degraded';
          algoliaMsg = 'Using mock client fallback (Env missing)';
        }
      } catch (e: any) {
        algoliaStatus = 'failed';
        algoliaMsg = e.message || 'Search index request failed';
      }
    } else {
      algoliaStatus = 'degraded';
      algoliaMsg = 'Mock client active (Credentials missing)';
    }

    setServiceStatus({
      firebase: { status: firebaseStatus, message: firebaseMsg, latency: firebaseLatency },
      maps: { status: mapsStatus, message: mapsMsg, latency: mapsLatency },
      algolia: { status: algoliaStatus, message: algoliaMsg, latency: algoliaLatency }
    });
    
    setIsCheckingServices(false);
  };

  // Services health check (initial on mount, interval only when expanded)
  useEffect(() => {
    checkServicesHealth();
    if (!isOpen) return;
    const interval = setInterval(checkServicesHealth, 30000);
    return () => clearInterval(interval);
  }, [user, role, claims, isOpen]);

  // Monitor frame rate only when overlay is expanded
  useEffect(() => {
    if (!isOpen) return;
    let frameCount = 0;
    let lastTime = performance.now();
    let animationId: number;

    const measure = () => {
      frameCount++;
      const now = performance.now();
      if (now >= lastTime + 1000) {
        setFps(Math.round((frameCount * 1000) / (now - lastTime)));
        frameCount = 0;
        lastTime = now;
      }
      animationId = requestAnimationFrame(measure);
    };

    animationId = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(animationId);
  }, [isOpen]);

  // Poll HTTP logs and events only when expanded
  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;

    const updateMetrics = () => {
      if (!isMounted) return;
      // Get all raw logs
      const rawLogs = getHttpLogs();
      
      // Filter logs that look like geospatial database/tile/API requests
      const filtered = rawLogs.filter(log => 
        log.url.includes('google') ||
        log.url.includes('maps') ||
        log.url.includes('tile') ||
        log.url.includes('/api/parcels') ||
        log.url.includes('erf') ||
        log.url.includes('geojson') ||
        log.url.includes('auth')
      );

      if (isMounted) {
        setLogs(filtered.slice(-5).reverse()); // Top 5 newest

        // Calculate rolling mean latency
        if (filtered.length > 0) {
          const sum = filtered.reduce((acc, curr) => acc + curr.latency, 0);
          setAverageLatency(Math.round(sum / filtered.length));
        } else {
          setAverageLatency(0);
        }

        // Fetch diagnostic events
        setEvents(MapsDiagnostics.getEvents().slice(0, 4));

        // Get last Firestore operation from our safe wrapper
        if (typeof window !== 'undefined' && (window as any).lastFirestoreOp) {
          setLastFsOp((window as any).lastFirestoreOp);
        }
      }
    };

    // Initial load deferred to event loop
    const initialTimer = setTimeout(() => {
      if (isMounted) updateMetrics();
    }, 0);

    // Listen to custom updates and poll every 2000msecs
    const handleUpdate = () => {
      if (isMounted) {
        setTimeout(() => {
          if (isMounted) updateMetrics();
        }, 0);
      }
    };

    const handleExclusive = (e: any) => {
      if (e.detail?.source && e.detail.source !== 'diagnostics-overlay') {
        setIsOpen(false);
      }
    };

    window.addEventListener('maps-diagnostic-update', handleUpdate);
    window.addEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    const interval = setInterval(updateMetrics, 2000);

    return () => {
      isMounted = false;
      window.removeEventListener('maps-diagnostic-update', handleUpdate);
      window.removeEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
      clearInterval(interval);
    };
  }, [isOpen]);

  const getFpsColor = (f: number) => {
    if (f >= 50) return 'text-emerald-400';
    if (f >= 30) return 'text-amber-400';
    return 'text-rose-400';
  };

  const getLatencyColor = (ms: number) => {
    if (ms === 0) return 'text-surface-500';
    if (ms < 150) return 'text-emerald-400';
    if (ms < 400) return 'text-amber-400';
    return 'text-rose-400';
  };

  const getStatusBlfColor = () => {
    if (fps < 30) return 'bg-rose-500';
    if (averageLatency > 400) return 'bg-amber-500';
    return 'bg-emerald-500';
  };

  if (!isTelemetryVisible) {
    return null;
  }

  if (!isOpen) {
    return (
      <button
        id="open-spatial-diagnostics-btn"
        onClick={() => {
          setIsOpen(true);
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'diagnostics-overlay' } }));
          }
        }}
        className={cn(
          "w-auto max-w-max flex items-center gap-1.5 px-3 py-1 rounded-lg bg-surface-950/95 border border-surface-800 text-xs font-semibold text-surface-300 hover:text-emerald-400 shadow-lg cursor-pointer transition-all active:scale-95 duration-200 pointer-events-auto",
          className ? className : "absolute bottom-1 left-4 z-30"
        )}
        title="Telemetry & GIS Performance Logs"
      >
        <Gauge className="w-3.5 h-3.5 shrink-0 animate-pulse text-rose-500" />
        <span className="font-mono text-[10px] tracking-wide whitespace-nowrap">
          {fps} FPS | Avg: {averageLatency > 0 ? `${averageLatency}ms` : '0ms'} | {user ? 'AUTH' : 'ANON'}
        </span>
      </button>
    );
  }

  return (
    <div
      id="spatial-diagnostics-hud-panel"
      className="absolute bottom-12 left-4 z-50 w-80 max-h-[480px] flex flex-col rounded-xl bg-surface-950/95 border border-surface-800 shadow-2xl p-4 overflow-hidden text-[11px] font-sans text-surface-300 select-none animate-fade-in pointer-events-auto"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-2 shrink-0 border-b border-surface-900">
        <div className="flex items-center gap-1.5">
          <span className={`w-2 h-2 rounded-full ${getStatusBlfColor()} animate-pulse`} />
          <h4 className="font-bold tracking-tight text-white flex items-center gap-1">
            <Gauge className="w-3.5 h-3.5 text-emerald-400" />
            GIS & Security HUD
          </h4>
        </div>
        <button
          onClick={() => setIsOpen(false)}
          className="text-surface-500 hover:text-white cursor-pointer"
          title="Close telemetry overlay"
          aria-label="Close telemetry overlay"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Tabs */}
      <div className="flex border-b border-surface-900 text-[10px] font-mono tracking-wider shrink-0 bg-surface-900/30">
        <button
          onClick={() => setActiveTab('perf')}
          className={`flex-1 py-1.5 border-b-2 text-center transition-colors font-bold uppercase ${
            activeTab === 'perf' ? 'border-emerald-500 text-emerald-400' : 'border-transparent text-surface-500 hover:text-surface-300'
          }`}
        >
          Performance
        </button>
        <button
          onClick={() => setActiveTab('auth')}
          className={`flex-1 py-1.5 border-b-2 text-center transition-colors font-bold uppercase ${
            activeTab === 'auth' ? 'border-rose-500 text-rose-400' : 'border-transparent text-surface-500 hover:text-surface-300'
          }`}
        >
          Identity & DB
        </button>
        <button
          onClick={() => setActiveTab('services')}
          className={`flex-1 py-1.5 border-b-2 text-center transition-colors font-bold uppercase ${
            activeTab === 'services' ? 'border-cyan-500 text-cyan-400' : 'border-transparent text-surface-500 hover:text-surface-300'
          }`}
        >
          Services
        </button>
      </div>

      {/* Tab Contents */}
      {activeTab === 'perf' && (
        <>
          {/* Main Stats Row */}
          <div className="grid grid-cols-2 gap-2 py-3 shrink-0 border-b border-surface-900">
            <div className="bg-surface-900/40 border border-surface-800/40 rounded-lg p-2.5 space-y-1">
              <span className="text-[9px] uppercase tracking-wider text-surface-500 font-mono block">Render Speed</span>
              <div className="flex items-baseline gap-1">
                <span className={`text-lg font-bold font-mono ${getFpsColor(fps)}`}>{fps}</span>
                <span className="text-[10px] text-surface-500 uppercase font-mono">fps</span>
              </div>
              <span className="text-[9px] text-surface-500 block truncate">Viewport refresh timing</span>
            </div>

            <div className="bg-surface-900/40 border border-surface-800/40 rounded-lg p-2.5 space-y-1">
              <span className="text-[9px] uppercase tracking-wider text-surface-500 font-mono block">Sync Latency</span>
              <div className="flex items-baseline gap-1">
                <span className={`text-lg font-bold font-mono ${getLatencyColor(averageLatency)}`}>
                  {averageLatency > 0 ? `${averageLatency}` : '0'}
                </span>
                <span className="text-[10px] text-surface-500 uppercase font-mono">ms</span>
              </div>
              <span className="text-[9px] text-surface-500 block truncate">Mean spatial asset pull</span>
            </div>
          </div>

          {/* Live Data Latencies & Tiles */}
          <div className="py-2.5 flex-1 overflow-y-auto space-y-2 max-h-36 border-b border-surface-900">
            <div className="flex items-center justify-between">
              <span className="text-[9px] font-mono text-surface-500 uppercase tracking-wider block font-bold">
                Data Load Chronology (CCT GIS)
              </span>
              <Wifi className="w-3 h-3 text-surface-500" />
            </div>
            <div className="space-y-1.5 font-mono text-[9px] text-surface-400">
              {logs.length === 0 ? (
                <div className="text-center py-4 text-surface-500 italic">No network streams captured yet.</div>
              ) : (
                logs.map((log, index) => {
                  const urlParts = log.url.split('?')[0].split('/');
                  const fileRef = urlParts[urlParts.length - 1] || urlParts[urlParts.length - 2] || 'Resource';
                  const isError = log.status === 0 || log.status >= 400;
                  return (
                    <div key={`log-${index}-${log.timestamp}`} className="flex justify-between items-center gap-2 bg-surface-900/20 p-1 rounded-sm border border-surface-900">
                      <span className="text-surface-400 truncate max-w-[170px]" title={log.url}>
                        {log.method} .../{fileRef.substring(0, 24)}
                      </span>
                      <div className="flex items-center gap-1.5 font-mono">
                        <span className={log.latency < 200 ? 'text-emerald-400' : 'text-amber-400'}>
                          {Math.round(log.latency)}ms
                        </span>
                        <span className={`px-1 rounded-xs text-[8px] font-bold ${
                          isError ? 'bg-rose-500/10 text-rose-500 border border-rose-500/20' : 'bg-emerald-500/10 text-emerald-500 border border-emerald-500/20'
                        }`}>
                          {log.status === 0 ? 'FAIL' : log.status}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Diagnostics Events & System Console Warnings */}
          <div className="pt-2.5 space-y-1.5 shrink-0">
            <span className="text-[9px] font-mono text-surface-500 uppercase tracking-wider block font-bold">
              System Verification Event Log
            </span>
            <div className="space-y-1 h-16 overflow-y-auto pr-1">
              {events.length === 0 ? (
                <div className="text-[9px] italic text-surface-600 flex items-center gap-1">
                  <Terminal className="w-3 h-3 shrink-0" />
                  <span>Verifying system protocols green...</span>
                </div>
              ) : (
                events.map((evt, idx) => (
                  <div 
                    key={evt.id || `evt-${idx}-${evt.timestamp || Date.now()}`} 
                    className={`p-1 rounded text-[9px] flex items-start gap-1 font-mono border ${
                      evt.type === 'error' 
                        ? 'bg-rose-950/20 border-rose-900/30 text-rose-400' 
                        : evt.type === 'warning'
                        ? 'bg-amber-950/20 border-amber-900/30 text-amber-400'
                        : 'bg-surface-900/50 border-surface-800 text-surface-400'
                    }`}
                  >
                    {evt.type === 'error' ? (
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-rose-500" />
                    ) : evt.type === 'warning' ? (
                      <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5 text-amber-500" />
                    ) : (
                      <Terminal className="w-3 h-3 shrink-0 mt-0.5 text-surface-500" />
                    )}
                    <div>
                      <span className="font-bold underline uppercase mr-1 text-[8px]">{evt.code}:</span>
                      {evt.message}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {activeTab === 'auth' && (
        /* IDENTITY & FIRESTORE TAB */
        <div className="py-3 flex-1 overflow-y-auto space-y-4 max-h-[400px]">
          {/* User Session Info */}
          <div className="space-y-2">
            <span className="text-[9px] font-mono text-surface-500 uppercase tracking-wider block font-bold">
              User Identity Claims
            </span>
            <div className="bg-surface-900/40 border border-surface-800 rounded-lg p-2.5 space-y-2 text-surface-300">
              <div className="flex items-center gap-2">
                <User className="w-4 h-4 text-emerald-400 shrink-0" />
                <div className="truncate font-mono">
                  <p className="text-[9px] text-surface-500 leading-none">AUTH STATUS</p>
                  <p className="text-[10px] font-semibold text-white leading-normal">
                    {authLoading ? 'Loading auth...' : user ? 'AUTHENTICATED' : 'ANONYMOUS'}
                  </p>
                </div>
              </div>

              {user && (
                <>
                  <div className="border-t border-surface-900 pt-1.5 flex flex-col gap-1.5 text-[10px] font-mono">
                    <div className="flex justify-between">
                      <span className="text-surface-500">UID:</span>
                      <span className="text-surface-300 truncate max-w-[190px]" title={user.uid}>{user.uid}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-surface-500">EMAIL:</span>
                      <span className="text-surface-300 truncate max-w-[190px]" title={user.email || ''}>{user.email || 'N/A'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-surface-500">TENANT CLAIM:</span>
                      <span className="text-white font-bold">{claims?.tenantId || (user as any).tenantId || 'None'}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-surface-500">ROLE:</span>
                      <span className="text-cyan-400 uppercase font-bold">{role || claims?.role || 'viewer'}</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Firestore Safe Trace Section */}
          <div className="space-y-2 border-t border-surface-900 pt-3">
            <span className="text-[9px] font-mono text-surface-500 uppercase tracking-wider block font-bold">
              Firestore Trace Engine
            </span>
            <div className="bg-surface-900/40 border border-surface-800 rounded-lg p-2.5 space-y-2">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-rose-400 shrink-0" />
                <div className="truncate">
                  <p className="text-[9px] text-surface-500 leading-none">LAST SECURE ACCESS</p>
                  <p className="text-[10px] font-semibold text-white leading-normal uppercase">
                    {lastFsOp ? `${lastFsOp.operationType} Operation` : 'No operations trace'}
                  </p>
                </div>
              </div>

              {lastFsOp ? (
                <div className="border-t border-surface-900 pt-2 space-y-1.5 text-[10px] font-mono">
                  <div className="flex justify-between">
                    <span className="text-surface-500">PATH:</span>
                    <span className="text-surface-200 font-bold truncate max-w-[180px]" title={lastFsOp.path}>{lastFsOp.path}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-surface-500">TIME:</span>
                    <span className="text-surface-400">{lastFsOp.timestamp}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-surface-500">RESULT:</span>
                    <span className={`px-1 rounded-sm text-[8px] font-bold ${
                      lastFsOp.status === 'success' 
                        ? 'bg-emerald-950 text-emerald-400 border border-emerald-900/50' 
                        : 'bg-rose-950 text-rose-400 border border-rose-900/50'
                    }`}>
                      {lastFsOp.status === 'success' ? 'ALLOWED' : 'DENIED'}
                    </span>
                  </div>
                  
                  {lastFsOp.status !== 'success' && lastFsOp.error && (
                    <div className="bg-rose-950/20 border border-rose-900/20 p-2 rounded text-[9px] text-rose-400 mt-2 whitespace-pre-wrap font-mono leading-relaxed">
                      <div className="font-bold flex items-center gap-1 mb-1 text-[8px]">
                        <Shield className="w-3 h-3 text-rose-500" /> REASON FOR ACCESS REJECTION:
                      </div>
                      {lastFsOp.error}
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-center py-4 text-surface-600 italic font-mono text-[10px]">
                  Perform a write, drawing, or workspace save to record dynamic authorization logs.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeTab === 'services' && (
        /* CRITICAL SERVICES TAB */
        <div className="py-3 flex-1 overflow-y-auto space-y-4 max-h-[400px]">
          <div className="flex items-center justify-between border-b border-surface-900 pb-2">
            <span className="text-[9px] font-mono text-surface-500 uppercase tracking-wider block font-bold">
              Real-Time Service Diagnostics
            </span>
            <button
              onClick={checkServicesHealth}
              disabled={isCheckingServices}
              className="text-surface-500 hover:text-cyan-400 p-1 rounded transition-all cursor-pointer disabled:opacity-50"
              title="Refresh Services Health"
            >
              <RefreshCw className={`w-3 h-3 ${isCheckingServices ? 'animate-spin text-cyan-400' : ''}`} />
            </button>
          </div>

          <div className="space-y-3">
            {/* 1. Firebase Service */}
            <div className="bg-surface-900/40 border border-surface-800 rounded-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Database className={`w-4 h-4 shrink-0 ${serviceStatus.firebase.status === 'healthy' ? 'text-emerald-400' : serviceStatus.firebase.status === 'degraded' ? 'text-amber-400' : 'text-rose-400'}`} />
                  <div className="font-mono">
                    <p className="text-[10px] font-bold text-white">Firebase Connection</p>
                    <p className="text-[9px] text-surface-400 leading-normal">{serviceStatus.firebase.message}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[9px]">
                  {serviceStatus.firebase.latency > 0 && (
                    <span className="text-surface-500">{serviceStatus.firebase.latency}ms</span>
                  )}
                  <span className={`w-2 h-2 rounded-full ${serviceStatus.firebase.status === 'healthy' ? 'bg-emerald-500' : serviceStatus.firebase.status === 'degraded' ? 'bg-amber-500' : 'bg-rose-500'}`} />
                </div>
              </div>
            </div>

            {/* 2. Google Maps Service */}
            <div className="bg-surface-900/40 border border-surface-800 rounded-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Activity className={`w-4 h-4 shrink-0 ${serviceStatus.maps.status === 'healthy' ? 'text-emerald-400' : serviceStatus.maps.status === 'checking' ? 'text-amber-400 font-bold' : 'text-rose-400'}`} />
                  <div className="font-mono">
                    <p className="text-[10px] font-bold text-white">Google Maps JS API</p>
                    <p className="text-[9px] text-surface-400 leading-normal">{serviceStatus.maps.message}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[9px]">
                  {serviceStatus.maps.latency > 0 && (
                    <span className="text-surface-500">{serviceStatus.maps.latency}ms</span>
                  )}
                  <span className={`w-2 h-2 rounded-full ${serviceStatus.maps.status === 'healthy' ? 'bg-emerald-500' : serviceStatus.maps.status === 'checking' ? 'bg-amber-500 animate-pulse' : 'bg-rose-500'}`} />
                </div>
              </div>
            </div>

            {/* 3. Algolia Search Service */}
            <div className="bg-surface-900/40 border border-surface-800 rounded-lg p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Terminal className={`w-4 h-4 shrink-0 ${serviceStatus.algolia.status === 'healthy' ? 'text-emerald-400' : serviceStatus.algolia.status === 'degraded' ? 'text-amber-400 font-bold' : 'text-rose-400'}`} />
                  <div className="font-mono">
                    <p className="text-[10px] font-bold text-white">Algolia Property Index</p>
                    <p className="text-[9px] text-surface-400 leading-normal">{serviceStatus.algolia.message}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-[9px]">
                  {serviceStatus.algolia.latency > 0 && (
                    <span className="text-surface-500">{serviceStatus.algolia.latency}ms</span>
                  )}
                  <span className={`w-2 h-2 rounded-full ${serviceStatus.algolia.status === 'healthy' ? 'bg-emerald-500' : serviceStatus.algolia.status === 'degraded' ? 'bg-amber-500' : 'bg-rose-500'}`} />
                </div>
              </div>
            </div>
          </div>

          <div className="text-[9px] font-mono text-surface-500 border-t border-surface-900 pt-2 flex items-start gap-1">
            <Shield className="w-3.5 h-3.5 shrink-0 mt-0.5 text-surface-500" />
            <span>
              Real-time telemetry queries check direct API responsiveness and cache sync status. Use these indicators to verify local tenant credentials.
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
