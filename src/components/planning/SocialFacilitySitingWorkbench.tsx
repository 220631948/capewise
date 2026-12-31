/**
 * ============================================================
 * FILE: src/components/planning/SocialFacilitySitingWorkbench.tsx
 * PURPOSE:
 *   Lazy-loaded Social Facility Siting studio mounted in PlanningPage
 *   (/app/planning) combining the live Cape Town Underserved-Ward Gap Map
 *   (CoCT health, schools, suburbWards + residential denominators) with
 *   the parcel-level ECD & Primary Clinic compliance evaluator and sealed
 *   dossier export.
 *
 * RESPONSIBILITIES:
 *   - Fetch live underserved-ward gap metrics from GET /api/social-facility/ward-gap
 *   - Render an interactive spatial catchment map (EPSG:4326 plotted bounds)
 *     and accessible ward-gap table showing critical gap, underserved, adequate,
 *     suppressed (n < 5), and quarantined industrial suburb states
 *   - Display explicit unavailable state without fabricated ward counts when
 *     municipal GIS services are unreachable
 *   - Allow selecting an underserved ward and evaluating a candidate parcel in
 *     SocialFacilityWorkbenchTab
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded Studio 13 panel inside src/pages/app/PlanningPage.tsx.
 *
 * KEY ELEMENTS:
 *   - SocialFacilitySitingWorkbench (named React.FC export)
 *   - SocialFacilitySitingWorkbenchProps
 *
 * DEPENDENCIES:
 *   - @/components/property/SocialFacilityWorkbenchTab
 *   - @/services/socialFacilityWardGapService (type-only)
 *   - @/utils/apiConfig (resolveApiUrl)
 *   - lucide-react
 *
 * DATA FLOW:
 *   Input: selectedSuburb, activeParcel, workspaceCenter
 *   Output: Live underserved-ward gap visualization + integrated parcel compliance workbench
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for CapeWise ECD & Primary Clinic Siting Workbench.
 *
 * AI AGENT NOTES:
 *   - Use only design tokens (surface-50..900, primary-*, state-*, focus-ring).
 *   - Never fabricate ward counts or facility metrics when live GIS feeds fail.
 *   - Keep table markup accessible (caption, thead, th scope="col").
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Filter,
  Loader2,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { SocialFacilityWorkbenchTab } from '@/components/property/SocialFacilityWorkbenchTab';
import type {
  SocialFacilityWardGapSnapshot,
  WardGapFocus,
  WardGapRow,
  WardGapTier,
} from '@/services/socialFacilityWardGapService';
import { resolveApiUrl } from '@/utils/apiConfig';

export interface SocialFacilitySitingWorkbenchProps {
  selectedSuburb?: string | null;
  activeParcel?: {
    erfNumber?: string | null;
    zoning?: string | null;
    areaSqm?: number | null;
    suburb?: string | null;
    coordinates?: [number, number] | null;
  } | null;
  workspaceCenter?: [number, number] | null;
}

function getGapTierStyle(tier: WardGapTier): { badgeClass: string; label: string } {
  switch (tier) {
    case 'CRITICAL_GAP':
      return {
        badgeClass: 'bg-state-error-bg text-state-error border border-state-error-border',
        label: 'Critical Gap',
      };
    case 'UNDERSERVED':
      return {
        badgeClass: 'bg-state-warning-bg text-state-warning border border-state-warning-border',
        label: 'Underserved',
      };
    case 'ADEQUATE':
      return {
        badgeClass: 'bg-state-success-bg text-state-success border border-state-success-border',
        label: 'Adequate',
      };
    case 'QUARANTINED':
      return {
        badgeClass: 'bg-muted text-fg-primary border border-border-control',
        label: 'Industrial Quarantine',
      };
    case 'SUPPRESSED':
    default:
      return {
        badgeClass: 'bg-muted text-fg-primary border border-border-control',
        label: 'Suppressed (n < 5)',
      };
  }
}

export const SocialFacilitySitingWorkbench: React.FC<SocialFacilitySitingWorkbenchProps> = ({
  selectedSuburb,
  activeParcel,
  workspaceCenter,
}) => {
  const [facilityFocus, setFacilityFocus] = useState<WardGapFocus>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [includeSuppressed, setIncludeSuppressed] = useState<boolean>(false);
  const [includeIndustrial, setIncludeIndustrial] = useState<boolean>(false);
  const [refreshTick, setRefreshTick] = useState<number>(0);

  const [snapshot, setSnapshot] = useState<SocialFacilityWardGapSnapshot | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedWard, setSelectedWard] = useState<WardGapRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setLoading(true);

    const params = new URLSearchParams({
      facilityFocus,
      includeSuppressed: String(includeSuppressed),
      includeIndustrial: String(includeIndustrial),
      limit: '80',
    });
    if (searchQuery.trim()) {
      params.set('search', searchQuery.trim());
    }

    fetch(resolveApiUrl(`/api/social-facility/ward-gap?${params.toString()}`), {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as { data?: SocialFacilityWardGapSnapshot };
        if (!cancelled) {
          setSnapshot(json.data ?? null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSnapshot({
            rows: [],
            totalAvailable: 0,
            returnedCount: 0,
            underservedCount: 0,
            suppressedCount: 0,
            quarantinedCount: 0,
            suppressionThreshold: 5,
            provenance: 'upstream-unavailable',
            unavailableReason: 'municipal_gis_unreachable',
            layers: {
              health: 'CoCT ODP_SPLIT_2/13 (Health Facilities)',
              schools: 'CoCT Community_Services/6 (Schools)',
              suburbWards: 'CoCT ODP_SPLIT_5/6 (Suburb & Ward Boundaries)',
              residentialDenominator: 'CoCT GV2022/GV2025 Suburb Residential Counts',
            },
            retrievedAt: new Date().toISOString(),
            statutoryDisclaimer:
              'Indicative catchment density derived from City of Cape Town Open Data Portal feeds. Does not constitute a formal municipal zoning certificate, City Health certificate, or fire-safety certificate.',
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [facilityFocus, searchQuery, includeSuppressed, includeIndustrial, refreshTick]);

  // Project ward centroids onto a normalized SVG catchment scatter plot (EPSG:4326 bounds)
  const plottedWards = useMemo(() => {
    const rows = snapshot?.rows ?? [];
    if (rows.length === 0) return [];
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    for (const r of rows) {
      if (r.centroid[0] < minLng) minLng = r.centroid[0];
      if (r.centroid[0] > maxLng) maxLng = r.centroid[0];
      if (r.centroid[1] < minLat) minLat = r.centroid[1];
      if (r.centroid[1] > maxLat) maxLat = r.centroid[1];
    }
    const lngSpan = Math.max(0.02, maxLng - minLng);
    const latSpan = Math.max(0.02, maxLat - minLat);

    return rows.map((row) => {
      const x = 36 + ((row.centroid[0] - minLng) / lngSpan) * 528;
      const y = 224 - ((row.centroid[1] - minLat) / latSpan) * 188;
      return { row, x, y };
    });
  }, [snapshot]);

  const effectiveCoordinates =
    activeParcel?.coordinates ?? selectedWard?.centroid ?? workspaceCenter ?? null;
  const effectiveSuburb =
    activeParcel?.suburb ?? selectedWard?.suburbName ?? selectedSuburb ?? 'Cape Town';

  return (
    <div className="space-y-6">
      {/* Underserved-Ward Gap Map Section */}
      <section
        aria-labelledby="ward-gap-map-heading"
        className="bg-canvas rounded-xl border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2
              id="ward-gap-map-heading"
              className="text-base font-bold text-fg-primary flex items-center gap-2"
            >
              <MapPin className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
              <span>Underserved-Ward Social Facility Gap Map</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Live City of Cape Town health facilities (ODP_SPLIT_2/13), schools (Community_Services/6), and wards (ODP_SPLIT_5/6) normalized against residential property counts.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRefreshTick((t) => t + 1)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-md border border-border-control bg-muted px-3 py-2 min-h-[44px] text-xs font-semibold text-fg-primary hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh Live Layers</span>
          </button>
        </div>

        {/* Filter Controls */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <label htmlFor="ward-gap-search" className="sr-only">
              Filter wards or suburbs
            </label>
            <Search
              className="w-4 h-4 text-fg-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="ward-gap-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Cape Town ward or suburb…"
              className="w-full rounded-md border border-border-control bg-canvas pl-9 pr-3 py-2 min-h-[44px] text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>

          <div className="flex items-center gap-1.5">
            <Filter className="w-3.5 h-3.5 text-fg-secondary" aria-hidden="true" />
            <label htmlFor="ward-gap-focus" className="sr-only">
              Facility focus
            </label>
            <select
              id="ward-gap-focus"
              value={facilityFocus}
              onChange={(e) => setFacilityFocus(e.target.value as WardGapFocus)}
              className="rounded-md border border-border-control bg-canvas px-3 py-2 min-h-[44px] text-xs text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <option value="all">All Social Facilities (ECD + Clinics)</option>
              <option value="clinic">Primary Clinics Focus</option>
              <option value="ecd">Schools &amp; ECD Focus</option>
            </select>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-fg-primary min-h-[44px] px-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeSuppressed}
              onChange={(e) => setIncludeSuppressed(e.target.checked)}
              className="rounded border-border-control focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
            <span>Show suppressed (n &lt; 5)</span>
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-fg-primary min-h-[44px] px-2 cursor-pointer">
            <input
              type="checkbox"
              checked={includeIndustrial}
              onChange={(e) => setIncludeIndustrial(e.target.checked)}
              className="rounded border-border-control focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
            <span>Show quarantined industrial</span>
          </label>
        </div>

        {/* Loading / Unavailable / Live Catchment Map & Table */}
        {loading ? (
          <div
            role="status"
            aria-live="polite"
            className="rounded-lg border border-border-default bg-muted p-8 flex items-center justify-center gap-2 text-xs text-fg-secondary"
          >
            <Loader2 className="w-4 h-4 animate-spin text-primary-600" aria-hidden="true" />
            <span>Loading live City of Cape Town ward, clinic, and school density layers…</span>
          </div>
        ) : !snapshot || snapshot.provenance === 'upstream-unavailable' ? (
          <div
            role="alert"
            className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 text-xs space-y-1.5"
          >
            <div className="flex items-center gap-2 font-semibold text-state-warning">
              <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>City of Cape Town GIS ward-gap layers are currently unavailable</span>
            </div>
            <p className="text-fg-primary">
              No ward density ratios or facility counts are fabricated while the municipal Open Data Portal is unreachable. You can still run deterministic DMS 2015 zoning, Children&apos;s Act space-norm, and Item 137 parking checks below.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Summary Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-md border border-border-default bg-muted p-3">
                <p className="text-fg-secondary">Wards Evaluated</p>
                <p className="mt-1 font-mono text-base font-bold text-fg-primary">
                  {snapshot.totalAvailable}
                </p>
              </div>
              <div className="rounded-md border border-state-warning-border bg-state-warning-bg p-3">
                <p className="text-fg-primary">Underserved / Critical</p>
                <p className="mt-1 font-mono text-base font-bold text-state-warning">
                  {snapshot.underservedCount}
                </p>
              </div>
              <div className="rounded-md border border-border-default bg-muted p-3">
                <p className="text-fg-secondary">Suppressed (n &lt; 5)</p>
                <p className="mt-1 font-mono text-base font-bold text-fg-primary">
                  {snapshot.suppressedCount}
                </p>
              </div>
              <div className="rounded-md border border-border-default bg-muted p-3">
                <p className="text-fg-secondary">Industrial Quarantined</p>
                <p className="mt-1 font-mono text-base font-bold text-fg-primary">
                  {snapshot.quarantinedCount}
                </p>
              </div>
            </div>

            {/* Interactive Spatial Catchment Map (SVG over EPSG:4326 centroids) */}
            {plottedWards.length > 0 && (
              <div className="rounded-lg border border-border-default bg-muted p-4">
                <div className="flex items-center justify-between text-xs mb-2">
                  <span className="font-semibold text-fg-primary">
                    Cape Town Ward Catchment Plot (WGS84 EPSG:4326 — select a node to screen parcel)
                  </span>
                  <span className="text-fg-secondary font-mono">
                    {plottedWards.length} wards shown
                  </span>
                </div>
                <svg
                  viewBox="0 0 600 260"
                  role="img"
                  aria-label="Cape Town underserved-ward social facility catchment map"
                  className="w-full h-56 rounded border border-border-default bg-canvas"
                >
                  {plottedWards.map(({ row, x, y }) => {
                    const isSelected = selectedWard?.wardId === row.wardId;
                    const fillClass =
                      row.gapTier === 'CRITICAL_GAP'
                        ? 'fill-state-error'
                        : row.gapTier === 'UNDERSERVED'
                          ? 'fill-state-warning'
                          : row.gapTier === 'ADEQUATE'
                            ? 'fill-state-success'
                            : 'fill-fg-secondary';
                    return (
                      <g
                        key={row.wardId}
                        role="button"
                        tabIndex={0}
                        aria-label={`${row.wardName}: ${row.gapTier.replace(/_/g, ' ')}`}
                        onClick={() => setSelectedWard(row)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setSelectedWard(row);
                          }
                        }}
                        className="cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <circle
                          cx={x}
                          cy={y}
                          r={isSelected ? 8 : 5.5}
                          className={`${fillClass} ${isSelected ? 'stroke-primary-600 stroke-2' : 'opacity-85 hover:opacity-100'}`}
                        />
                        <title>
                          {`${row.wardName} | Clinics: ${row.healthFacilityCount} | Schools: ${row.schoolCount} | Homes: ${row.residentialProperties}`}
                        </title>
                      </g>
                    );
                  })}
                </svg>
              </div>
            )}

            {/* Accessible Ward Gap Table */}
            <div className="overflow-x-auto rounded-lg border border-border-default">
              <table className="w-full text-left text-xs border-collapse">
                <caption className="sr-only">
                  Cape Town ward social facility density and underserved gap ranking
                </caption>
                <thead className="bg-muted border-b border-border-default text-fg-primary">
                  <tr>
                    <th scope="col" className="px-3 py-2.5 font-semibold">Ward / Suburb</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold text-right">Res. Homes</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold text-right">Health</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold text-right">Schools</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold text-right">Clinics / 1k</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold">Status</th>
                    <th scope="col" className="px-3 py-2.5 font-semibold text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default bg-canvas">
                  {snapshot.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-3 py-6 text-center text-fg-secondary">
                        No wards match the active filter criteria.
                      </td>
                    </tr>
                  ) : (
                    snapshot.rows.slice(0, 25).map((row) => {
                      const style = getGapTierStyle(row.gapTier);
                      const isSelected = selectedWard?.wardId === row.wardId;
                      return (
                        <tr
                          key={row.wardId}
                          className={isSelected ? 'bg-primary-500/5' : 'hover:bg-muted'}
                        >
                          <td className="px-3 py-2.5 font-medium text-fg-primary">
                            {row.wardName}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.residentialProperties.toLocaleString('en-ZA')}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.healthFacilityCount}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.schoolCount}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.clinicsPer1000Homes !== null ? row.clinicsPer1000Homes.toFixed(2) : '—'}
                          </td>
                          <td className="px-3 py-2.5">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${style.badgeClass}`}
                            >
                              {style.label}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedWard(row)}
                              className="inline-flex items-center gap-1 rounded border border-border-control bg-muted px-2.5 py-1.5 min-h-[44px] text-xs font-semibold text-fg-primary hover:bg-muted cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                            >
                              <Building2 className="w-3.5 h-3.5 text-primary-600" aria-hidden="true" />
                              <span>{isSelected ? 'Selected' : 'Screen'}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <p className="text-[11px] text-fg-secondary flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
              <span>{snapshot.statutoryDisclaimer}</span>
            </p>
          </div>
        )}
      </section>

      {/* Integrated Parcel Compliance & Dossier Evaluator */}
      <SocialFacilityWorkbenchTab
        zoningCode={activeParcel?.zoning ?? null}
        parcelAreaM2={activeParcel?.areaSqm ?? null}
        coordinates={effectiveCoordinates}
        erfNumber={activeParcel?.erfNumber ?? selectedWard?.wardId ?? null}
        suburb={effectiveSuburb}
        initialFacilityType={facilityFocus === 'clinic' ? 'clinic' : 'ecd'}
        wardSummary={
          selectedWard
            ? {
                wardName: selectedWard.wardName,
                gapTier: selectedWard.gapTier,
                healthFacilityCount: selectedWard.healthFacilityCount,
                schoolCount: selectedWard.schoolCount,
                residentialProperties: selectedWard.residentialProperties,
              }
            : null
        }
      />
    </div>
  );
};

export default SocialFacilitySitingWorkbench;
