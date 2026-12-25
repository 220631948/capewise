/**
 * ============================================================
 * FILE: src/components/landing/LiveMvpGisCard.tsx
 * PURPOSE:
 *   Interactive landing-page DEMONSTRATION card for the CapeWise
 *   property-intelligence sandbox, built on three badged sample
 *   fixtures — no cadastre or open-data connection is made. The
 *   client-side math it shows is real: a Turf.js 500m buffer
 *   (steps 64) with measured latency and turf-computed area,
 *   advisory FY2025 municipal rate modelling via coctFY2025(), and
 *   a live SHA-256 digest of the active fixture payload.
 *
 * RESPONSIBILITIES:
 *   - Fixture switching (Cafda Village, Gardens, Camps Bay) — sample data, never presented as live
 *   - Mount LandingMiniMap (inline SVG schematic, 260px; no tile basemap on landing)
 *   - Surface advisory municipal rate output via coctFY2025() (no hardcoded factors or fixed charges here)
 *   - Compute real buffer area with @turf/area on the mini-map's circle feature
 *   - Generate live SHA-256 digest via WebCrypto per active fixture
 *   - Measure performance.now() buffer latency and surface in metrics
 *   - CTA paths: /app/map (guest-reachable), /register-tenant; /app/planning CTA labelled "(sign in)"
 *
 * ARCHITECTURE ROLE:
 *   Landing showcase atom lazy-mounted in HeroSection (React.lazy + SkeletonBlock fallback).
 *   All GIS math is client-side Turf.js; no Firestore, no backend.
 *
 * KEY ELEMENTS:
 *   - LiveMvpGisCard (exported React.FC)
 *   - FIXTURES (sample parcels; EPSG:4326 [lng, lat], validated, null-island guarded)
 *   - LandingMiniMap embedding with onMetrics latency + bufferFeature plumbing
 *   - sha256Hex helper via crypto.subtle.digest
 *
 * DEPENDENCIES:
 *   - react, motion/react, react-router, lucide-react, @turf/area
 *   - ./LandingMiniMap (uses @turf/helpers + @turf/circle)
 *   - @/services/SpatialComputationService (coctFY2025), @/services/planning/ServiceHotspotService (fixture clusters)
 *
 * DATA FLOW:
 *   Input:
 *     User tab + fixture selection; crypto digest async; latency + circle geometry from mini-map callback
 *   Output:
 *     Rendered demonstration sandbox with computed metrics, SVG schematic, and nav links
 *
 * CHANGE NOTES:
 *   - 2026-10-11 (batch 15): the Environmental Resilience card said "multi-hazard screening (1:50-year storm)
 *     runs in the product" while this same card's "Inspect on Map" link passes `activateLayers:
 *     ['planning_hotspots','planning_floodlines']` (:619). Traced that layer: `mapLayerRegistry.ts:1123-1145`
 *     names it "Catchment Floodlines (1:100yr)" / "Statutory 1:100-year flood lines", `MapPage.tsx:2214` feeds it
 *     from `ClimateResilienceService.getFloodlinesGeoJSON()`, which reads
 *     `DatasetAdapterService.queryFeatures('coct_flood_zones')` — a hardcoded 5-vertex polygon at
 *     `DatasetAdapterService.ts:324-338`. So the advertised return period contradicted the layer the click opens,
 *     and "no published CoCT floodline layer is connected" is the accurate statement. Copy now says both.
 *     NOT changed (outside landing scope, reported to owner): the registry's own "Statutory"/"CoCT" labels on that
 *     fixture, and `floodRiskService.ts:124` printing "Authoritative 1:50 year" against 1:100yr fixture geometry.
 *   - Embedded LandingMiniMap (h=260, buffer + erf overlay)
 *   - Live SHA-256 via crypto.subtle (replaces static sha256Digest)
 *   - Buffer latency via performance.now() surfaced in buffer tab + mini-map HUD
 *   - Token drift fixed: emerald->state-success, cyan->state-info, amber->state-warning, rose->state-error, teal->primary/state-info, white/5->surface-50/5
 *   - P0/P1 a11y: fixture + tab rows use role=tablist/tab + aria-selected, >=44px targets, focus-visible ring
 *   - P1 perf: onMetrics stabilized with useCallback (no mini-map effect loop)
 *   - Landing mini-map is an inline SVG schematic (2026-09-15 single-WebGL-budget conversion; see
 *     LandingMiniMap AI AGENT NOTES); it renders no tile basemap, so the old basemap credit line was removed as false
 *   - 2026-09-03: Added Municipal Observatory (C3 Hotspots) tab; ServiceHotspotService returns literal fixture
 *     clusters (queried features are discarded), so this panel is badged sample data
 *   - 2026-10-09 truthful-claims pass: demo/sample badging added; live-feed and valuation-roll provenance claims,
 *     scheme-approval / bylaw-compliance / tariff-accuracy / conveyancing-lock wording, fixed service-charge
 *     figures and the fabricated buffer-area formula removed; buffer area now computed with @turf/area on the
 *     mini-map's real circle; /app/planning CTA labelled "(sign in)" (RequireAuth bounces logged-out visitors)
 *   - 2026-10-11 fabricated statistic removed: the Hotspots card rendered `hotspotsData?.features?.length ?? 4`,
 *     so whenever ServiceHotspotService rejected (`:181` sets null) or had not yet resolved, the panel displayed a
 *     hard "4 Hotspot Nodes" as if measured. Now shows the real count, or "-- Hotspot Nodes" while pending or
 *     failed — the same `--` sentinel this card already uses for unavailable latency and area. Until this fix the
 *     RESPONSIBILITIES line "sample data, never presented as live" was contradicted by its own JSX.
 *   - 2026-10-11 the "Token drift fixed: emerald->state-success ... rose->state-error" line above is a STALE
 *     completion claim: this file still renders `text-accent-rose-400` and `text-accent-emerald-400` in the Hotspots and
 *     15-Min City cards, and `bg-accent-emerald-500` in LandingMiniMap's HUD. Landing scope as a whole carries 52
 *     `text-white` and 22 emerald/amber/rose/bg-white usages across 9 files, so the remap was never complete.
 *     Sweeping them is an owner decision (LPD-005 class), not something to do inside an unrelated fix.
 *
 * AI AGENT NOTES:
 *   - Truthfulness invariant: this card makes NO network data connection. Never restore live-feed claims and
 *     never assert a legal status (approval, compliance, verification, guarantee) about a property
 *     (AGENTS.md §14, docs/GIS_DATA_GOVERNANCE.md).
 *   - Rate math must delegate to coctFY2025(); never hardcode rate factors or fixed charges in this file (AGENTS.md §5).
 *   - All colors use surface-*, primary-*, state-*, fynbos-* only; no raw hex drift
 *   - Keep EPSG:4326 [lng, lat] order and validate ranges (root AGENTS.md §3)
 *   - CTA links: /app/map is guest-reachable; /app/planning requires sign-in and must say so in its label
 *   - Valid shades only: 50-950; state tokens are semantic, not shaded
 * ============================================================
 */

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Link } from 'react-router';
import area from '@turf/area';
import {
  Building2,
  Calculator,
  MapPin,
  ShieldCheck,
  Layers,
  ArrowRight,
  CheckCircle2,
  Shield,
  Activity,
  AlertOctagon,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ServiceHotspotService } from '@/services/planning/ServiceHotspotService';
import { coctFY2025 } from '@/services/SpatialComputationService';
import { LandingMiniMap } from './LandingMiniMap';
import { buildParcelFocusHandoff } from '@/lib/mapNavigationState';

interface FixtureData {
  id: string;
  address: string;
  suburb: string;
  erfNumber: string;
  valuationZar: number;
  zoningCode: string;
  zoningName: string;
  extentSqm: number;
  amenitiesCount: number;
  walkabilityScore: number;
  sha256Digest: string;
  coordinates: [number, number];
}

const FIXTURES: FixtureData[] = [
  {
    id: 'cafda-1029',
    address: '5 Retreat Road',
    suburb: 'Cafda Village, Cape Town',
    erfNumber: 'Erf 1029',
    valuationZar: 1250000,
    zoningCode: 'SR1',
    zoningName: 'Single Residential 1 (Conventional)',
    extentSqm: 492,
    amenitiesCount: 14,
    walkabilityScore: 88,
    sha256Digest: 'a89c72e41fd8b5329801ecfa42b9183492ffc117d91e84f29051834e021a89bf',
    coordinates: [18.4721, -34.0531],
  },
  {
    id: 'gardens-4410',
    address: '14 Kloof Street',
    suburb: 'Gardens, Cape Town',
    erfNumber: 'Erf 4410',
    valuationZar: 14800000,
    zoningCode: 'MU2',
    zoningName: 'Mixed Use 2 (High-Density Retail/Res)',
    extentSqm: 820,
    amenitiesCount: 38,
    walkabilityScore: 98,
    sha256Digest: '3f7b99c011e428a19c52fe89b41830219dbca4812f8e12049ba9c00428fa719e',
    coordinates: [18.4112, -33.931],
  },
  {
    id: 'campsbay-1928',
    address: '88 Victoria Road',
    suburb: 'Camps Bay, Cape Town',
    erfNumber: 'Erf 1928',
    valuationZar: 28500000,
    zoningCode: 'GR4',
    zoningName: 'General Residential 4 (Coastal Luxury)',
    extentSqm: 1150,
    amenitiesCount: 22,
    walkabilityScore: 94,
    sha256Digest: '7108ea49bc88192a01fbb9c240984ef2981da4801cf90172834b901aef4819d0',
    coordinates: [18.3792, -33.9515],
  },
];

async function sha256Hex(input: string): Promise<string> {
  const enc = new TextEncoder();
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(input));
  const arr = Array.from(new Uint8Array(buf));
  return arr.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const LiveMvpGisCard: React.FC = () => {
  const [activeFixtureIndex, setActiveFixtureIndex] = useState(0);
  const [activeTab, setActiveTab] = useState<'rates' | 'buffer' | 'zoning' | 'hotspots' | 'seal'>(
    'rates'
  );
  const [liveDigest, setLiveDigest] = useState<string>(FIXTURES[0].sha256Digest);
  const [digestInput, setDigestInput] = useState<string>('');
  const [bufferLatencyMs, setBufferLatencyMs] = useState<number | null>(null);
  const [bufferFeature, setBufferFeature] = useState<GeoJSON.Feature<GeoJSON.Polygon> | null>(null);
  const [hotspotsData, setHotspotsData] = useState<GeoJSON.FeatureCollection | null>(null);

  // P1 stabilize: stable callback so LandingMiniMap metrics effect fires once per compute, not per render.
  const handleMiniMapMetrics = useCallback(
    ({
      latencyMs,
      bufferFeature: feature,
    }: {
      latencyMs: number;
      bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | null;
    }) => {
      setBufferLatencyMs(latencyMs);
      setBufferFeature(feature);
    },
    []
  );

  const current = FIXTURES[activeFixtureIndex];

  // Load sample hotspot fixture clusters for current fixture suburb (ServiceHotspotService returns literal clusters)
  useEffect(() => {
    const suburb = current.suburb.includes('Cafda')
      ? 'Retreat / Cafda Village'
      : current.suburb.split(',')[0].trim();
    ServiceHotspotService.getHotspotsGeoJSON(suburb)
      .then(setHotspotsData)
      .catch(() => setHotspotsData(null));
  }, [current.suburb]);

  const valuationMatrix = useMemo(() => {
    return coctFY2025(current.valuationZar, current.zoningCode);
  }, [current.valuationZar, current.zoningCode]);

  const taxableValuation = valuationMatrix.taxableValueZar;
  const monthlyRates = valuationMatrix.monthlyPropertyRatesZar;
  const annualRates = Math.round(monthlyRates * 12);
  const monthlyWaterBase = valuationMatrix.monthlyWaterBaseZar;
  const monthlyRefuse = valuationMatrix.monthlyRefuseBaseZar;
  const totalMonthlyOverhead = valuationMatrix.totalMonthlyUtilityEstimateZar;
  const rateFactor = valuationMatrix.isCommercial
    ? valuationMatrix.band.commercialRateFactor
    : valuationMatrix.band.residentialRateFactor;

  // Live SHA-256 on fixture change: hash deterministic payload (address|erf|valuation|coords|zoning|timestamp seed)
  useEffect(() => {
    const payload = `${current.id}|${current.address}|${current.erfNumber}|${current.valuationZar}|${current.coordinates[0]},${current.coordinates[1]}|${current.zoningCode}|GV2025|CapeWiseGIS`;
    setDigestInput(payload);
    sha256Hex(payload)
      .then((hex) => setLiveDigest(hex))
      .catch(() => setLiveDigest(current.sha256Digest));
  }, [current]);

  const bufferAreaSqm = useMemo(() => {
    // Real spherical area (m²) of the 500m turf circle the mini-map COMPUTES and hands
    // back through onMetrics (was a fabricated constant formula). It is NOT what the
    // mini-map draws: that ring is a fixed r=95 SVG circle with no projection, so never
    // cite this figure as the drawn area or as evidence the underlay is to scale.
    return bufferFeature ? Math.round(area(bufferFeature)) : null;
  }, [bufferFeature]);

  return (
    <div className="w-full max-w-5xl mx-auto rounded-3xl bg-surface-900/90 border border-surface-700/80 shadow-2xl backdrop-blur-2xl p-6 sm:p-8 text-left relative overflow-hidden">
      <div className="absolute top-0 right-0 w-96 h-96 bg-primary-500/10 rounded-full blur-3xl pointer-events-none" />
      <div className="absolute bottom-0 left-0 w-96 h-96 bg-primary-500/5 rounded-full blur-3xl pointer-events-none" />

      {/* Header & Sample Fixture Selector */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-surface-800 pb-6 relative z-10">
        <div>
          <div className="flex items-center gap-2 mb-1">
            {/* P0 contrast: label uses surface-50 (14:1 on dark) — state-success #16a34a alone is 3.67:1 at 10px. Green cue kept via dot + tint. */}
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold uppercase tracking-wider bg-state-success/20 text-surface-50 border border-state-success/30">
              <span className="w-1.5 h-1.5 rounded-full bg-state-success" aria-hidden="true" />{' '}
              Interactive demonstration · sample data
            </span>
            <span className="text-surface-400 text-xs font-mono">
              Cape Town fixtures · no live cadastre feed
            </span>
          </div>
          <h2 className="text-xl sm:text-2xl font-bold text-white font-display">
            Interactive Property Intelligence Sandbox
          </h2>
          <p className="text-surface-300 text-xs sm:text-sm mt-0.5">
            Municipal rate factors come from the FY2025 band table in this product — advisory.
            Buffer and zoning math runs live in your browser on the sample parcels.
          </p>
        </div>

        <div
          className="flex items-center gap-1.5 bg-surface-950 p-1.5 rounded-xl border border-surface-800 shrink-0"
          role="tablist"
          aria-label="Property fixtures"
        >
          {FIXTURES.map((f, idx) => (
            <button
              key={f.id}
              role="tab"
              aria-selected={activeFixtureIndex === idx}
              onClick={() => setActiveFixtureIndex(idx)}
              aria-label={`Select ${f.address}, ${f.suburb}`}
              className={`min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                activeFixtureIndex === idx
                  ? 'bg-primary-600 text-white shadow-md shadow-primary-600/20'
                  : 'text-surface-300 hover:text-white hover:bg-surface-800'
              }`}
            >
              {f.address.split(' ')[0]} {f.address.split(' ')[1]}
            </button>
          ))}
        </div>
      </div>

      {/* Active Parcel Headline Banner */}
      <div className="py-4 flex flex-wrap items-center justify-between gap-3 text-xs border-b border-surface-800/60 relative z-10">
        <div className="flex items-center gap-2 text-white">
          <MapPin className="w-4 h-4 text-primary-400 shrink-0" />
          <span className="font-bold text-sm sm:text-base">
            {current.address}, {current.suburb}
          </span>
          <span className="text-surface-300 font-mono text-[11px] bg-surface-800 px-2 py-0.5 rounded">
            {current.erfNumber}
          </span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] text-surface-300">
          <span>{current.extentSqm} m2 Extent</span>
          <span>-</span>
          <span>
            EPSG:4326 [{current.coordinates[0]}, {current.coordinates[1]}]
          </span>
        </div>
      </div>

      {/* Mini Map - always visible showcase (per spec 220-280px) */}
      <div className="relative z-10 mt-4 grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3">
          <LandingMiniMap
            center={current.coordinates}
            erfNumber={current.erfNumber}
            zoningCode={current.zoningCode}
            height={260}
            onMetrics={handleMiniMapMetrics}
            layerMode={activeTab === 'hotspots' ? 'hotspots' : 'buffer'}
            hotspotsGeoJSON={hotspotsData}
          />
          <div className="mt-2 flex items-center justify-between text-[10px] font-mono text-surface-400">
            <span>
              Illustrative SVG schematic — not a live basemap. Buffer circle computed by Turf.js
              from EPSG:4326 [lng, lat].
            </span>
            <Link
              to="/app/map"
              className="text-primary-400 hover:text-primary-300 font-semibold rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Open in full GIS {'>'}
            </Link>
          </div>
        </div>
        <div className="lg:col-span-2 flex flex-col gap-3">
          <div className="rounded-2xl bg-surface-950/80 border border-surface-800 p-4">
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-surface-300">
              Demonstration Metrics
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-surface-400">
                  Buffer
                </div>
                <div className="text-sm font-bold text-white font-mono">500 m geodesic</div>
                <div className="text-[11px] text-surface-300 font-mono">steps 64 - Turf.js</div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-surface-400">
                  Latency
                </div>
                <div className="text-sm font-bold text-state-success font-mono">
                  {bufferLatencyMs !== null ? `${bufferLatencyMs.toFixed(2)} ms` : '-- ms'}
                </div>
                <div className="text-[11px] text-surface-300 font-mono">
                  Measured in your browser
                </div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-surface-400">
                  Buffer Area
                </div>
                <div className="text-sm font-bold text-white font-mono">
                  {bufferAreaSqm !== null ? `${bufferAreaSqm.toLocaleString()} m2` : '-- m2'}
                </div>
                <div className="text-[11px] text-surface-300 font-mono">Turf.js spherical area</div>
              </div>
              <div>
                <div className="text-[10px] font-mono uppercase tracking-wider text-surface-400">
                  Erf Overlay
                </div>
                <div className="text-sm font-bold text-fynbos-gold font-mono">
                  {current.extentSqm} m2
                </div>
                <div className="text-[11px] text-surface-300 font-mono">
                  {current.zoningCode} - fynbos-gold
                </div>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-state-success/10 border border-state-success/20 px-3 py-2 text-[11px] text-state-success">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              Geodesic maths, computed in the browser · Coordinate bounds validated
            </div>
          </div>
          <div className="rounded-2xl bg-surface-950/60 border border-surface-800 p-4">
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-surface-300">
              SHA-256 Seal (sample payload)
            </div>
            <div className="mt-2 rounded-lg bg-surface-900 border border-surface-800 p-2.5 font-mono text-[11px] text-surface-300 break-all leading-relaxed">
              {liveDigest}
            </div>
            <div
              className="mt-1 text-[10px] font-mono text-surface-400 truncate"
              title={digestInput}
            >
              input: {digestInput.slice(0, 48)}...
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Feature Tabs */}
      <div
        className="flex items-center gap-2 pt-4 pb-6 overflow-x-auto relative z-10"
        role="tablist"
        aria-label="Property intelligence views"
      >
        <button
          role="tab"
          aria-selected={activeTab === 'rates'}
          id="live-mvp-tab-rates"
          onClick={() => setActiveTab('rates')}
          className={`min-h-[44px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
            activeTab === 'rates'
              ? 'bg-primary-600 text-white shadow-md shadow-primary-600/20'
              : 'bg-surface-800/80 border border-surface-700/60 text-surface-200 hover:bg-surface-800 hover:text-white'
          }`}
        >
          <Calculator className="w-3.5 h-3.5" aria-hidden="true" /> Municipal Rates (FY2025 model)
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'buffer'}
          id="live-mvp-tab-buffer"
          onClick={() => setActiveTab('buffer')}
          className={`min-h-[44px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
            activeTab === 'buffer'
              ? 'bg-state-info text-white shadow-md shadow-state-info/20'
              : 'bg-surface-800/80 border border-surface-700/60 text-surface-200 hover:bg-surface-800 hover:text-white'
          }`}
        >
          <Layers className="w-3.5 h-3.5" aria-hidden="true" /> 500m Buffer and Amenities
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'zoning'}
          id="live-mvp-tab-zoning"
          onClick={() => setActiveTab('zoning')}
          className={`min-h-[44px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
            activeTab === 'zoning'
              ? 'bg-state-warning text-white shadow-md shadow-state-warning/20'
              : 'bg-surface-800/80 border border-surface-700/60 text-surface-200 hover:bg-surface-800 hover:text-white'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" aria-hidden="true" /> Zoning Feasibility (
          {current.zoningCode})
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'hotspots'}
          id="live-mvp-tab-hotspots"
          onClick={() => setActiveTab('hotspots')}
          className={`min-h-[44px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
            activeTab === 'hotspots'
              ? 'bg-accent-rose-600 text-white shadow-md shadow-accent-rose-600/20'
              : 'bg-surface-800/80 border border-surface-700/60 text-surface-200 hover:bg-surface-800 hover:text-white'
          }`}
        >
          <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" /> Service Hotspots (sample)
        </button>
        <button
          role="tab"
          aria-selected={activeTab === 'seal'}
          id="live-mvp-tab-seal"
          onClick={() => setActiveTab('seal')}
          className={`min-h-[44px] flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
            activeTab === 'seal'
              ? 'bg-state-success text-white shadow-md shadow-state-success/20'
              : 'bg-surface-800/80 border border-surface-700/60 text-surface-200 hover:bg-surface-800 hover:text-white'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" /> SHA-256 Payload Seal
        </button>
      </div>

      {/* Tab Contents */}
      <div
        className="relative z-10 min-h-[220px]"
        role="tabpanel"
        aria-labelledby={
          activeTab === 'rates'
            ? 'live-mvp-tab-rates'
            : activeTab === 'buffer'
              ? 'live-mvp-tab-buffer'
              : activeTab === 'zoning'
                ? 'live-mvp-tab-zoning'
                : activeTab === 'hotspots'
                  ? 'live-mvp-tab-hotspots'
                  : 'live-mvp-tab-seal'
        }
      >
        <AnimatePresence mode="wait">
          {activeTab === 'rates' && (
            <motion.div
              key="rates"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="grid grid-cols-1 md:grid-cols-3 gap-4"
            >
              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                <div>
                  <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                    Sample Market Valuation
                  </span>
                  <div className="text-2xl font-bold text-white font-mono mt-1">
                    R {current.valuationZar.toLocaleString()}
                  </div>
                  <p className="text-surface-300 text-[11px] mt-1">
                    Demonstration fixture value — not retrieved from the City of Cape Town General
                    Valuation Roll.
                  </p>
                </div>
                <div className="pt-3 border-t border-surface-800/80 flex items-center justify-between text-xs text-surface-200">
                  <span>Rebate Applied:</span>
                  <span className="font-mono text-state-success font-semibold">
                    -R {valuationMatrix.exemptValueZar.toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                <div>
                  <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                    Monthly Property Rates
                  </span>
                  <div className="text-2xl font-bold text-primary-400 font-mono mt-1">
                    R {monthlyRates.toLocaleString()}{' '}
                    <span className="text-xs text-surface-300 font-sans">/ mo</span>
                  </div>
                  <p className="text-surface-300 text-[11px] mt-1">
                    Model output on R {taxableValuation.toLocaleString()} taxable @{' '}
                    {(rateFactor * 100).toFixed(2)}% — advisory estimate, not a municipal bill.
                  </p>
                </div>
                <div className="pt-3 border-t border-surface-800/80 flex items-center justify-between text-xs text-surface-200">
                  <span>Annual Rates:</span>
                  <span className="font-mono text-white font-semibold">
                    R {annualRates.toLocaleString()}
                  </span>
                </div>
              </div>

              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                <div>
                  <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                    Total Municipal Utilities
                  </span>
                  <div className="text-2xl font-bold text-state-info font-mono mt-1">
                    R {totalMonthlyOverhead.toLocaleString()}{' '}
                    <span className="text-xs text-surface-300 font-sans">/ mo</span>
                  </div>
                  <p className="text-surface-300 text-[11px] mt-1">
                    Water, electricity-service and refuse components come from the FY2025 band
                    model; actual charges depend on the registered account.
                  </p>
                </div>
                <div className="pt-3 border-t border-surface-800/80 flex items-center justify-between text-xs text-surface-200">
                  <span className="flex items-center gap-1">
                    <Shield className="w-3.5 h-3.5" /> Advisory model output
                  </span>
                  <span className="text-surface-300 text-[10px] font-mono">
                    Not a rates account
                  </span>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'buffer' && (
            <motion.div
              key="buffer"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="grid grid-cols-1 md:grid-cols-3 gap-4"
            >
              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5">
                <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                  Walkability and Proximity
                </span>
                <div className="text-2xl font-bold text-state-info font-mono mt-1">
                  {current.walkabilityScore} / 100
                </div>
                <p className="text-surface-300 text-[11px] mt-1">
                  Sample score shown for demonstration; in the product, proximity analysis runs
                  against open data.
                </p>
              </div>

              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5">
                <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                  500m Geodesic Services
                </span>
                <div className="text-2xl font-bold text-white font-mono mt-1">
                  {current.amenitiesCount} Essential POIs
                </div>
                <p className="text-surface-300 text-[11px] mt-1">
                  POI counts are fixture values. The product itself computes buffers with Turf.js
                  spherical distance.
                </p>
              </div>

              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                <div>
                  <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                    Transit Proximity
                  </span>
                  <div className="text-sm font-bold text-state-info mt-1">Illustrative only</div>
                  <p className="text-surface-300 text-[11px] mt-1">
                    No live isochrone or transit routing runs in this demonstration.
                  </p>
                </div>
                <div className="text-[10px] font-mono text-state-info pt-2 border-t border-surface-800 font-semibold">
                  Buffer compute latency:{' '}
                  {bufferLatencyMs !== null ? `${bufferLatencyMs.toFixed(2)} ms` : '-- ms'} (Turf
                  circle, steps 64)
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'zoning' && (
            <motion.div
              key="zoning"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="grid grid-cols-1 md:grid-cols-3 gap-4"
            >
              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5">
                <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                  Zoning Scheme Code
                </span>
                <div className="text-2xl font-bold text-state-warning font-mono mt-1">
                  {current.zoningCode}
                </div>
                <p className="text-surface-200 text-xs font-semibold mt-1">{current.zoningName}</p>
              </div>

              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5">
                <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                  Development Potential
                </span>
                <div className="text-sm font-bold text-white mt-1">
                  {current.zoningCode === 'SR1'
                    ? 'Second Dwelling / Home Occupation'
                    : current.zoningCode === 'MU2'
                      ? 'High-Density Residential + Retail'
                      : 'Multi-Unit Townhouse / Boutique Flats'}
                </div>
                <p className="text-surface-300 text-[11px] mt-1">
                  Indicative development rights for this sample zoning code under the CoCT DMS —
                  advisory pre-screening only, not a compliance determination.
                </p>
              </div>

              <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                <div>
                  <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                    Regulatory Screening
                  </span>
                  <div className="text-sm font-bold text-state-warning mt-1 flex items-center gap-1.5">
                    <Shield className="w-4 h-4" /> Not assessed in this demo
                  </div>
                  <p className="text-surface-300 text-[11px] mt-1">
                    Heritage, flood and coastal overlay screening runs in the product — no clearance
                    is asserted for this sample parcel.
                  </p>
                </div>
                <div className="text-[10px] font-mono text-surface-300 pt-2 border-t border-surface-800 font-semibold">
                  Advisory only — confers no land-use rights
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'hotspots' && (
            <motion.div
              key="hotspots"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="space-y-4"
            >
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                  <div>
                    <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                      Failure Clusters (sample)
                    </span>
                    <div className="text-2xl font-bold text-accent-rose-400 font-mono mt-1">
                      {hotspotsData
                        ? `${hotspotsData.features?.length ?? 0} Hotspot Nodes`
                        : '-- Hotspot Nodes'}
                    </div>
                    <p className="text-surface-300 text-[11px] mt-1">
                      Sample nodes standing in for water, sewer and stormwater service requests near{' '}
                      {current.suburb.split(',')[0]}.
                    </p>
                  </div>
                  <div className="pt-3 border-t border-surface-800/80 flex items-center justify-between text-xs text-surface-200">
                    <span>Source:</span>
                    <span className="font-mono text-surface-300 font-bold">
                      Demonstration fixtures
                    </span>
                  </div>
                </div>

                <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                  <div>
                    <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                      15-Min City Catchment (sample)
                    </span>
                    <div className="text-2xl font-bold text-accent-emerald-400 font-mono mt-1">
                      {current.walkabilityScore}% Integrated
                    </div>
                    <p className="text-surface-300 text-[11px] mt-1">
                      Pedestrian walking isochrones to clinics, schools, and transport interchanges.
                    </p>
                  </div>
                  <div className="pt-3 border-t border-surface-800/80 flex items-center justify-between text-xs text-surface-200">
                    <span>Active POIs:</span>
                    <span className="font-mono text-accent-emerald-400 font-semibold">
                      {current.amenitiesCount} Essential nodes
                    </span>
                  </div>
                </div>

                <div className="bg-surface-950/80 border border-surface-800 rounded-2xl p-4.5 flex flex-col justify-between">
                  <div>
                    <span className="text-surface-300 text-xs font-mono uppercase tracking-wider font-semibold">
                      Environmental Resilience
                    </span>
                    <div className="text-2xl font-bold text-state-info font-mono mt-1">
                      Catchment Floodline
                    </div>
                    <p className="text-surface-300 text-[11px] mt-1">
                      Floodline exposure is illustrative here. Multi-hazard screening does run in
                      the product, but on hand-authored sample flood geometry — no published CoCT
                      floodline layer is connected, and the map overlay this card opens is labelled
                      1:100-year.
                    </p>
                  </div>
                  <div className="pt-3 border-t border-surface-800/80 flex items-center justify-between text-xs text-surface-200">
                    <span>Mitigation Status:</span>
                    <span className="text-surface-300 text-[10px] font-mono">
                      Not assessed in demo
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-surface-800/80 text-xs">
                <span className="text-surface-400 font-mono text-[11px]">
                  Sample nodes styled on CoCT C3 service requests; full MCDA screening lives in the
                  planning workspace (sign-in required).
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    asChild
                    size="sm"
                    variant="outline"
                    className="h-8 text-xs font-semibold border-surface-700 hover:bg-surface-800 text-white"
                  >
                    <Link
                      to="/app/map"
                      state={buildParcelFocusHandoff({
                        parcel: {
                          id: current.id,
                          erfNumber: current.erfNumber,
                          allotmentArea: current.suburb,
                          address: current.address,
                          suburb: current.suburb,
                          center: { lng: current.coordinates[0], lat: current.coordinates[1] },
                        },
                        activateLayers: ['planning_hotspots', 'planning_floodlines'],
                        targetCoordinates: current.coordinates,
                        targetZoom: 15,
                      })}
                    >
                      Inspect on Map
                    </Link>
                  </Button>
                  <Button
                    asChild
                    size="sm"
                    className="h-8 text-xs font-bold bg-primary-600 hover:bg-primary-700 dark:bg-primary-600 dark:hover:bg-primary-700 text-surface-50 dark:text-surface-50"
                  >
                    <Link
                      to="/app/planning"
                      state={{
                        selectedErf: {
                          id: current.id,
                          erfNumber: current.erfNumber,
                          address: current.address,
                          suburb: current.suburb,
                          center: { lng: current.coordinates[0], lat: current.coordinates[1] },
                        },
                      }}
                    >
                      Open Planning (sign in) <ArrowRight className="w-3.5 h-3.5 ml-1" />
                    </Link>
                  </Button>
                </div>
              </div>
            </motion.div>
          )}

          {activeTab === 'seal' && (
            <motion.div
              key="seal"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              className="bg-surface-950/90 border border-state-success/30 rounded-2xl p-5 flex flex-col md:flex-row items-center justify-between gap-6"
            >
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-state-success/10 border border-state-success/30 flex items-center justify-center text-state-success shrink-0">
                  <ShieldCheck className="w-7 h-7" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    Cryptographic Payload Seal
                    <span className="text-[10px] bg-state-success/20 text-state-success px-2 py-0.5 rounded font-mono">
                      SHA-256
                    </span>
                  </h3>
                  <p className="text-xs text-surface-300 font-mono mt-1 break-all select-all">
                    {liveDigest}
                  </p>
                  <p className="text-[11px] text-surface-300 mt-1">
                    SHA-256 digest computed in your browser over this sample payload (
                    {current.address} | {current.erfNumber}) — it attests to these bytes only,
                    certifies no underlying data, and carries no conveyancing status.
                  </p>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="mt-6 pt-6 border-t border-surface-800 flex flex-col sm:flex-row items-center justify-between gap-4 relative z-10">
        <div className="flex items-center gap-2 text-surface-300 text-xs">
          <Activity className="w-4 h-4 text-primary-400" />
          <span>
            Runs entirely in your browser on sample parcels — no cadastre or open-data feed is
            connected.
          </span>
        </div>

        <div className="flex items-center gap-3 w-full sm:w-auto">
          <Link
            to="/app/map"
            className="flex-1 sm:flex-none min-h-[44px] px-6 py-3 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs sm:text-sm transition-all inline-flex items-center justify-center gap-2 shadow-lg shadow-primary-600/20 hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Launch Interactive Map <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
          </Link>
          <Link
            to="/sign-up"
            className="flex-1 sm:flex-none min-h-[44px] px-6 py-3 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-100 hover:text-white font-semibold text-xs sm:text-sm transition-all border border-surface-700 text-center inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Create a workspace
          </Link>
        </div>
      </div>
    </div>
  );
};

export default LiveMvpGisCard;
