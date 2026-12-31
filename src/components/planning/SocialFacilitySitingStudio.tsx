/**
 * ============================================================
 * FILE: src/components/planning/SocialFacilitySitingStudio.tsx
 * PURPOSE:
 *   Lazy-loaded Social Facility Siting Studio mounted inside PlanningPage
 *   (/app/planning). Combines an underserved-ward catchment gap map and table
 *   (overlaying live CoCT ODP health, schools, and suburbWards layers with
 *   suburbStressService residential denominators) with an inline ECD & Primary
 *   Clinic parcel compliance workbench and sealed PDF dossier export.
 *
 * RESPONSIBILITIES:
 *   - Load live CoCT health, schools, suburbWards, and residential denominators
 *     via fetchSocialFacilityWardGapSnapshot() with fail-closed provenance
 *   - Handle all core UI states (Loading, Success, Empty, Error/Unavailable,
 *     Offline, Slow network, Retry)
 *   - Enforce and visually indicate small-sample suppression (n < 5) and
 *     industrial suburb quarantine (INDUSTRIAL_QUARANTINE_SUBURBS)
 *   - Render an interactive WGS84 EPSG:4326 catchment scatter/ward gap map
 *     plus keyboard-accessible ward selection table
 *   - Allow planners to pick a ward/suburb, enter candidate parcel zoning/area,
 *     run ECD or primary clinic compliance checks, and export a sealed PDF dossier
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded studio panel mounted inside src/pages/app/PlanningPage.tsx.
 *
 * KEY ELEMENTS:
 *   - SocialFacilitySitingStudio (named React.FC export)
 *   - SocialFacilitySitingStudioProps
 *
 * DEPENDENCIES:
 *   - @/services/planning/socialFacilityWardGapService
 *   - @/components/property/SocialFacilityWorkbenchTab
 *   - @/components/ui/Skeleton
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial authoring for underserved-ward gap map and social
 *     facility siting workflow in PlanningPage.
 *
 * AI AGENT NOTES:
 *   - Use only semantic Tailwind CSS v4 tokens from src/index.css.
 *   - Never fabricate ward counts or facility densities on upstream failure.
 *   - Debounce text search >= 300ms.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Clock,
  Filter,
  HeartPulse,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  fetchSocialFacilityWardGapSnapshot,
  type WardGapRow,
  type WardGapSnapshot,
  type WardGapTier,
} from '@/services/planning/socialFacilityWardGapService';
import { SocialFacilityWorkbenchTab } from '@/components/property/SocialFacilityWorkbenchTab';

export interface SocialFacilitySitingStudioProps {
  selectedGeography?: string;
  initialParcel?: {
    erfNumber?: string | null;
    suburb?: string | null;
    zoningCode?: string | null;
    parcelAreaM2?: number | null;
    coordinates?: [number, number] | null;
  } | null;
}

const CAPE_TOWN_BBOX = {
  minLng: 18.3,
  maxLng: 18.95,
  minLat: -34.36,
  maxLat: -33.55,
};

const SLOW_NETWORK_MS = 4000;

const COMMON_DMS_ZONES = [
  'SR1',
  'SR2',
  'GR1',
  'GR2',
  'GR4',
  'LB1',
  'LB2',
  'GB1',
  'GB5',
  'MU1',
  'MU2',
  'CO1',
  'CO2',
] as const;

function projectToSvg(coords: [number, number], width: number, height: number): { x: number; y: number } {
  const [lng, lat] = coords;
  const xRatio = (lng - CAPE_TOWN_BBOX.minLng) / (CAPE_TOWN_BBOX.maxLng - CAPE_TOWN_BBOX.minLng);
  const yRatio = (CAPE_TOWN_BBOX.maxLat - lat) / (CAPE_TOWN_BBOX.maxLat - CAPE_TOWN_BBOX.minLat);
  const clampedX = Math.max(0.04, Math.min(0.96, xRatio));
  const clampedY = Math.max(0.06, Math.min(0.94, yRatio));
  return {
    x: Number((clampedX * width).toFixed(1)),
    y: Number((clampedY * height).toFixed(1)),
  };
}

function getTierBadge(tier: WardGapTier): { label: string; badgeClass: string; fillClass: string } {
  switch (tier) {
    case 'CRITICAL_GAP':
      return {
        label: 'Critical Gap',
        badgeClass: 'bg-state-error/10 text-state-error border border-state-error/30',
        fillClass: 'fill-state-error',
      };
    case 'UNDERSERVED':
      return {
        label: 'Underserved',
        badgeClass: 'bg-state-warning/10 text-state-warning border border-state-warning/30',
        fillClass: 'fill-state-warning',
      };
    case 'MODERATE':
      return {
        label: 'Moderate',
        badgeClass: 'bg-primary-500/10 text-primary-600 dark:text-primary-400 border border-primary-500/30',
        fillClass: 'fill-primary-500',
      };
    case 'WELL_SERVED':
      return {
        label: 'Well Served',
        badgeClass: 'bg-state-success/10 text-state-success border border-state-success/30',
        fillClass: 'fill-state-success',
      };
    case 'SUPPRESSED':
      return {
        label: 'Suppressed (n < 5)',
        badgeClass: 'bg-muted text-fg-secondary border border-border-default',
        fillClass: 'fill-fg-secondary',
      };
    case 'QUARANTINED':
      return {
        label: 'Industrial Quarantine',
        badgeClass: 'bg-muted text-fg-secondary border border-border-default',
        fillClass: 'fill-fg-secondary',
      };
  }
}

export const SocialFacilitySitingStudio: React.FC<SocialFacilitySitingStudioProps> = ({
  selectedGeography,
  initialParcel,
}) => {
  const [snapshot, setSnapshot] = useState<WardGapSnapshot | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSlowNetwork, setIsSlowNetwork] = useState<boolean>(false);
  const [isOffline, setIsOffline] = useState<boolean>(
    typeof navigator !== 'undefined' ? !navigator.onLine : false,
  );
  const [selectedWard, setSelectedWard] = useState<WardGapRow | null>(null);

  // Filters (debounced search >= 300ms)
  const [searchInput, setSearchInput] = useState<string>(selectedGeography ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState<string>(selectedGeography ?? '');
  const [underservedOnly, setUnderservedOnly] = useState<boolean>(false);
  const [showSuppressed, setShowSuppressed] = useState<boolean>(false);
  const [showQuarantined, setShowQuarantined] = useState<boolean>(false);

  // Candidate parcel siting parameters (populated from selected ward or incoming parcel)
  const [candidateErf, setCandidateErf] = useState<string>(initialParcel?.erfNumber || '1042');
  const [candidateSuburb, setCandidateSuburb] = useState<string>(
    initialParcel?.suburb || selectedGeography || 'Cape Town',
  );
  const [candidateZoning, setCandidateZoning] = useState<string>(
    initialParcel?.zoningCode || 'SR1',
  );
  const [candidateAreaM2, setCandidateAreaM2] = useState<number>(
    initialParcel?.parcelAreaM2 && initialParcel.parcelAreaM2 > 0 ? initialParcel.parcelAreaM2 : 650,
  );
  const [candidateCoords, setCandidateCoords] = useState<[number, number]>(
    initialParcel?.coordinates ?? [18.4241, -33.9249],
  );

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim().toLowerCase());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const loadSnapshot = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setIsSlowNetwork(false);
    const slowTimer = setTimeout(() => setIsSlowNetwork(true), SLOW_NETWORK_MS);

    try {
      const next = await fetchSocialFacilityWardGapSnapshot({ signal: controller.signal });
      if (!controller.signal.aborted) {
        setSnapshot(next);
      }
    } finally {
      clearTimeout(slowTimer);
      if (!controller.signal.aborted) {
        setIsLoading(false);
        setIsSlowNetwork(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSnapshot();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadSnapshot]);

  const filteredRows = useMemo(() => {
    if (!snapshot) return [];
    return snapshot.rows.filter((row) => {
      if (row.suppressed && !showSuppressed) return false;
      if (row.industrialQuarantined && !showQuarantined) return false;
      if (underservedOnly && row.gapTier !== 'CRITICAL_GAP' && row.gapTier !== 'UNDERSERVED') {
        return false;
      }
      if (debouncedSearch) {
        const hay = `${row.suburb} ${row.wardCode}`.toLowerCase();
        if (!hay.includes(debouncedSearch)) return false;
      }
      return true;
    });
  }, [snapshot, showSuppressed, showQuarantined, underservedOnly, debouncedSearch]);

  const handleSelectWard = (row: WardGapRow) => {
    setSelectedWard(row);
    setCandidateSuburb(row.suburb);
    if (row.centroid) {
      setCandidateCoords(row.centroid);
    }
  };

  const plottedWards = useMemo(
    () => filteredRows.filter((r) => r.centroid !== null).slice(0, 120),
    [filteredRows],
  );

  return (
    <div className="space-y-6">
      {/* Section 1: Underserved Ward Catchment Gap Map */}
      <section
        aria-labelledby="ward-gap-map-heading"
        className="bg-elevated rounded-xl border border-border-default p-6 shadow-sm space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id="ward-gap-map-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <HeartPulse className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <span>Cape Town Underserved-Ward Social Facility Gap Map</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Combines live CoCT Health Facilities, Schools, and Suburb Wards with GV2025
              residential denominators. Enforces small-sample suppression (n &lt; 5) and
              industrial suburb quarantine.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {snapshot && (
              <span
                className={`text-[11px] font-mono font-semibold uppercase px-2.5 py-1 rounded border ${
                  snapshot.provenance === 'live-coct-odp'
                    ? 'bg-state-success/10 text-state-success border-state-success/30'
                    : 'bg-state-warning/10 text-state-warning border-state-warning/30'
                }`}
              >
                {snapshot.provenance}
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-border-default bg-muted text-xs font-semibold text-fg-primary hover:bg-elevated focus-ring"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Refresh Live Layers</span>
            </button>
          </div>
        </div>

        {/* Offline / Slow Network / Upstream Unavailable Banners */}
        {isOffline && (
          <div
            role="alert"
            className="rounded-lg border border-state-warning/30 bg-state-warning/10 px-4 py-3 text-xs text-fg-primary flex items-center gap-2"
          >
            <WifiOff className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
            <span>
              You are offline. Live ward-gap GIS feeds cannot be queried; deterministic parcel
              compliance screening remains available below.
            </span>
          </div>
        )}

        {isLoading && isSlowNetwork && (
          <div
            role="status"
            className="rounded-lg border border-primary-500/30 bg-primary-500/10 px-4 py-3 text-xs text-fg-primary flex items-center gap-2"
          >
            <Clock className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <span>CoCT Open Data Portal is responding slowly; still waiting for live layers…</span>
          </div>
        )}

        {isLoading ? (
          <div className="space-y-4">
            <Skeleton className="h-56 w-full rounded-lg" />
            <Skeleton className="h-32 w-full rounded-lg" />
          </div>
        ) : snapshot?.provenance === 'upstream-unavailable' ? (
          <div
            role="alert"
            className="rounded-lg border border-state-warning/30 bg-state-warning/10 p-5 space-y-3"
          >
            <div className="flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h3 className="text-sm font-semibold text-fg-primary">
                  Upstream Municipal GIS Feed Unavailable (Fail-Closed)
                </h3>
                <p className="text-xs text-fg-secondary">
                  {snapshot.unavailableReason ||
                    'CoCT ArcGIS layers could not be reached. Zero fallback ward counts or clinic densities are fabricated.'}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] font-mono">
              {Object.entries(snapshot.layerStatus).map(([layer, status]) => (
                <span
                  key={layer}
                  className={`px-2 py-0.5 rounded border ${
                    status === 'available'
                      ? 'bg-state-success/10 text-state-success border-state-success/30'
                      : 'bg-state-error/10 text-state-error border-state-error/30'
                  }`}
                >
                  {layer}: {status}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-primary-fill text-fg-on-primary text-xs font-semibold hover:bg-primary-fill-hover focus-ring"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retry Municipal Feeds</span>
            </button>
          </div>
        ) : snapshot ? (
          <div className="space-y-5">
            {/* Summary Metrics */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <span className="text-fg-secondary block">Underserved Wards / Suburbs</span>
                <span className="font-mono text-lg font-bold text-state-warning mt-0.5 block">
                  {snapshot.underservedCount}
                </span>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <span className="text-fg-secondary block">Live Health &amp; School Pins</span>
                <span className="font-mono text-lg font-bold text-fg-primary mt-0.5 block">
                  {snapshot.facilities.length}
                </span>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <span className="text-fg-secondary block">Small-Sample Suppressed (n &lt; 5)</span>
                <span className="font-mono text-lg font-bold text-fg-secondary mt-0.5 block">
                  {snapshot.suppressedCount}
                </span>
              </div>
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <span className="text-fg-secondary block">Industrial Suburbs Quarantined</span>
                <span className="font-mono text-lg font-bold text-fg-secondary mt-0.5 block">
                  {snapshot.quarantinedCount}
                </span>
              </div>
            </div>

            {/* Filter Toolbar */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search
                  className="w-4 h-4 text-fg-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <label htmlFor="ward-gap-search" className="sr-only">
                  Filter wards or suburbs
                </label>
                <input
                  id="ward-gap-search"
                  type="search"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Search Cape Town ward or suburb…"
                  className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-lg border border-border-control bg-elevated text-xs text-fg-primary focus-ring"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-fg-primary cursor-pointer min-h-[36px] px-2.5 rounded-lg border border-border-default bg-muted">
                <input
                  type="checkbox"
                  checked={underservedOnly}
                  onChange={(e) => setUnderservedOnly(e.target.checked)}
                  className="rounded border-border-control focus-ring"
                />
                <Filter className="w-3.5 h-3.5 text-fg-secondary" aria-hidden="true" />
                <span>Underserved only</span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-fg-secondary cursor-pointer min-h-[36px] px-2.5 rounded-lg border border-border-default bg-muted">
                <input
                  type="checkbox"
                  checked={showSuppressed}
                  onChange={(e) => setShowSuppressed(e.target.checked)}
                  className="rounded border-border-control focus-ring"
                />
                <span>Show suppressed (n &lt; 5)</span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-fg-secondary cursor-pointer min-h-[36px] px-2.5 rounded-lg border border-border-default bg-muted">
                <input
                  type="checkbox"
                  checked={showQuarantined}
                  onChange={(e) => setShowQuarantined(e.target.checked)}
                  className="rounded border-border-control focus-ring"
                />
                <span>Show industrial quarantine</span>
              </label>
            </div>

            {/* Catchment Map Visualization (WGS84 EPSG:4326 projection) */}
            <div className="rounded-lg border border-border-default bg-muted p-4 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-fg-primary flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
                  <span>Ward Facility Density Map (EPSG:4326)</span>
                </span>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-fg-secondary">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-state-error inline-block" aria-hidden="true" />
                    Critical Gap
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-state-warning inline-block" aria-hidden="true" />
                    Underserved
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-primary-500 inline-block" aria-hidden="true" />
                    Moderate
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full bg-state-success inline-block" aria-hidden="true" />
                    Well Served
                  </span>
                </div>
              </div>

              <svg
                role="img"
                aria-label="Cape Town underserved ward facility density scatter map"
                viewBox="0 0 640 260"
                className="w-full h-60 rounded border border-border-default bg-elevated"
              >
                {/* Graticule lines */}
                <line x1="0" y1="65" x2="640" y2="65" className="stroke-border-default" strokeDasharray="3 3" />
                <line x1="0" y1="130" x2="640" y2="130" className="stroke-border-default" strokeDasharray="3 3" />
                <line x1="0" y1="195" x2="640" y2="195" className="stroke-border-default" strokeDasharray="3 3" />
                <line x1="160" y1="0" x2="160" y2="260" className="stroke-border-default" strokeDasharray="3 3" />
                <line x1="320" y1="0" x2="320" y2="260" className="stroke-border-default" strokeDasharray="3 3" />
                <line x1="480" y1="0" x2="480" y2="260" className="stroke-border-default" strokeDasharray="3 3" />

                {/* Facility pins */}
                {snapshot.facilities.slice(0, 200).map((f) => {
                  const pt = projectToSvg(f.coordinates, 640, 260);
                  return (
                    <circle
                      key={f.id}
                      cx={pt.x}
                      cy={pt.y}
                      r={2.2}
                      className={f.kind === 'health' ? 'fill-primary-600 opacity-50' : 'fill-fg-secondary opacity-35'}
                    >
                      <title>{`${f.kind === 'health' ? 'Clinic' : 'School'}: ${f.name}`}</title>
                    </circle>
                  );
                })}

                {/* Ward gap circles */}
                {plottedWards.map((row) => {
                  if (!row.centroid) return null;
                  const pt = projectToSvg(row.centroid, 640, 260);
                  const tier = getTierBadge(row.gapTier);
                  const isSelected = selectedWard?.id === row.id;
                  return (
                    <circle
                      key={row.id}
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 8 : 5.5}
                      className={`${tier.fillClass} opacity-85 cursor-pointer stroke-elevated`}
                      strokeWidth={isSelected ? 2.5 : 1}
                      onClick={() => handleSelectWard(row)}
                    >
                      <title>{`${row.suburb} (${row.wardCode}): ${row.clinicCount} clinics, ${row.schoolCount} schools, ${row.residentialPropertyCount} residential properties`}</title>
                    </circle>
                  );
                })}
              </svg>
            </div>

            {/* Ward Gap Table */}
            {filteredRows.length === 0 ? (
              <div className="rounded-lg border border-border-default bg-muted p-6 text-center text-xs text-fg-secondary">
                No wards match the current filter criteria. Adjust search or toggle suppressed /
                quarantined rows.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border-default">
                <table
                  aria-label="Cape Town underserved ward facility density gap table"
                  className="w-full text-left text-xs"
                >
                  <thead className="bg-muted text-fg-secondary border-b border-border-default">
                    <tr>
                      <th scope="col" className="px-3 py-2.5 font-semibold">Suburb / Ward</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-right">Res. Properties</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-right">Clinics</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-right">Schools / ECD</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-right">Clinics / 1k</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold">Gap Tier</th>
                      <th scope="col" className="px-3 py-2.5 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border-default bg-elevated">
                    {filteredRows.slice(0, 30).map((row) => {
                      const tier = getTierBadge(row.gapTier);
                      const isSelected = selectedWard?.id === row.id;
                      return (
                        <tr
                          key={row.id}
                          className={isSelected ? 'bg-primary-500/10' : 'hover:bg-muted/60'}
                        >
                          <td className="px-3 py-2.5">
                            <span className="font-semibold text-fg-primary block">{row.suburb}</span>
                            <span className="text-[11px] text-fg-secondary">{row.wardCode}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.residentialPropertyCount.toLocaleString('en-ZA')}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.clinicCount}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.schoolCount}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-fg-primary">
                            {row.clinicsPer1000Res !== null ? row.clinicsPer1000Res.toFixed(2) : 'Suppressed'}
                          </td>
                          <td className="px-3 py-2.5">
                            <span className={`inline-block px-2 py-0.5 rounded-full text-[11px] font-semibold ${tier.badgeClass}`}>
                              {tier.label}
                            </span>
                          </td>
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => handleSelectWard(row)}
                              className="min-h-[32px] px-2.5 py-1 rounded-md border border-border-default bg-muted text-xs font-medium text-fg-primary hover:bg-primary-500/10 focus-ring"
                            >
                              {isSelected ? 'Selected' : 'Screen Parcel'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <p className="text-[11px] text-fg-secondary">
              Attribution: {snapshot.attribution} • Updated {snapshot.retrievedAt.slice(0, 10)}
            </p>
          </div>
        ) : null}
      </section>

      {/* Section 2: Candidate Parcel Selector & Inline ECD / Clinic Workbench */}
      <section
        aria-labelledby="candidate-parcel-heading"
        className="bg-elevated rounded-xl border border-border-default p-6 shadow-sm space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="candidate-parcel-heading"
            className="text-base font-semibold text-fg-primary flex items-center gap-2"
          >
            <Building2 className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <span>Candidate Parcel Siting Evaluator</span>
          </h3>
          {selectedWard && (
            <span className="text-xs text-fg-secondary">
              Focused catchment: <strong className="text-fg-primary">{selectedWard.suburb}</strong> ({selectedWard.wardCode})
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label htmlFor="sf-studio-erf" className="block text-xs font-semibold text-fg-primary mb-1">
              Target ERF Number
            </label>
            <input
              id="sf-studio-erf"
              type="text"
              value={candidateErf}
              onChange={(e) => setCandidateErf(e.target.value)}
              className="w-full min-h-[42px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-xs text-fg-primary focus-ring"
            />
          </div>

          <div>
            <label htmlFor="sf-studio-suburb" className="block text-xs font-semibold text-fg-primary mb-1">
              Suburb / Catchment
            </label>
            <input
              id="sf-studio-suburb"
              type="text"
              value={candidateSuburb}
              onChange={(e) => setCandidateSuburb(e.target.value)}
              className="w-full min-h-[42px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs text-fg-primary focus-ring"
            />
          </div>

          <div>
            <label htmlFor="sf-studio-zoning" className="block text-xs font-semibold text-fg-primary mb-1">
              Base Zoning (CoCT DMS 2015)
            </label>
            <select
              id="sf-studio-zoning"
              value={candidateZoning}
              onChange={(e) => setCandidateZoning(e.target.value)}
              className="w-full min-h-[42px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-xs text-fg-primary focus-ring"
            >
              {COMMON_DMS_ZONES.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="sf-studio-area" className="block text-xs font-semibold text-fg-primary mb-1">
              Parcel Extent (m²)
            </label>
            <input
              id="sf-studio-area"
              type="number"
              min={50}
              max={100000}
              step={10}
              value={candidateAreaM2}
              onChange={(e) => {
                const next = Math.max(50, Math.min(100000, Math.floor(Number(e.target.value) || 50)));
                setCandidateAreaM2(next);
              }}
              className="w-full min-h-[42px] rounded-lg border border-border-control bg-elevated px-3 py-2 font-mono text-xs text-fg-primary focus-ring"
            />
          </div>
        </div>
      </section>

      <SocialFacilityWorkbenchTab
        zoningCode={candidateZoning}
        parcelAreaM2={candidateAreaM2}
        coordinates={candidateCoords}
        erfNumber={candidateErf}
        suburb={candidateSuburb}
      />
    </div>
  );
};
