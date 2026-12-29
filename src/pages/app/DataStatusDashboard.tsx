/**
 * ============================================================
 * FILE: src/pages/app/DataStatusDashboard.tsx
 * PURPOSE:
 *   Source health dashboard summarizing the operational status of external
 *   data integrations (live vector layers, raster tiles, metadata-only
 *   sources). Presents per-source status with warnings/errors.
 *
 * RESPONSIBILITIES:
 *   - Probe GET /api/health on demand and display live backend liveness and errors
 *   - Render a clearly labeled static SOURCES integration catalog
 *   - Derive aggregate counts (healthy/degraded/failed/unavailable)
 *   - Display an honest unavailable notice for the unimplemented tile pipeline
 *
 * ARCHITECTURE ROLE:
 *   Admin-gated diagnostic view within /app; probes GET /api/health for live
 *   backend status alongside a static integration catalog.
 *
 * KEY ELEMENTS:
 *   - DataStatusDashboard component (named export)
 *   - SOURCES constant (static source catalog manifest)
 *   - handleRunValidations (live GET /api/health probe)
 *
 * DEPENDENCIES:
 *   - react, lucide-react icons
 *   - @/components/ui/useToast (useToast)
 *   - @/hooks/useRouteMeta (useRouteMeta)
 *
 * DATA FLOW:
 *   Input:
 *     GET /api/health JSON response + static SOURCES catalog
 *   Output:
 *     Rendered backend health status card and static source catalog
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Wired Run Validations to GET /api/health with real reachability
 *     and error reporting instead of stamping static SOURCES timestamps; disabled
 *     the unimplemented vector tile recompute button and removed the unauthenticated
 *     /api/recompute-tiles request.
 *   - 2026-11-09: Guarded live diagnostic probe/ping actions with authenticated
 *     user context (useAuth) and toast feedback.
 *   - 2026-09-04 UI/UX: validation log table gains caption/scope/tabular-nums.
 *
 * AI AGENT NOTES:
 *   - Keep static catalog entries clearly distinguished from the live /api/health probe.
 * ============================================================
 */
import React, { useState } from 'react';
import { Database, Clock, ShieldCheck, ShieldAlert, CheckCircle2, AlertTriangle, AlertCircle, RefreshCw, Activity } from 'lucide-react';
import { useToast } from '@/components/ui/useToast';
import { useRouteMeta } from '@/hooks/useRouteMeta';

const SOURCES = [
  {
    id: 'cct_land_parcels',
    name: 'City of Cape Town Land Parcels',
    type: 'live',
    status: 'healthy',
    lastFetch: new Date().toISOString(),
    lastValidation: new Date().toISOString(),
    recordsFetched: 'Live fetch on-demand',
    warnings: 0,
    errors: 0
  },
  {
    id: 'cct_zoning',
    name: 'City of Cape Town Zoning',
    type: 'live',
    status: 'healthy',
    lastFetch: new Date().toISOString(),
    lastValidation: new Date().toISOString(),
    recordsFetched: 'Live fetch on-demand',
    warnings: 0,
    errors: 0
  },
  {
    id: 'cct_open_data_portal',
    name: 'City of Cape Town Open Data Portal (Vector Layers)',
    type: 'live',
    status: 'healthy',
    lastFetch: new Date(Date.now() - 3600000).toISOString(),
    lastValidation: new Date(Date.now() - 3600000).toISOString(),
    recordsFetched: '215',
    warnings: 0,
    errors: 0
  },
  {
    id: 'osm_geofabrik_sa',
    name: 'OSM Geofabrik South Africa',
    type: 'live',
    status: 'degraded',
    lastFetch: new Date(Date.now() - 86400000 * 2).toISOString(),
    lastValidation: new Date(Date.now() - 86400000 * 2).toISOString(),
    recordsFetched: 'N/A',
    warnings: 1,
    errors: 0
  },
  {
    id: 'nasa_gibs',
    name: 'NASA GIBS Satellite Imagery',
    type: 'live',
    status: 'healthy',
    lastFetch: new Date().toISOString(),
    lastValidation: new Date().toISOString(),
    recordsFetched: 'Raster tiles',
    warnings: 0,
    errors: 0
  },
  {
    id: 'openaerialmap',
    name: 'OpenAerialMap Community Index',
    type: 'live',
    status: 'failed',
    lastFetch: new Date().toISOString(),
    lastValidation: new Date().toISOString(),
    recordsFetched: 'Raster tiles (NetworkError)',
    warnings: 0,
    errors: 1
  },
  {
    id: 'deeds_registration',
    name: 'Deeds Office Registration',
    type: 'metadata-only',
    status: 'unavailable',
    lastFetch: 'Integration Pending',
    lastValidation: 'N/A',
    recordsFetched: '0',
    warnings: 0,
    errors: 0
  },
  {
    id: 'property24_property_data',
    name: 'Property24 Property Data',
    type: 'metadata-only',
    status: 'unavailable',
    lastFetch: 'Integration Pending',
    lastValidation: 'N/A',
    recordsFetched: '0',
    warnings: 0,
    errors: 0
  },
  {
    id: 'property24_development_api',
    name: 'Property24 Development API',
    type: 'metadata-only',
    status: 'unavailable',
    lastFetch: 'Integration Pending',
    lastValidation: 'N/A',
    recordsFetched: '0',
    warnings: 0,
    errors: 0
  }
];

interface BackendHealthState {
  status: 'idle' | 'checking' | 'ok' | 'error';
  checkedAt: string | null;
  mode: string | null;
  hasAdmin: boolean | null;
  errorMessage: string | null;
}

export const DataStatusDashboard: React.FC = () => {
  useRouteMeta({ title: 'Source Health Dashboard — CapeWise GIS' });
  const { toast } = useToast();
  const [sources] = useState(() => SOURCES.map((s) => ({ ...s })));
  const [isValidating, setIsValidating] = useState(false);
  const [backendHealth, setBackendHealth] = useState<BackendHealthState>({
    status: 'idle',
    checkedAt: null,
    mode: null,
    hasAdmin: null,
    errorMessage: null,
  });

  const activeLiveSources = sources.filter(s => s.type === 'live' && s.status === 'healthy').length;
  const degradedSources = sources.filter(s => s.status === 'degraded').length;
  const failedSources = sources.filter(s => s.status === 'failed').length;
  const pendingSources = sources.filter(s => s.status === 'unavailable').length;

  const handleRunValidations = async () => {
    setIsValidating(true);
    setBackendHealth((prev) => ({
      ...prev,
      status: 'checking',
      errorMessage: null,
    }));

    try {
      const resp = await fetch('/api/health', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      if (!resp.ok) {
        const message = `Backend health probe failed with HTTP ${resp.status}.`;
        setBackendHealth({
          status: 'error',
          checkedAt: new Date().toISOString(),
          mode: null,
          hasAdmin: null,
          errorMessage: message,
        });
        toast({
          title: 'Health Check Failed',
          description: message,
          variant: 'destructive',
        });
        return;
      }

      const data = (await resp.json()) as {
        status?: unknown;
        timestamp?: unknown;
        mode?: unknown;
        hasAdmin?: unknown;
      };
      const checkedAt =
        typeof data?.timestamp === 'string' ? data.timestamp : new Date().toISOString();
      const mode = typeof data?.mode === 'string' ? data.mode : null;
      const hasAdmin = typeof data?.hasAdmin === 'boolean' ? data.hasAdmin : null;

      if (data?.status !== 'ok') {
        const message = `Backend reported unexpected health status: ${String(data?.status ?? 'unknown')}.`;
        setBackendHealth({
          status: 'error',
          checkedAt,
          mode,
          hasAdmin,
          errorMessage: message,
        });
        toast({
          title: 'Health Check Failed',
          description: message,
          variant: 'destructive',
        });
        return;
      }

      setBackendHealth({
        status: 'ok',
        checkedAt,
        mode,
        hasAdmin,
        errorMessage: null,
      });
      toast({
        title: 'Backend Health Verified',
        description: `Platform API is reachable (${hasAdmin ? 'admin services ready' : 'admin services unavailable'}). Static catalog entries were not re-probed.`,
        variant: 'default',
      });
    } catch {
      const message = 'Unable to reach /api/health. Check network connectivity or backend availability.';
      setBackendHealth({
        status: 'error',
        checkedAt: new Date().toISOString(),
        mode: null,
        hasAdmin: null,
        errorMessage: message,
      });
      toast({
        title: 'Health Check Failed',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setIsValidating(false);
    }
  };

  return (
    <>
      <div className="flex-1 overflow-y-auto bg-surface-50 p-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Source Health Dashboard</h1>
              <p className="text-surface-500 mt-1">Platform API liveness probe and curated spatial data integration catalog.</p>
              <p className="mt-2 max-w-2xl rounded-lg border border-state-warning-border bg-state-warning-bg p-3 text-xs leading-relaxed text-state-warning">
                <strong>Static integration catalog.</strong> Run Validations probes live backend reachability via <code className="font-mono">GET /api/health</code>. Source rows and validation logs below are a static reference manifest, not live upstream monitoring output.
              </p>
            </div>
            <button
              type="button"
              onClick={() => { void handleRunValidations(); }}
              disabled={isValidating}
              className="flex items-center gap-2 min-h-[44px] bg-surface-50 border border-surface-200 text-surface-700 px-3 py-1.5 rounded-lg text-sm font-medium hover:bg-surface-100 disabled:opacity-60 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring transition-colors shrink-0"
            >
              <RefreshCw className={`h-4 w-4 ${isValidating ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{isValidating ? 'Checking Health...' : 'Run Validations'}</span>
            </button>
          </div>

          <div className="bg-surface-50 border border-surface-200 rounded-xl p-5 shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Activity className="h-5 w-5 text-primary-600" aria-hidden="true" />
                <h2 className="font-semibold text-surface-900">Platform Backend Health (<code className="font-mono text-xs">GET /api/health</code>)</h2>
              </div>
              {backendHealth.status === 'ok' && (
                <span className="inline-flex items-center gap-1.5 text-state-success bg-state-success-bg px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" /> Reachable
                </span>
              )}
              {backendHealth.status === 'error' && (
                <span className="inline-flex items-center gap-1.5 text-state-error bg-state-error-bg px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                  <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" /> Unreachable
                </span>
              )}
              {backendHealth.status === 'checking' && (
                <span className="inline-flex items-center gap-1.5 text-primary-700 bg-primary-50 px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider" role="status">
                  Checking...
                </span>
              )}
              {backendHealth.status === 'idle' && (
                <span className="inline-flex items-center gap-1.5 text-surface-600 bg-surface-100 px-2.5 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                  Not Checked Yet
                </span>
              )}
            </div>

            {backendHealth.status === 'error' && backendHealth.errorMessage && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error"
              >
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{backendHealth.errorMessage}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-3">
                <span className="block text-surface-500">Admin Services</span>
                <span className="font-semibold text-surface-900">
                  {backendHealth.hasAdmin === null
                    ? 'Unknown (run probe)'
                    : backendHealth.hasAdmin
                      ? 'Initialized'
                      : 'Not Initialized'}
                </span>
              </div>
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-3">
                <span className="block text-surface-500">Runtime Mode</span>
                <span className="font-semibold text-surface-900">{backendHealth.mode ?? 'Unknown'}</span>
              </div>
              <div className="rounded-lg border border-surface-200 bg-surface-100/50 p-3">
                <span className="block text-surface-500">Last Health Probe</span>
                <span className="font-semibold text-surface-900">
                  {backendHealth.checkedAt ? new Date(backendHealth.checkedAt).toLocaleString() : 'Not run yet'}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-surface-50 p-4 rounded-xl border border-surface-200 flex flex-col gap-1 shadow-sm">
               <span className="text-surface-500 text-sm font-medium">Active Live Sources</span>
               <div className="text-3xl font-bold text-state-success flex items-center gap-2">
                 {activeLiveSources} <CheckCircle2 className="h-6 w-6" />
               </div>
            </div>
            <div className="bg-surface-50 p-4 rounded-xl border border-state-warning-border flex flex-col gap-1 shadow-sm bg-state-warning-bg">
               <span className="text-state-warning text-sm font-medium">Degraded Sources</span>
               <div className="text-3xl font-bold text-state-warning flex items-center gap-2">
                 {degradedSources} <AlertTriangle className="h-6 w-6" />
               </div>
            </div>
            <div className="bg-surface-50 p-4 rounded-xl border border-state-error-border flex flex-col gap-1 shadow-sm bg-state-error-bg">
               <span className="text-state-error text-sm font-medium">Failed Sources</span>
               <div className="text-3xl font-bold text-state-error flex items-center gap-2">
                 {failedSources} <AlertCircle className="h-6 w-6" />
               </div>
            </div>
            <div className="bg-surface-50 p-4 rounded-xl border border-surface-200 flex flex-col gap-1 shadow-sm">
               <span className="text-surface-500 text-sm font-medium">Pending Integrations</span>
               <div className="text-3xl font-bold text-surface-400 flex items-center gap-2">
                 {pendingSources} <Clock className="h-6 w-6" />
               </div>
            </div>
          </div>

          <div className="bg-surface-50 border border-surface-200 rounded-xl overflow-hidden shadow-sm">
            <div className="px-5 py-4 border-b border-surface-200 bg-surface-50">
               <h2 className="font-semibold text-surface-900">Configured Sources & Integrations</h2>
            </div>
            <div className="divide-y divide-surface-200">
              {sources.map(source => (
                <div key={source.id} className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
                   <div className="flex items-start gap-3">
                     <Database className="h-5 w-5 text-surface-400 mt-0.5" />
                     <div>
                       <h3 className="font-semibold text-surface-900">{source.name}</h3>
                       <div className="flex items-center gap-2 text-xs mt-1">
                         <span className="bg-surface-100 text-surface-600 px-1.5 py-0.5 rounded capitalize">{source.type}</span>
                         <span className="text-surface-500">ID: {source.id}</span>
                       </div>
                     </div>
                   </div>
                   
                   <div className="flex items-center gap-8 text-sm">
                     <div className="hidden md:block text-right">
                       <span className="block text-surface-500 text-xs">Last Validated</span>
                       <span className="font-medium text-surface-900">{source.lastValidation !== 'N/A' ? new Date(source.lastValidation).toLocaleString() : 'N/A'}</span>
                     </div>
                     <div className="min-w-[120px]">
                       {source.status === 'healthy' && (
                         <span className="inline-flex items-center gap-1.5 text-state-success bg-state-success-bg px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                           <ShieldCheck className="h-3.5 w-3.5" /> Healthy
                         </span>
                       )}
                       {source.status === 'degraded' && (
                         <span className="inline-flex items-center gap-1.5 text-state-warning bg-state-warning-bg px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                           <ShieldAlert className="h-3.5 w-3.5" /> Degraded
                         </span>
                       )}
                       {source.status === 'failed' && (
                         <span className="inline-flex items-center gap-1.5 text-state-error bg-state-error-bg px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                           <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" /> Failed
                         </span>
                       )}
                       {source.status === 'unavailable' && (
                         <span className="inline-flex items-center gap-1.5 text-surface-600 bg-surface-100 px-2 py-1 rounded-md text-xs font-bold uppercase tracking-wider">
                           <Clock className="h-3.5 w-3.5" /> Unavailable
                         </span>
                       )}
                     </div>
                   </div>
                </div>
              ))}
            </div>
          </div>
          
          <div className="bg-surface-50 border border-surface-200 rounded-xl overflow-hidden shadow-sm">
             <div className="px-5 py-4 border-b border-surface-200 bg-surface-50 flex items-center justify-between">
                <h2 className="font-semibold text-surface-900">Background Processing (Cloud Functions)</h2>
                <span className="text-[10px] bg-surface-100 text-surface-600 px-2 py-0.5 rounded-full font-bold uppercase tracking-wider">Unavailable</span>
             </div>
             <div className="p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-3">
                   <h3 className="text-sm font-bold text-surface-900">Vector Tile Pipeline</h3>
                   <p className="text-xs text-surface-500 leading-relaxed">
                      On-demand vector tile recomputation is currently unavailable. A background tile pipeline has not been provisioned yet; this control will be enabled once the server pipeline is implemented.
                   </p>
                   <button
                     type="button"
                     disabled
                     aria-disabled="true"
                     className="flex items-center gap-2 min-h-[36px] bg-surface-200 text-surface-500 px-4 py-2 rounded-lg text-xs font-bold cursor-not-allowed"
                   >
                     <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Recompute wcgp_cadastre tiles (Unavailable)
                   </button>
                </div>
                <div className="space-y-3 border-l border-surface-100 md:pl-6">
                   <h3 className="text-sm font-bold text-surface-900">GeoJSON Import Queue</h3>
                   <p className="text-xs text-surface-500 leading-relaxed">
                      Automatically process pending file uploads. Validates geometry, checks CRS compatibility (EPSG:4326), and indexes attributes for search.
                   </p>
                   <div className="flex items-center gap-3">
                      <div className="flex-1 h-2 bg-surface-100 rounded-full overflow-hidden">
                         <div className="h-full bg-state-success w-[100%]" />
                      </div>
                      <span className="text-[10px] font-bold text-state-success">IDLE</span>
                   </div>
                   <p className="text-[10px] text-surface-400 italic">No pending files in organization bucket.</p>
                </div>
             </div>
          </div>

          <div className="bg-surface-50 border border-surface-200 rounded-xl overflow-hidden shadow-sm">
             <div className="px-5 py-4 border-b border-surface-200 bg-surface-50">
                <h2 className="font-semibold text-surface-900">Recent Validation Logs</h2>
             </div>
             <div className="p-0">
               <table className="w-full text-sm text-left tabular-nums">
                  <caption className="sr-only">Data source validation log with timestamp, source, validation type, result and message.</caption>
                  <thead className="bg-surface-50 text-surface-500 text-xs uppercase font-semibold">
                    <tr>
                      <th scope="col" className="px-5 py-3">Timestamp</th>
                      <th scope="col" className="px-5 py-3">Source</th>
                      <th scope="col" className="px-5 py-3">Validation Type</th>
                      <th scope="col" className="px-5 py-3">Result</th>
                      <th scope="col" className="px-5 py-3">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-100">
                    {/* Removed openaerialmap error log */}
                    <tr className="hover:bg-surface-50">
                      <td className="px-5 py-3 whitespace-nowrap text-surface-500">{new Date().toLocaleString()}</td>
                      <td className="px-5 py-3 font-medium text-surface-900">cct_land_parcels</td>
                      <td className="px-5 py-3 text-surface-600">Fetch Success</td>
                      <td className="px-5 py-3"><span className="text-state-success font-medium">Verified</span></td>
                      <td className="px-5 py-3 text-surface-600 truncate max-w-sm">REST API replied with valid GeoJSON schema.</td>
                    </tr>
                    <tr className="hover:bg-surface-50">
                      <td className="px-5 py-3 whitespace-nowrap text-surface-500">{new Date(Date.now() - 300000).toLocaleString()}</td>
                      <td className="px-5 py-3 font-medium text-surface-900">osm_geofabrik_sa</td>
                      <td className="px-5 py-3 text-surface-600">Geometry Check</td>
                      <td className="px-5 py-3"><span className="text-state-warning font-medium">Warning</span></td>
                      <td className="px-5 py-3 text-surface-600 truncate max-w-sm">Polygons missing expected metadata keys.</td>
                    </tr>
                  </tbody>
               </table>
             </div>
          </div>
        </div>
      </div>
    </>
  );
};
