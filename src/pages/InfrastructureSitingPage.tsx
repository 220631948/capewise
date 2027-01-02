/**
 * ============================================================
 * FILE: src/pages/InfrastructureSitingPage.tsx
 * PURPOSE:
 *   Public B2B infrastructure & industrial siting teaser screener
 *   (/infrastructure-siting) mounted under the guest-compatible AppRouteShell.
 *
 * RESPONSIBILITIES:
 *   - Support 5 B2B vertical entry modes: Data Centre & Power, Industrial &
 *     Freight, 5G Telecom Mast, EV Charging Hub, and Grid-Scale BESS
 *   - Validate Cape Town WGS84 [longitude, latitude] coordinates and reject
 *     [0, 0] before issuing any backend request
 *   - Call rate-limited guest teaser endpoints:
 *       GET  /api/planning/parcel/:id/industrial-scorecard?mode=teaser
 *       POST /api/infrastructure/siting-screen (mode: 'teaser')
 *   - Display banded suitability tier, DMS 2015 zoning status, and NEMA EIA /
 *     buffer flag counts while keeping substation MVA figures, spare breaker
 *     counts, and parcel-level spatial buffers locked until sign-in
 *   - Render mandatory statutory disclaimers and fail-closed Eskom unmapped-grid
 *     notices on every screen and teaser card
 *   - Convert visitors via R950 Site Siting Qualification Pack checkout,
 *     workspace sign-in, Enterprise seats (PLAN_CATALOG.enterprise), and
 *     /developers API access
 *
 * ARCHITECTURE ROLE:
 *   Public lazy-loaded page route ('/infrastructure-siting') under AppRouteShell,
 *   registered in PUBLIC_TOOL_ROUTE_TABLE and PUBLIC_TOOL_MANIFEST.
 *
 * KEY ELEMENTS:
 *   - SITING_VERTICALS, CAPE_TOWN_SITING_PRESETS
 *   - InfrastructureSitingPage
 *
 * DEPENDENCIES:
 *   - react, react-router, lucide-react
 *   - @/hooks/useRouteMeta, @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/ui/Button
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy)
 *   - @/services/planning/industrialScorecardClient (fetchIndustrialScorecardTeaser)
 *   - @/services/infrastructure/infrastructureSitingClient (fetchInfrastructureSitingTeaser)
 *   - @/services/commercial/PaymentGatewayService (SITE_SITING_QUALIFICATION_PRICE_ZAR)
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: Vertical selection, Cape Town preset or custom [lng, lat] + zoning + area
 *   Output: Redacted teaser suitability preview + B2B qualification & API CTAs
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  BatteryCharging,
  Building2,
  Cpu,
  Factory,
  FileCheck2,
  Key,
  Lock,
  MapPin,
  Radio,
  RefreshCw,
  ShieldAlert,
  Truck,
  WifiOff,
  Zap,
} from 'lucide-react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import {
  fetchIndustrialScorecardTeaser,
  type IndustrialScorecardClientDeps,
} from '@/services/planning/industrialScorecardClient';
import {
  fetchInfrastructureSitingTeaser,
  type InfrastructureSitingClientDeps,
} from '@/services/infrastructure/infrastructureSitingClient';
import { SITE_SITING_QUALIFICATION_PRICE_ZAR } from '@/services/commercial/PaymentGatewayService';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '@/utils/coordinateGuards';
import type { IndustrialScorecardTeaser } from '@/types/industrialScorecard';
import type {
  InfrastructureAssetProfile,
  InfrastructureSitingTeaser,
} from '@/types/infrastructureSiting';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

export type SitingVerticalId =
  | 'data_centre_power'
  | 'industrial_freight'
  | '5g_mast'
  | 'ev_charging_hub'
  | 'grid_scale_bess';

export interface SitingVerticalConfig {
  id: SitingVerticalId;
  label: string;
  shortLabel: string;
  mode: 'industrial' | 'infrastructure';
  assetProfile?: InfrastructureAssetProfile;
  defaultZoning: string;
  defaultAreaSqm: number;
  summary: string;
}

export const SITING_VERTICALS: readonly SitingVerticalConfig[] = [
  {
    id: 'data_centre_power',
    label: 'Data Centre & Power',
    shortLabel: 'Data Centre',
    mode: 'industrial',
    defaultZoning: 'GI2',
    defaultAreaSqm: 12000,
    summary:
      'Screen industrial zoning bulk, municipal substation supply band, and NEMA environmental trigger counts for high-load facilities.',
  },
  {
    id: 'industrial_freight',
    label: 'Industrial & Freight',
    shortLabel: 'Industrial Freight',
    mode: 'industrial',
    defaultZoning: 'GI1',
    defaultAreaSqm: 8500,
    summary:
      'Screen Cape Town industrial zoning, superlink turning adequacy, freight corridor routing availability, and NEMA flags.',
  },
  {
    id: '5g_mast',
    label: '5G Telecom Mast',
    shortLabel: '5G Mast',
    mode: 'infrastructure',
    assetProfile: '5g_mast',
    defaultZoning: 'GB1',
    defaultAreaSqm: 1200,
    summary:
      'Screen DMS 2015 mast zoning pathway, DMS Item 130 telecommunication flag counts, and sensitive-buffer summary counts.',
  },
  {
    id: 'ev_charging_hub',
    label: 'EV Charging Hub',
    shortLabel: 'EV Charging',
    mode: 'infrastructure',
    assetProfile: 'ev_charging_hub',
    defaultZoning: 'MU2',
    defaultAreaSqm: 2500,
    summary:
      'Screen service-station and mixed-use zoning permissions, municipal grid supply tier, and environmental buffer flag counts.',
  },
  {
    id: 'grid_scale_bess',
    label: 'Grid-Scale BESS',
    shortLabel: 'Grid BESS',
    mode: 'infrastructure',
    assetProfile: 'grid_scale_bess',
    defaultZoning: 'GI2',
    defaultAreaSqm: 15000,
    summary:
      'Screen utility-scale battery storage zoning status, municipal substation band, and statutory safety/environmental flag counts.',
  },
] as const;

export interface SitingLocationPreset {
  id: string;
  label: string;
  suburb: string;
  erfNumber: string;
  lng: number;
  lat: number;
  zoningCode: string;
  areaSqm: number;
}

export const CAPE_TOWN_SITING_PRESETS: readonly SitingLocationPreset[] = [
  {
    id: 'montague-gardens',
    label: 'Montague Gardens',
    suburb: 'MONTAGUE GARDENS',
    erfNumber: '1204',
    lng: 18.5162,
    lat: -33.8764,
    zoningCode: 'GI1',
    areaSqm: 9500,
  },
  {
    id: 'epping-industrial',
    label: 'Epping Industrial',
    suburb: 'EPPING INDUSTRIA',
    erfNumber: '10884',
    lng: 18.5458,
    lat: -33.9278,
    zoningCode: 'GI2',
    areaSqm: 14000,
  },
  {
    id: 'paarden-eiland',
    label: 'Paarden Eiland',
    suburb: 'PAARDEN EILAND',
    erfNumber: '17412',
    lng: 18.4742,
    lat: -33.9145,
    zoningCode: 'GI1',
    areaSqm: 6200,
  },
  {
    id: 'bellville-south',
    label: 'Bellville South Node',
    suburb: 'BELLVILLE SOUTH',
    erfNumber: '22410',
    lng: 18.6415,
    lat: -33.9221,
    zoningCode: 'GI2',
    areaSqm: 11000,
  },
  {
    id: 'atlantis-sez',
    label: 'Atlantis SEZ',
    suburb: 'ATLANTIS INDUSTRIAL',
    erfNumber: '284',
    lng: 18.4935,
    lat: -33.5912,
    zoningCode: 'GI2',
    areaSqm: 18500,
  },
] as const;

const ZONING_OPTIONS = [
  { value: 'GI1', label: 'GI1 — General Industrial 1' },
  { value: 'GI2', label: 'GI2 — General Industrial 2' },
  { value: 'RI', label: 'RI — Risk Industry' },
  { value: 'GB1', label: 'GB1 — General Business 1' },
  { value: 'GB5', label: 'GB5 — General Business 5' },
  { value: 'MU1', label: 'MU1 — Mixed Use 1' },
  { value: 'MU2', label: 'MU2 — Mixed Use 2' },
  { value: 'SR1', label: 'SR1 — Single Residential 1' },
] as const;

const STATUTORY_PRE_SCREENING_NOTICE =
  'Indicative pre-screening only. Results summarise Cape Town Development Management Scheme (DMS 2015) rules and municipal open-data indicators and do not constitute a formal zoning certificate, electrical capacity guarantee, or statutory Environmental Impact Assessment (EIA) determination.';

const ESKOM_FAIL_CLOSED_NOTICE =
  'Fail-closed Eskom supply notice: Parcels outside the City of Cape Town municipal electrical distribution boundary, or unmapped by municipal feeder polygons, are never assumed energizable and require direct Eskom application and formal engineering confirmation.';

function parseVerticalParam(raw: string | null): SitingVerticalId {
  if (
    raw === 'data_centre_power' ||
    raw === 'industrial_freight' ||
    raw === '5g_mast' ||
    raw === 'ev_charging_hub' ||
    raw === 'grid_scale_bess'
  ) {
    return raw;
  }
  return 'data_centre_power';
}

function verticalIcon(id: SitingVerticalId): React.ReactNode {
  switch (id) {
    case 'data_centre_power':
      return <Cpu className="h-4 w-4" aria-hidden="true" />;
    case 'industrial_freight':
      return <Truck className="h-4 w-4" aria-hidden="true" />;
    case '5g_mast':
      return <Radio className="h-4 w-4" aria-hidden="true" />;
    case 'ev_charging_hub':
      return <BatteryCharging className="h-4 w-4" aria-hidden="true" />;
    case 'grid_scale_bess':
      return <Zap className="h-4 w-4" aria-hidden="true" />;
  }
}

function suitabilityBadgeTone(band: string): string {
  switch (band) {
    case 'HIGH':
    case 'PREFERRED':
      return 'bg-state-success-bg text-state-success border-state-success-border';
    case 'MODERATE':
    case 'CONDITIONAL':
      return 'bg-state-warning-bg text-state-warning border-state-warning-border';
    case 'CONSTRAINED':
      return 'bg-state-error-bg text-state-error border-state-error-border';
    default:
      return 'bg-state-info-bg text-state-info border-state-info-border';
  }
}

function formatGridBand(band: string): string {
  switch (band) {
    case 'HEADROOM_MAPPED':
      return 'Municipal headroom mapped (indicative)';
    case 'CONSTRAINED':
      return 'Constrained feeder band';
    case 'ESKOM_OR_UNMAPPED':
      return 'Eskom direct supply or unmapped — fail closed';
    default:
      return 'Grid telemetry unavailable';
  }
}

type SitingTeaserState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'industrial_ready'; teaser: IndustrialScorecardTeaser }
  | { kind: 'infrastructure_ready'; teaser: InfrastructureSitingTeaser }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

export interface InfrastructureSitingPageProps {
  industrialClientDeps?: Omit<IndustrialScorecardClientDeps, 'getToken'>;
  sitingClientDeps?: Omit<InfrastructureSitingClientDeps, 'getToken'>;
}

export const InfrastructureSitingPage: React.FC<InfrastructureSitingPageProps> = ({
  industrialClientDeps,
  sitingClientDeps,
}) => {
  useRouteMeta({
    title: 'Cape Town Industrial & Infrastructure Siting Screener — CapeWise GIS',
    description:
      'Screen Cape Town parcels for Data Centres, Industrial Freight, 5G Masts, EV Charging Hubs, and Grid-Scale BESS with banded suitability tiers, DMS 2015 zoning, and NEMA trigger counts.',
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const user = useOptionalAuth()?.user ?? null;

  const initialVertical = parseVerticalParam(searchParams.get('vertical'));
  const defaultPreset = CAPE_TOWN_SITING_PRESETS[0];

  const [verticalId, setVerticalId] = useState<SitingVerticalId>(initialVertical);
  const [selectedPresetId, setSelectedPresetId] = useState<string>(defaultPreset.id);
  const [lngInput, setLngInput] = useState<string>(
    searchParams.get('lng')?.trim() || String(defaultPreset.lng),
  );
  const [latInput, setLatInput] = useState<string>(
    searchParams.get('lat')?.trim() || String(defaultPreset.lat),
  );
  const [zoningCode, setZoningCode] = useState<string>(
    searchParams.get('zoning')?.trim().toUpperCase() || defaultPreset.zoningCode,
  );
  const [areaSqmInput, setAreaSqmInput] = useState<string>(
    searchParams.get('areaSqm')?.trim() || String(defaultPreset.areaSqm),
  );
  const [suburbInput, setSuburbInput] = useState<string>(defaultPreset.suburb);
  const [erfInput, setErfInput] = useState<string>(defaultPreset.erfNumber);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [state, setState] = useState<SitingTeaserState>({ kind: 'idle' });
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const activeVertical = useMemo(
    () => SITING_VERTICALS.find((v) => v.id === verticalId) ?? SITING_VERTICALS[0],
    [verticalId],
  );

  const enterprisePlan = PLAN_CATALOG.enterprise;

  const runScreening = useCallback(
    async (params: {
      vertical: SitingVerticalConfig;
      lng: number;
      lat: number;
      zoning: string;
      areaSqm: number | null;
      erf: string;
      suburb: string;
    }) => {
      const validCoords = extractValidLngLat(
        [params.lng, params.lat],
        NULL_ISLAND_EPSILON_1E4,
      );
      if (!validCoords) {
        setValidationError(
          'Enter valid Cape Town WGS84 coordinates in [longitude, latitude] order. Origin [0, 0] is rejected.',
        );
        return;
      }
      setValidationError(null);
      setState({ kind: 'loading' });

      if (params.vertical.mode === 'industrial') {
        const parcelId = params.erf
          ? `ERF-${params.erf}`
          : `SITE-${validCoords[0].toFixed(4)}-${validCoords[1].toFixed(4)}`;
        const outcome = await fetchIndustrialScorecardTeaser(
          {
            parcelId,
            sg26: null,
            center: validCoords,
            zoningCode: params.zoning || null,
            areaSqm: params.areaSqm,
          },
          industrialClientDeps,
        );
        if (outcome.kind === 'ok') {
          setState({ kind: 'industrial_ready', teaser: outcome.result });
        } else if (outcome.kind === 'offline') {
          setState({ kind: 'offline' });
        } else {
          setState({ kind: 'error', message: outcome.message });
        }
        return;
      }

      const profile: InfrastructureAssetProfile =
        params.vertical.assetProfile ?? '5g_mast';
      const outcome = await fetchInfrastructureSitingTeaser(
        {
          sg26: null,
          center: validCoords,
          zoningCode: params.zoning || null,
          erfAreaSqm: params.areaSqm,
        },
        profile,
        sitingClientDeps,
      );
      if (outcome.kind === 'ok') {
        setState({ kind: 'infrastructure_ready', teaser: outcome.result });
      } else if (outcome.kind === 'offline') {
        setState({ kind: 'offline' });
      } else {
        setState({ kind: 'error', message: outcome.message });
      }
    },
    [industrialClientDeps, sitingClientDeps],
  );

  // Sync URL ?vertical= param when user switches vertical tab
  const handleSelectVertical = (next: SitingVerticalConfig) => {
    setVerticalId(next.id);
    setZoningCode(next.defaultZoning);
    setAreaSqmInput(String(next.defaultAreaSqm));
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('vertical', next.id);
    setSearchParams(nextParams, { replace: true });
  };

  const handleSelectPreset = (preset: SitingLocationPreset) => {
    setSelectedPresetId(preset.id);
    setLngInput(String(preset.lng));
    setLatInput(String(preset.lat));
    setZoningCode(preset.zoningCode);
    setAreaSqmInput(String(preset.areaSqm));
    setSuburbInput(preset.suburb);
    setErfInput(preset.erfNumber);
    setValidationError(null);
  };

  const handleSubmit = (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const lng = Number(lngInput.trim());
    const lat = Number(latInput.trim());
    const parsedArea = Number(areaSqmInput.trim());
    const areaSqm = Number.isFinite(parsedArea) && parsedArea > 0 ? parsedArea : null;
    void runScreening({
      vertical: activeVertical,
      lng,
      lat,
      zoning: zoningCode.trim().toUpperCase(),
      areaSqm,
      erf: erfInput.trim(),
      suburb: suburbInput.trim(),
    });
  };

  // Run initial teaser preview on mount so visitors immediately see a live banded result
  useEffect(() => {
    const lng = Number(lngInput.trim());
    const lat = Number(latInput.trim());
    const parsedArea = Number(areaSqmInput.trim());
    const areaSqm = Number.isFinite(parsedArea) && parsedArea > 0 ? parsedArea : null;
    void runScreening({
      vertical: activeVertical,
      lng,
      lat,
      zoning: zoningCode.trim().toUpperCase(),
      areaSqm,
      erf: erfInput.trim(),
      suburb: suburbInput.trim(),
    });
    // Only auto-run when verticalId changes or on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [verticalId]);

  const enterpriseHref = user ? '/app/settings?tab=billing' : '/sign-up?plan=enterprise';

  return (
    <div className="min-h-full bg-canvas text-fg-primary">
      {/* Hero Banner */}
      <section className="border-b border-border-subtle bg-elevated/40">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-10 space-y-5">
          <div className="inline-flex flex-wrap items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
            <Factory className="h-3.5 w-3.5" aria-hidden="true" />
            <span>B2B Infrastructure &amp; Industrial Siting</span>
            <span aria-hidden="true">·</span>
            <span>Public Teaser Screener</span>
          </div>

          <div className="max-w-3xl space-y-2.5">
            <h1 className="font-display font-bold text-2xl sm:text-4xl tracking-tight text-fg-primary leading-tight">
              Screen Cape Town Sites for Power, Freight, 5G, EV &amp; BESS
            </h1>
            <p className="text-sm sm:text-base text-fg-secondary leading-relaxed">
              Run an instant, rate-limited pre-screen across five Cape Town infrastructure verticals.
              Inspect banded suitability tiers, DMS 2015 zoning pathways, and NEMA environmental flag
              counts before signing in or ordering a formal qualification pack.
            </p>
          </div>

          {/* 5 B2B Vertical Entry Tabs */}
          <div
            className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 pt-1"
            role="tablist"
            aria-label="Infrastructure siting verticals"
          >
            {SITING_VERTICALS.map((vertical) => {
              const active = vertical.id === activeVertical.id;
              return (
                <button
                  key={vertical.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectVertical(vertical)}
                  className={`min-h-[44px] flex items-center gap-2 rounded-xl border px-3 py-2.5 text-left text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    active
                      ? 'border-primary-500 bg-primary-500/15 text-primary-400'
                      : 'border-border-control bg-elevated text-fg-secondary hover:text-fg-primary hover:bg-muted/60'
                  }`}
                >
                  {verticalIcon(vertical.id)}
                  <span className="truncate">{vertical.label}</span>
                </button>
              );
            })}
          </div>
          <p className="text-xs text-fg-secondary">{activeVertical.summary}</p>
        </div>
      </section>

      {/* Main Content Grid */}
      <section className="max-w-6xl mx-auto px-4 sm:px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column: Site Controls */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-2xl border border-border-default bg-elevated p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="font-display font-bold text-base text-fg-primary">
                Select a Cape Town Industrial Node or Coordinates
              </h2>
              <p className="text-xs text-fg-secondary">
                Choose a Cape Town preset or enter WGS84 <code className="font-mono">[longitude, latitude]</code>{' '}
                coordinates. Origin <code className="font-mono">[0, 0]</code> is rejected.
              </p>
            </div>

            {/* Node Presets */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Cape Town industrial presets">
              {CAPE_TOWN_SITING_PRESETS.map((preset) => {
                const active = selectedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'border-primary-500 bg-primary-500/15 text-primary-400'
                        : 'border-border-control bg-canvas text-fg-secondary hover:text-fg-primary'
                    }`}
                  >
                    <MapPin className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>{preset.label}</span>
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleSubmit} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="siting-lng"
                    className="block text-xs font-semibold text-fg-secondary mb-1"
                  >
                    Longitude (E)
                  </label>
                  <input
                    id="siting-lng"
                    type="text"
                    inputMode="decimal"
                    value={lngInput}
                    onChange={(e) => {
                      setLngInput(e.target.value);
                      setSelectedPresetId('custom');
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="siting-lat"
                    className="block text-xs font-semibold text-fg-secondary mb-1"
                  >
                    Latitude (S)
                  </label>
                  <input
                    id="siting-lat"
                    type="text"
                    inputMode="decimal"
                    value={latInput}
                    onChange={(e) => {
                      setLatInput(e.target.value);
                      setSelectedPresetId('custom');
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="siting-zoning"
                    className="block text-xs font-semibold text-fg-secondary mb-1"
                  >
                    DMS 2015 Zoning
                  </label>
                  <select
                    id="siting-zoning"
                    value={zoningCode}
                    onChange={(e) => setZoningCode(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-xs text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {ZONING_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="siting-area"
                    className="block text-xs font-semibold text-fg-secondary mb-1"
                  >
                    Parcel Extent (m²)
                  </label>
                  <input
                    id="siting-area"
                    type="number"
                    min={100}
                    max={5000000}
                    value={areaSqmInput}
                    onChange={(e) => setAreaSqmInput(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-border-control bg-canvas px-3 py-2 text-xs font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>
              </div>

              {validationError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-state-error-border bg-state-error-bg p-3 text-xs text-state-error"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{validationError}</span>
                </div>
              )}

              <Button
                type="submit"
                variant="primary"
                size="default"
                className="w-full min-h-[44px]"
                disabled={state.kind === 'loading'}
              >
                {state.kind === 'loading' ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                    <span>Screening {activeVertical.shortLabel}…</span>
                  </>
                ) : (
                  <>
                    <span>Run {activeVertical.shortLabel} Teaser Screen</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </>
                )}
              </Button>
            </form>
          </div>

          {/* Mandatory Statutory & Eskom Fail-Closed Notices */}
          <div className="rounded-2xl border border-state-warning-border bg-state-warning-bg/60 p-4 space-y-2.5 text-xs text-fg-secondary">
            <div className="flex items-center gap-2 font-semibold text-state-warning">
              <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Statutory &amp; Fail-Closed Grid Notices</span>
            </div>
            <p className="leading-relaxed">{STATUTORY_PRE_SCREENING_NOTICE}</p>
            <p className="leading-relaxed font-medium text-fg-primary">{ESKOM_FAIL_CLOSED_NOTICE}</p>
          </div>
        </div>

        {/* Right Column: Redacted Teaser Result + B2B Conversion Funnel */}
        <div className="lg:col-span-7 space-y-5">
          {state.kind === 'loading' && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-2xl border border-border-default bg-elevated p-8 flex flex-col items-center justify-center text-center gap-3"
            >
              <RefreshCw className="h-6 w-6 animate-spin text-primary-400" aria-hidden="true" />
              <div className="text-sm font-semibold text-fg-primary">
                Evaluating {activeVertical.label} suitability…
              </div>
              <p className="text-xs text-fg-secondary max-w-md">
                Checking Cape Town DMS 2015 zoning schedule, municipal supply band, and NEMA trigger counts.
              </p>
            </div>
          )}

          {state.kind === 'offline' && (
            <div
              role="alert"
              className="rounded-2xl border border-state-warning-border bg-state-warning-bg p-6 flex items-start gap-3 text-xs text-fg-secondary"
            >
              <WifiOff className="h-5 w-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <div className="font-semibold text-fg-primary">
                  Siting service unreachable right now
                </div>
                <p>Check your connection and retry the teaser screen in a moment.</p>
              </div>
            </div>
          )}

          {state.kind === 'error' && (
            <div
              role="alert"
              className="rounded-2xl border border-state-error-border bg-state-error-bg p-6 flex items-start gap-3 text-xs text-state-error"
            >
              <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <div className="font-semibold">Screening request could not be completed</div>
                <p>{state.message}</p>
              </div>
            </div>
          )}

          {state.kind === 'industrial_ready' && (
            <div
              data-testid="industrial-teaser-result"
              className="rounded-2xl border border-border-default bg-elevated p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
                <div className="space-y-1">
                  <div className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    {activeVertical.label} · Guest Teaser Preview
                  </div>
                  <h2 className="font-display font-bold text-xl text-fg-primary">
                    {state.teaser.zoning.resolvedCode} — {state.teaser.zoning.zoneName}
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-mono font-bold uppercase ${suitabilityBadgeTone(
                    state.teaser.suitabilityBand,
                  )}`}
                >
                  Suitability: {state.teaser.suitabilityBand}
                </span>
              </div>

              {/* Public Banded Summary Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-fg-secondary">
                    DMS 2015 Zoning
                  </div>
                  <div className="text-sm font-bold text-fg-primary">
                    {state.teaser.zoning.isIndustrialZone ? 'Industrial Permitted' : 'Non-Industrial / Rezoning'}
                  </div>
                  <div className="text-[11px] text-fg-secondary">
                    Coverage {state.teaser.zoning.maxCoverage} · FAR {state.teaser.zoning.far}
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-fg-secondary">
                    Electrical Supply Band
                  </div>
                  <div className="text-sm font-bold text-fg-primary">
                    {formatGridBand(state.teaser.grid.gridBand)}
                  </div>
                  <div className="text-[11px] text-fg-secondary">
                    {state.teaser.grid.primarySubstationName
                      ? `Nearest node: ${state.teaser.grid.primarySubstationName}`
                      : 'Unmapped municipal node'}
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-fg-secondary">
                    NEMA EIA Trigger Counts
                  </div>
                  <div className="text-sm font-bold text-fg-primary">
                    {state.teaser.eiaSummary.requiredCount} required · {state.teaser.eiaSummary.advisoryCount} advisory
                  </div>
                  <div className="text-[11px] text-fg-secondary">
                    {state.teaser.eiaSummary.totalFlags} triggers screened · {state.teaser.freight.destinationCount} freight nodes
                  </div>
                </div>
              </div>

              {/* Locked Full Telemetry Panel */}
              <div className="rounded-xl border border-border-control bg-muted/40 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-fg-primary">
                  <Lock className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                  <span>Full Substation &amp; Spatial Buffer Telemetry Withheld in Guest Preview</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-lg border border-border-subtle bg-canvas/80 p-2.5">
                    <div className="text-[11px] text-fg-secondary">Substation Installed / Firm MVA</div>
                    <div className="font-mono font-semibold text-fg-tertiary mt-0.5">
                      Locked · Sign in to view
                    </div>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-canvas/80 p-2.5">
                    <div className="text-[11px] text-fg-secondary">Spare Feeder Breakers</div>
                    <div className="font-mono font-semibold text-fg-tertiary mt-0.5">
                      Locked · Sign in to view
                    </div>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-canvas/80 p-2.5">
                    <div className="text-[11px] text-fg-secondary">Freight Matrix &amp; Spatial Buffers</div>
                    <div className="font-mono font-semibold text-fg-tertiary mt-0.5">
                      Locked · Sign in to view
                    </div>
                  </div>
                </div>
              </div>

              {/* Teaser Statutory Disclaimers */}
              <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1.5 text-[11px] text-fg-secondary">
                <p>{state.teaser.statutoryNotices.gridCapacityNotice}</p>
                <p>{state.teaser.statutoryNotices.eskomDirectSupplyNotice}</p>
                <p>{state.teaser.statutoryNotices.nemaEiaSignOffNotice}</p>
              </div>
            </div>
          )}

          {state.kind === 'infrastructure_ready' && (
            <div
              data-testid="infrastructure-teaser-result"
              className="rounded-2xl border border-border-default bg-elevated p-6 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
                <div className="space-y-1">
                  <div className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
                    {state.teaser.profileLabel} · Guest Teaser Preview
                  </div>
                  <h2 className="font-display font-bold text-xl text-fg-primary">
                    {state.teaser.statutory.zoneCode} — {state.teaser.statutory.zoneName}
                  </h2>
                </div>
                <span
                  className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-mono font-bold uppercase ${suitabilityBadgeTone(
                    state.teaser.suitabilityBand,
                  )}`}
                >
                  Suitability: {state.teaser.suitabilityBand}
                </span>
              </div>

              {/* Public Banded Summary Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-fg-secondary">
                    DMS 2015 Zoning Status
                  </div>
                  <div className="text-sm font-bold text-fg-primary capitalize">
                    {state.teaser.statutory.regulatoryStatus.replace(/_/g, ' ')}
                  </div>
                  <div className="text-[11px] text-fg-secondary">
                    {state.teaser.statutory.statutoryUseName}
                    {state.teaser.statutory.dmsItem130Applicable
                      ? ` · ${state.teaser.statutory.dmsItem130FlagCount} Item 130 flags`
                      : ''}
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-fg-secondary">
                    Electrical Supply Band
                  </div>
                  <div className="text-sm font-bold text-fg-primary">
                    {formatGridBand(state.teaser.substationSummary.gridBand)}
                  </div>
                  <div className="text-[11px] text-fg-secondary">
                    {state.teaser.substationSummary.primarySubstationName
                      ? `Nearest node: ${state.teaser.substationSummary.primarySubstationName}`
                      : 'Unmapped municipal node'}
                  </div>
                </div>

                <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1">
                  <div className="text-[11px] uppercase tracking-wider text-fg-secondary">
                    Buffer &amp; EIA Flag Counts
                  </div>
                  <div className="text-sm font-bold text-fg-primary">
                    {state.teaser.bufferSummary.flaggedLayerCount} flagged ·{' '}
                    {state.teaser.bufferSummary.clearLayerCount} clear
                  </div>
                  <div className="text-[11px] text-fg-secondary">
                    {state.teaser.bufferSummary.checkedLayerCount} environmental &amp; safety buffers checked
                  </div>
                </div>
              </div>

              {/* Locked Full Telemetry Panel */}
              <div className="rounded-xl border border-border-control bg-muted/40 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-fg-primary">
                  <Lock className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
                  <span>Full Substation MVA, Spare Breakers &amp; Parcel-Level Buffers Withheld</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="rounded-lg border border-border-subtle bg-canvas/80 p-2.5">
                    <div className="text-[11px] text-fg-secondary">Installed / Firm MVA</div>
                    <div className="font-mono font-semibold text-fg-tertiary mt-0.5">
                      Locked · Sign in to view
                    </div>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-canvas/80 p-2.5">
                    <div className="text-[11px] text-fg-secondary">Spare Breaker Count</div>
                    <div className="font-mono font-semibold text-fg-tertiary mt-0.5">
                      Locked · Sign in to view
                    </div>
                  </div>
                  <div className="rounded-lg border border-border-subtle bg-canvas/80 p-2.5">
                    <div className="text-[11px] text-fg-secondary">Parcel-Level Buffer Distances</div>
                    <div className="font-mono font-semibold text-fg-tertiary mt-0.5">
                      Locked · Sign in to view
                    </div>
                  </div>
                </div>
              </div>

              {/* Teaser Statutory Disclaimers */}
              <div className="rounded-xl border border-border-subtle bg-canvas p-3.5 space-y-1.5 text-[11px] text-fg-secondary">
                <p>{state.teaser.notices.statutoryDisclaimer}</p>
                <p>{state.teaser.notices.gridCapacityNotice}</p>
                <p>{state.teaser.notices.gridSupplyNote}</p>
              </div>
            </div>
          )}

          {/* B2B Conversion & Monetization Card */}
          <div className="rounded-2xl border border-primary-500/30 bg-elevated p-6 space-y-4">
            <div className="space-y-1">
              <div className="text-xs font-mono font-bold uppercase tracking-wider text-primary-400">
                Unlock Full Engineering &amp; Portfolio Workflows
              </div>
              <h2 className="font-display font-bold text-lg text-fg-primary">
                Order a Site Siting Qualification Pack or Upgrade Your Team
              </h2>
              <p className="text-xs text-fg-secondary leading-relaxed">
                Move from indicative screening to full substation MVA figures, spare breaker counts,
                parcel-level environmental buffers, and programmatic MCP automation.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCheckoutOpen(true)}
                className="min-h-[48px] flex items-center justify-between gap-2 rounded-xl bg-primary-fill px-4 py-3 text-left text-xs font-bold text-fg-on-primary transition-opacity hover:opacity-90 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span className="flex items-center gap-2">
                  <FileCheck2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Order Site Siting Qualification Pack (R{SITE_SITING_QUALIFICATION_PRICE_ZAR})
                  </span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </button>

              <Link
                to={user ? '/app/map' : '/sign-in?redirect=%2Finfrastructure-siting'}
                className="min-h-[48px] flex items-center justify-between gap-2 rounded-xl border border-border-control bg-canvas px-4 py-3 text-xs font-semibold text-fg-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span className="flex items-center gap-2">
                  <Building2 className="h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
                  <span>
                    {user ? 'Open Full Parcel Inspector' : 'Sign in to Unlock Full MVA & Buffers'}
                  </span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>

              <Link
                to={enterpriseHref}
                className="min-h-[48px] flex items-center justify-between gap-2 rounded-xl border border-border-control bg-canvas px-4 py-3 text-xs font-semibold text-fg-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span className="flex items-center gap-2">
                  <Zap className="h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
                  <span>
                    Enterprise Seats · R{enterprisePlan.monthlyPriceZar.toLocaleString('en-ZA')}/mo (
                    {enterprisePlan.maxUsers} seats ·{' '}
                    {enterprisePlan.mcpMonthlyQuota.toLocaleString('en-ZA')} MCP calls)
                  </span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>

              <Link
                to="/developers"
                className="min-h-[48px] flex items-center justify-between gap-2 rounded-xl border border-border-control bg-canvas px-4 py-3 text-xs font-semibold text-fg-primary transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span className="flex items-center gap-2">
                  <Key className="h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
                  <span>Request cw_live_* API Access on /developers</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Lazy Commercial Checkout Modal preselected to SITE_SITING_QUALIFICATION (R950) */}
      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber={erfInput || undefined}
            suburb={suburbInput || undefined}
            initialProfile="SITE_SITING_QUALIFICATION"
          />
        </Suspense>
      )}
    </div>
  );
};
