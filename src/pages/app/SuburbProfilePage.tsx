/** ============================================================
 * FILE: src/pages/app/SuburbProfilePage.tsx
 * PURPOSE:
 *   Route-level page for /app/suburbs/:slug. Renders a suburb
 *   intelligence profile: GV2025 median valuation (live CoCT
 *   valuation roll via GET /api/suburbs), ward identity and
 *   sub-council (CCT ODP suburb-wards via cctOpenDataClient), and
 *   an intelligence grid for safety, schools, healthcare, taxi
 *   routes and civic responsiveness backed by registered map
 *   layers (suburb_boundaries, crime_heatmap, schools, health_care,
 *   taxi_routes, planning_hotspots).
 *
 * RESPONSIBILITIES:
 *   - Resolve the URL slug to a suburb via GET /api/suburbs search
 *   - Fetch the matching CCT ward/suburb boundary record
 *   - Gate boundary-derived data behind layerDataRights('suburb_boundaries')
 *     (fail-closed: unverified treated as restricted)
 *   - Render intelligence cards with honest per-suburb data
 *     availability — no fabricated scores or counts
 *   - Provide "View on map" actions that open the suburb on /app/map
 *
 * ARCHITECTURE ROLE:
 *   Authenticated route-level page under /app/suburbs/:slug.
 *   Follows existing page patterns (AreaDetailPage, SuburbIndexPage).
 *
 * KEY ELEMENTS:
 *   - SuburbProfilePage component (named export)
 *   - Inline intelligence card config + row renderer
 *
 * DEPENDENCIES:
 *   - react, react-router (useParams, Link, useNavigate)
 *   - @/registry/mapLayerRegistry (getLayer, layerDataRights)
 *   - @/source_connectors/cctOpenDataClient (queryAllCctSuburbWards)
 *   - @/types/suburb (SuburbListItem)
 *   - @/components/ui (Card, Badge, Button, Separator, Skeleton, EmptyState)
 *   - lucide-react (Shield, School, Activity, Bus, MapPin, ChevronRight, Info, Loader2, AlertTriangle)
 *   - @/lib/utils (cn)
 *   - @/hooks/useRouteMeta
 *
 * DATA FLOW:
 *   Input: slug route param; GET /api/suburbs?search=&pageSize=1;
 *     queryAllCctSuburbWards() (CCT ODP ODP_SPLIT_5/layer 6)
 *   Output: Suburb intelligence UI + map navigation actions
 *
 * CHANGE NOTES:
 *   - Initial creation: suburb intelligence profile pages
 *
 * AI AGENT NOTES:
 *   - Authenticated route (guard 'auth'); no surface-950 anywhere
 *   - One accent: primary-500 (#0e98d9); no raw hex
 *   - 44px touch targets (min-h-[44px]) on all buttons
 *   - 4px grid spacing (Tailwind p-, gap-, m- steps)
 *   - Fail-closed layerDataRights: unverified rights → no boundary
 *     export/re-style; viewing on map is allowed
 *   - No fabricated safety/schools/health/taxi counts — honest
 *     "layer available, view on map" states
 * ============================================================ */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, Link, useNavigate } from 'react-router';
import { layerDataRights, getLayer } from '@/registry/mapLayerRegistry';
import { queryAllCctSuburbWards } from '@/source_connectors/cctOpenDataClient';
import type { SuburbListItem } from '@/types/suburb';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Badge,
  Button,
  Separator,
  Skeleton,
  EmptyState,
} from '@/components/ui';
import {
  Shield,
  School,
  Activity,
  Bus,
  MapPin,
  ChevronRight,
  Info,
  AlertTriangle,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';

interface CctWard {
  objectId: number;
  wardName: string | null;
  wardCode: string | null;
  subCouncil: string | null;
}

interface IntelligenceLayer {
  id: string;
  label: string;
  icon: React.ElementType;
  layerId: string;
  category: string;
  source: string;
  detail: string;
}

const INTELLIGENCE_LAYERS: IntelligenceLayer[] = [
  {
    id: 'safety',
    label: 'Safety index',
    icon: Shield,
    layerId: 'crime_heatmap',
    category: 'Risk (raster)',
    source: 'SAPS / CoCT',
    detail: 'Crime risk heatmap — raster risk surface. The source publishes no per-suburb safety score, so no suburb score is shown here. Toggle the heatmap on the map to see relative risk across this suburb.',
  },
  {
    id: 'schools',
    label: 'Schools',
    icon: School,
    layerId: 'schools',
    category: 'Infrastructure (points)',
    source: 'City of Cape Town — ODP Community Services',
    detail: 'School point layer from the CoCT Open Data Portal. No per-suburb enrolment count is published by the source; toggle the layer on the map to see schools in this suburb.',
  },
  {
    id: 'healthcare',
    label: 'Healthcare',
    icon: Activity,
    layerId: 'health_care',
    category: 'Infrastructure (points)',
    source: 'City of Cape Town — ODP',
    detail: 'Clinic / hospital point layer from the CoCT Open Data Portal. No per-suburb facility count is published by the source; toggle the layer on the map to see facilities in this suburb.',
  },
  {
    id: 'taxi',
    label: 'Taxi routes',
    icon: Bus,
    layerId: 'taxi_routes',
    category: 'Transport (lines)',
    source: 'City of Cape Town — ODP',
    detail: 'Minibus-taxi route line layer from the CoCT Open Data Portal. No per-suburb route-km total is published by the source; toggle the layer on the map to see routes crossing this suburb.',
  },
  {
    id: 'civic',
    label: 'Civic responsiveness',
    icon: AlertTriangle,
    layerId: 'planning_hotspots',
    category: 'Infrastructure (points)',
    source: 'City of Cape Town C3 / CapeWise',
    detail: 'Anonymised C3 municipal maintenance complaint clusters. Recurrence hotspots indicate where civic responsiveness is strained; toggle the layer on the map to see clusters in this suburb.',
  },
];

function slugToName(slug: string): string {
  try {
    return decodeURIComponent(slug).replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  } catch {
    return slug.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

function formatZar(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return 'Not available from source';
  return `R ${Math.round(value).toLocaleString('en-ZA')}`;
}

export function SuburbProfilePage(): React.ReactElement {
  const { slug } = useParams();
  const navigate = useNavigate();
  const suburbQuery = slug ? slugToName(slug) : '';

  useRouteMeta({
    title: `${suburbQuery || 'Suburb'} — Suburb Profile — CapeWise GIS`,
  });

  const [suburb, setSuburb] = useState<SuburbListItem | null>(null);
  const [ward, setWard] = useState<CctWard | null>(null);
  const [isLoading, setIsLoading] = useState(Boolean(slug));
  const [error, setError] = useState<string | null>(null);

  const boundaryLayer = useMemo(() => getLayer('suburb_boundaries'), []);
  const boundaryRights = useMemo(
    () => layerDataRights('suburb_boundaries'),
    []
  );

  const fetchSuburb = useCallback(async () => {
    if (!suburbQuery) {
      setSuburb(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ search: suburbQuery, pageSize: '1' });
      const response = await fetch(`/api/suburbs?${params.toString()}`);
      if (!response.ok) throw new Error(`Valuation roll request failed: HTTP ${response.status}`);
      const data = await response.json();
      const rows: SuburbListItem[] = Array.isArray(data?.suburbs) ? data.suburbs : [];
      const exact = rows.find((r) => r.suburb.toLowerCase() === suburbQuery.toLowerCase());
      setSuburb(exact ?? rows[0] ?? null);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load suburb valuation data');
      setSuburb(null);
    } finally {
      setIsLoading(false);
    }
  }, [suburbQuery]);

  const fetchWard = useCallback(async () => {
    if (!suburbQuery) {
      setWard(null);
      return;
    }
    try {
      const wards = await queryAllCctSuburbWards();
      const normalized = suburbQuery.toLowerCase();
      const match =
        wards.find((w) => w.wardName?.toLowerCase() === normalized) ??
        wards.find((w) => w.wardName?.toLowerCase().includes(normalized)) ??
        null;
      setWard(match ?? null);
    } catch {
      // CCT ODP unavailable — ward identity is supplementary; degrade gracefully.
      setWard(null);
    }
  }, [suburbQuery]);

  useEffect(() => {
    void fetchSuburb();
    void fetchWard();
  }, [fetchSuburb, fetchWard]);

  const handleViewOnMap = (suburbName: string) => {
    void navigate(`/app/map?search=${encodeURIComponent(suburbName)}`);
  };

  const rightsLabel = (() => {
    switch (boundaryRights) {
      case 'approved':
        return 'Approved for use';
      case 'restricted':
        return 'Restricted — publisher permission required';
      default:
        return 'Unverified — treated as restricted';
    }
  })();

  const notFound = isLoading === false && !error && !suburb && suburbQuery;

  if (isLoading && !suburb) {
    return (
      <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50">
        <header className="bg-surface-50 border-b border-surface-200 shrink-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center text-sm text-surface-500 mb-1">
                  <Link to="/app/suburbs" className="hover:text-surface-900 transition-colors">
                    Suburbs
                  </Link>
                  <ChevronRight className="w-4 h-4 mx-1 text-surface-400" />
                  <span>Suburb Profile</span>
                </div>
                <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Loading suburb profile…</h1>
              </div>
            </div>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            <Skeleton className="h-24 w-full rounded-xl bg-surface-200 dark:bg-surface-700" />
          </div>
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50">
        <header className="bg-surface-50 border-b border-surface-200 shrink-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center text-sm text-surface-500 mb-1">
                  <Link to="/app/suburbs" className="hover:text-surface-900 transition-colors">
                    Suburbs
                  </Link>
                  <ChevronRight className="w-4 h-4 mx-1 text-surface-400" />
                  <span>Suburb Profile</span>
                </div>
                <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Suburb not found</h1>
              </div>
            </div>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <EmptyState
            title="Suburb not found"
            description={`No valuation-roll record matches “${suburbQuery}”. Check the spelling or browse the full suburb list.`}
            action={{
              label: 'Browse suburbs',
              onClick: () => navigate('/app/suburbs'),
            }}
          />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50">
        <header className="bg-surface-50 border-b border-surface-200 shrink-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center text-sm text-surface-500 mb-1">
                  <Link to="/app/suburbs" className="hover:text-surface-900 transition-colors">
                    Suburbs
                  </Link>
                  <ChevronRight className="w-4 h-4 mx-1 text-surface-400" />
                  <span>Suburb Profile</span>
                </div>
                <h1 className="text-2xl font-bold text-surface-900 tracking-tight">Suburb Profile</h1>
              </div>
            </div>
          </div>
        </header>
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          <div className="max-w-7xl mx-auto">
            <div className="bg-state-error/10 border border-state-error/30 rounded-xl p-6 text-center">
              <AlertTriangle className="mx-auto h-6 w-6 text-state-error mb-2" aria-hidden="true" />
              <p className="text-state-error font-medium">Failed to load suburb data</p>
              <p className="text-sm text-surface-500 mt-1">{error}</p>
              <Button variant="outline" className="mt-4 min-h-[44px]" onClick={() => void fetchSuburb()}>
                Retry
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const displayName = suburb?.suburb ?? suburbQuery;
  const wardName = ward?.wardName ?? null;
  const wardCode = ward?.wardCode ?? null;
  const subCouncil = ward?.subCouncil ?? null;

  return (
    <div className="flex flex-col h-full w-full max-w-full overflow-x-hidden bg-surface-50">
      <header className="bg-surface-50 border-b border-surface-200 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center text-sm text-surface-500 mb-1">
                <Link to="/app/suburbs" className="hover:text-surface-900 transition-colors">
                  Suburbs
                </Link>
                <ChevronRight className="w-4 h-4 mx-1 text-surface-400" />
                <span>Suburb Profile</span>
              </div>
              <h1 className="text-2xl font-bold text-surface-900 tracking-tight flex items-center gap-2">
                <MapPin className="w-6 h-6 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                {displayName}
              </h1>
              {wardName || subCouncil ? (
                <p className="text-small text-surface-500 dark:text-surface-400 mt-1 flex items-center gap-2">
                  {wardName ? <span>{wardName}</span> : null}
                  {wardCode ? <span className="w-px h-3 bg-surface-300 dark:bg-surface-600 mx-2" aria-hidden="true" /> : null}
                  {wardCode ? <span>Ward {wardCode}</span> : null}
                  {subCouncil ? (
                    <>
                      <span className="w-px h-3 bg-surface-300 dark:bg-surface-600 mx-2" aria-hidden="true" />
                      <span>Sub-council {subCouncil}</span>
                    </>
                  ) : null}
                </p>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => handleViewOnMap(displayName)}
                className="min-h-[44px]"
              >
                <MapPin className="w-4 h-4 mr-1.5" aria-hidden="true" />
                View on map
              </Button>
            </div>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="max-w-7xl mx-auto space-y-6">

          {/* Ward + boundary rights strip */}
          <Card className="border border-surface-200 dark:border-surface-800">
            <CardHeader className="flex flex-row items-center justify-between gap-2 p-4">
              <div className="flex items-center gap-3">
                <MapPin className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
                <div>
                  <CardTitle className="text-sm font-medium text-surface-900 dark:text-surface-100 leading-none">
                    Municipal ward &amp; boundary data
                  </CardTitle>
                  <CardDescription className="text-xs text-surface-500 dark:text-surface-400 leading-none">
                    {wardName
                      ? `CCT ward ${wardCode ?? ''} — ${wardName}`
                      : 'Ward record not matched in CCT ODP suburb-wards layer'}
                  </CardDescription>
                </div>
              </div>
              <Badge
                variant={boundaryRights === 'approved' ? 'default' : 'secondary'}
                className="text-[10px] uppercase tracking-tighter min-h-[44px] px-3"
              >
                Boundary rights: {rightsLabel}
              </Badge>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              {boundaryRights !== 'approved' ? (
                <div className="flex items-start gap-3 text-sm text-surface-500 dark:text-surface-400">
                  <Info className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">
                    Suburb boundary geometry is drawn by the dedicated{' '}
                    <code className="font-mono text-surface-400">suburb_boundaries</code>{' '}
                    layer (mapLayerRegistry, ODP_SPLIT_5/layer 6). Boundary rights are{' '}
                    <strong>{boundaryRights}</strong>, so boundary data is treated as
                    fail-closed restricted: viewing on the map is permitted, but
                    re-styling, re-classifying or exporting boundary geometry is
                    not authorised until rights are upgraded to approved.
                  </p>
                </div>
              ) : (
                <div className="flex items-start gap-3 text-sm text-state-success dark:text-state-success/90">
                  <Shield className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="leading-relaxed">
                    Suburb boundary geometry is approved for rendering. Boundary
                    data is sourced from the City of Cape Town ODP suburb-wards
                    layer (ODP_SPLIT_5/layer 6).
                  </p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* GV2025 valuation card */}
          <Card className="border border-surface-200 dark:border-surface-800">
            <CardHeader className="p-4">
              <CardTitle className="text-sm font-medium text-surface-900 dark:text-surface-100">
                GV2025 median valuation
              </CardTitle>
              <CardDescription className="text-xs text-surface-500 dark:text-surface-400">
                Municipal valuation roll, General Valuation 2025, City of Cape
                Town Open Data Portal.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-surface-100 dark:bg-surface-800/50 rounded-lg p-3">
                  <div className="text-xs text-surface-500 dark:text-surface-400 uppercase tracking-wider">Median value</div>
                  <div className="mt-1 text-xl font-mono font-bold text-surface-900 dark:text-surface-100 tabular-nums">
                    {formatZar(suburb?.medianValueZar ?? null)}
                  </div>
                </div>
                <div className="bg-surface-100 dark:bg-surface-800/50 rounded-lg p-3">
                  <div className="text-xs text-surface-500 dark:text-surface-400 uppercase tracking-wider">Value per m²</div>
                  <div className="mt-1 text-xl font-mono font-bold text-surface-900 dark:text-surface-100 tabular-nums">
                    {formatZar(suburb?.zarPerSqm ?? null)}
                  </div>
                </div>
                <div className="bg-surface-100 dark:bg-surface-800/50 rounded-lg p-3">
                  <div className="text-xs text-surface-500 dark:text-surface-400 uppercase tracking-wider">Properties on record</div>
                  <div className="mt-1 text-xl font-mono font-bold text-surface-900 dark:text-surface-100 tabular-nums">
                    {suburb?.propertyCount != null ? suburb.propertyCount.toLocaleString('en-ZA') : '—'}
                  </div>
                </div>
                <div className="bg-surface-100 dark:bg-surface-800/50 rounded-lg p-3">
                  <div className="text-xs text-surface-500 dark:text-surface-400 uppercase tracking-wider">Value change</div>
                  <div className="mt-1 text-xl font-mono font-bold text-surface-900 dark:text-surface-100 tabular-nums">
                    {suburb?.valueChangePct != null ? `${suburb.valueChangePct > 0 ? '+' : ''}${suburb.valueChangePct.toFixed(1)}%` : '—'}
                  </div>
                </div>
              </div>
              {suburb?.provenanceBadge && (
                <div className="mt-3 flex items-center gap-2">
                  <Info className="h-3.5 w-3.5 text-surface-400 shrink-0" aria-hidden="true" />
                  <span className="text-xs text-surface-500 dark:text-surface-400">{suburb.provenanceBadge}</span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Intelligence grid */}
          <section aria-label="Suburb intelligence">
            <div className="flex items-center justify-between gap-3 mb-3">
              <h2 className="text-sm font-semibold text-surface-900 dark:text-surface-100">
                Suburb intelligence
              </h2>
              <p className="text-xs text-surface-500 dark:text-surface-400">
                Map layers available for {displayName}
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {INTELLIGENCE_LAYERS.map((layer) => {
                const LayerIcon = layer.icon;
                return (
                  <Card
                    key={layer.id}
                    className="border border-surface-200 dark:border-surface-800 flex flex-col h-full"
                  >
                    <CardContent className="p-4 flex-1 flex flex-col">
                      <div className="flex items-center gap-3">
                        <div className="p-2 rounded-lg bg-surface-100 dark:bg-surface-800/50">
                          <LayerIcon className="w-5 h-5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                        </div>
                        <Badge variant="outline" className="text-[10px] uppercase tracking-tighter ml-auto min-h-[44px] px-2">
                          {layer.category}
                        </Badge>
                      </div>
                      <CardTitle className="text-sm font-medium text-surface-900 dark:text-surface-100 mt-2">
                        {layer.label}
                      </CardTitle>
                      <CardDescription className="text-xs text-surface-500 dark:text-surface-400 mt-1 leading-relaxed">
                        {layer.detail}
                      </CardDescription>
                    </CardContent>
                    <CardFooter className="p-3 border-t border-surface-200 dark:border-surface-800">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleViewOnMap(displayName)}
                        className="w-full min-h-[44px] text-xs font-medium"
                      >
                        View on map <ChevronRight className="w-3 h-3 ml-1.5" aria-hidden="true" />
                      </Button>
                    </CardFooter>
                  </Card>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-surface-400 dark:text-surface-500">
              Values marked “—” mean the source publishes no per-suburb aggregate
              for this layer. No scores or counts are fabricated — toggle the
              corresponding map layer from /app/map to inspect features inside
              {displayName}.
            </p>
          </section>

          <Separator className="my-6" />

          {/* Data source + provenance */}
          <Card className="border border-surface-200 dark:border-surface-800">
            <CardHeader className="p-4">
              <CardTitle className="text-sm font-medium text-surface-900 dark:text-surface-100">
                Data sources &amp; provenance
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-2">
              <div className="space-y-3">
                <div className="flex items-start gap-3 text-sm text-surface-700 dark:text-surface-300">
                  <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  <div>
                    <p className="font-medium text-surface-900 dark:text-surface-100">Suburb boundary &amp; wards</p>
                    <p className="text-xs text-surface-500 dark:text-surface-400">
                      City of Cape Town Open Data Portal — suburb/ward boundaries
                      (ODP_SPLIT_5/layer 6), EPSG:4326 [longitude, latitude].
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 text-sm text-surface-700 dark:text-surface-300">
                  <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  <div>
                    <p className="font-medium text-surface-900 dark:text-surface-100">GV2025 valuation</p>
                    <p className="text-xs text-surface-500 dark:text-surface-400">
                      City of Cape Town Open Data Portal —{' '}
                      <span className="font-mono">Valuations_Suburbs_for_2022_and_2025</span>{' '}
                      FeatureServer, served via GET /api/suburbs. General Valuation
                      2025 roll.
                    </p>
                  </div>
                </div>
                <div className="flex items-start gap-3 text-sm text-surface-700 dark:text-surface-300">
                  <MapPin className="w-4 h-4 shrink-0 mt-0.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  <div>
                    <p className="font-medium text-surface-900 dark:text-surface-100">Intelligence layers</p>
                    <p className="text-xs text-surface-500 dark:text-surface-400">
                      Schools, health care and taxi routes from CoCT ODP
                      FeatureServers; crime risk heatmap (SAPS / CoCT); C3 civic
                      hotspots (CoCT C3 / CapeWise). Layer rights and metadata in
                      the map layer registry.
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

        </div>
      </div>
    </div>
  );
}

export default SuburbProfilePage;
