/**
 * ============================================================
 * FILE: src/components/planning/SiteAssemblyCalculatorPanel.tsx
 * PURPOSE:
 *   Interactive public City of Cape Town multi-erf site assembly and
 *   consolidation yield calculator. Runs ConsolidationYieldService.evaluateYield
 *   purely client-side for 2 to 4 user-entered erven, displays DMS 2015
 *   Item 21/22 bulk uplift and the 1,000m² rezoning ladder teaser, and
 *   presents locked B2B verification cards alongside R450 Tier 2 dossier
 *   and Pro/Team/Enterprise workspace conversion CTAs.
 *
 * RESPONSIBILITIES:
 *   - Manage 2..4 erf inputs (area, base zoning), shared internal boundary
 *     length (m), and optional existing built floor space override (m²)
 *   - Sync calculator state to URL query parameters via onStateChange
 *   - Compute indicative consolidation results client-side via
 *     evaluatePublicSiteAssembly (ConsolidationYieldService.evaluateYield)
 *   - Render unlocked public metrics (combined area, baseline vs consolidated
 *     GFA, net uplift, Item 22 setback expansion, dwelling unit lift,
 *     BuiltBulkProvenance advisories, 1,000m² rezoning ladder teaser, and
 *     MPBL Item 139 Development Charges statutory advisory)
 *   - Render locked B2B panels (Rook contiguity & 50 mm sliver check,
 *     servitude/title deed checks, full per-parcel rezoning breakdown,
 *     cryptographically sealed feasibility packs)
 *   - Provide high-contrast conversion CTAs to R450 TIER_2_FEASIBILITY
 *     checkout (lazy-loaded CommercialSnapshotCheckoutModal), /app/map, and
 *     Pro (R299/mo), Team (R660/mo), and Enterprise (R1,990/mo) workspaces
 *
 * ARCHITECTURE ROLE:
 *   Shared editorial calculator panel mounted inside SiteAssemblyCalculatorPage
 *   (/site-assembly).
 *
 * KEY ELEMENTS:
 *   - SiteAssemblyCalculatorPanel (exported React.FC)
 *   - SiteAssemblyCalculatorPanelProps (interface)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/utils/siteAssemblyCalculatorUrl
 *   - @/utils/siteAssemblyCalculatorAdapter
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, SAMPLE_SEA_POINT_PDF_HREF, getPopiaWarrantyNotice)
 *   - @/components/commercial/CommercialSnapshotCheckoutModal (lazy-loaded)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *
 * DATA FLOW:
 *   Input: initialState (parsed from URL query params) + onStateChange callback
 *   Output: Instant client-side consolidation yield results, URL sync, and
 *           lazy Tier 2 checkout modal / workspace sign-up links
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for public /site-assembly consolidation calculator launch.
 *
 * AI AGENT NOTES:
 *   - Keep surface-950 out of this component (reserved for .public-editorial pages).
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to preserve chunk boundaries.
 *   - Never display fabricated Rand tariff amounts for MPBL Item 139 DCs
 *     (ANNEXURE6_FIXED_UTILITIES_VERIFIED=false).
 *   - Keep indicative contiguity disclaimers and WD_STAT_01_NO_PI_CLEARED-compliant
 *     POPIA notice prominently visible.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Copy,
  FileDown,
  FileText,
  Info,
  Layers,
  Lock,
  MapPin,
  Maximize2,
  Plus,
  Ruler,
  Shield,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  SITE_ASSEMBLY_ALLOWED_ZONES,
  MIN_SITE_ASSEMBLY_PARCELS,
  MAX_SITE_ASSEMBLY_PARCELS,
  DEFAULT_SITE_ASSEMBLY_PARCELS,
  DEFAULT_SHARED_BOUNDARY_METERS,
  buildSiteAssemblyPath,
  type SiteAssemblyCalculatorState,
  type SiteAssemblyParcelDraft,
  type SiteAssemblyZoneCode,
} from '@/utils/siteAssemblyCalculatorUrl';
import { evaluatePublicSiteAssembly } from '@/utils/siteAssemblyCalculatorAdapter';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  DOSSIER_TIERS,
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { useOptionalAuth } from '@/contexts/AuthContext';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface SiteAssemblyCalculatorPanelProps {
  initialState?: SiteAssemblyCalculatorState;
  onStateChange?: (state: SiteAssemblyCalculatorState) => void;
}

const ZONE_LABELS: Readonly<Record<SiteAssemblyZoneCode, string>> = {
  SR1: 'SR1 — Single Residential 1',
  SR2: 'SR2 — Single Residential 2',
  GR1: 'GR1 — General Residential 1',
  GR2: 'GR2 — General Residential 2',
  GR4: 'GR4 — General Residential 4',
  GB1: 'GB1 — General Business 1',
  MU1: 'MU1 — Mixed Use 1',
};

const ENGINEERING_SECTOR_LABELS: Readonly<Record<string, { label: string; detail: string }>> = {
  BULK_POTABLE_WATER: {
    label: 'Bulk potable water',
    detail: 'Municipal water reticulation and bulk supply capacity',
  },
  SEWERAGE_CONVEYANCE_AND_TREATMENT: {
    label: 'Sewerage conveyance & treatment',
    detail: 'Wastewater conveyance mains and treatment works load',
  },
  ROADS_TRANSPORT_INFRASTRUCTURE: {
    label: 'Roads & transport infrastructure',
    detail: 'Street network and public transport trip generation',
  },
  STORMWATER_MANAGEMENT: {
    label: 'Stormwater management',
    detail: 'Impervious surface runoff and municipal drainage upgrades',
  },
  ELECTRICAL_GRID_CAPACITY: {
    label: 'Electrical grid capacity',
    detail: 'Municipal electricity distribution network capacity',
  },
};

const PROVENANCE_COPY: Readonly<
  Record<
    'PROVENANCE_GIS_POLYGON' | 'PROVENANCE_USER_OVERRIDE' | 'PROVENANCE_ASSUMED_VACANT',
    { label: string; detail: string; toneClass: string }
  >
> = {
  PROVENANCE_USER_OVERRIDE: {
    label: 'User Built-Bulk Override',
    detail: 'Headroom reflects your entered existing floor space.',
    toneClass: 'border-state-info/40 bg-state-info/10 text-state-info',
  },
  PROVENANCE_GIS_POLYGON: {
    label: 'GIS Footprint Derived',
    detail: 'Headroom reflects measured building footprint polygons.',
    toneClass: 'border-state-success/40 bg-state-success/10 text-state-success',
  },
  PROVENANCE_ASSUMED_VACANT: {
    label: 'Assumed Vacant (Fail-Closed)',
    detail: 'No existing built floor space entered; verify on-site structures.',
    toneClass: 'border-state-warning/40 bg-state-warning/10 text-state-warning',
  },
};

interface ScenarioPreset {
  id: string;
  label: string;
  state: SiteAssemblyCalculatorState;
}

const SCENARIO_PRESETS: readonly ScenarioPreset[] = [
  {
    id: 'sr1-pair',
    label: '2 × 550 m² SR1 (1,100 m²)',
    state: {
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1', areaSqm: 550 },
        { id: 'erf-2', zoningCode: 'SR1', areaSqm: 550 },
      ],
      sharedBoundaryMeters: 25,
      existingBuiltGfaSqm: null,
    },
  },
  {
    id: 'split-zoned-3',
    label: '3-Erf Split-Zoned (SR1 + GR2)',
    state: {
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1', areaSqm: 500 },
        { id: 'erf-2', zoningCode: 'SR1', areaSqm: 500 },
        { id: 'erf-3', zoningCode: 'GR2', areaSqm: 600 },
      ],
      sharedBoundaryMeters: 48,
      existingBuiltGfaSqm: 420,
    },
  },
  {
    id: 'mixed-4-erf',
    label: '4-Erf Assemblage (2,200 m²)',
    state: {
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1', areaSqm: 550 },
        { id: 'erf-2', zoningCode: 'SR1', areaSqm: 550 },
        { id: 'erf-3', zoningCode: 'SR1', areaSqm: 550 },
        { id: 'erf-4', zoningCode: 'SR1', areaSqm: 550 },
      ],
      sharedBoundaryMeters: 75,
      existingBuiltGfaSqm: 680,
    },
  },
];

const LOCKED_B2B_CAPABILITIES = [
  {
    id: 'rook-contiguity',
    title: 'Cadastral Rook Contiguity & 50 mm Sliver Verification',
    badge: 'Spatial Engine',
    description:
      'Server-side SG26 polygon topology verification up to 20 parcels, healing survey slivers up to 50 mm and rejecting invalid diagonal corner touches.',
  },
  {
    id: 'servitude-title-deed',
    title: 'Servitude, Title Deed & Restrictive Condition Checks',
    badge: 'Conveyancing & MPBL',
    description:
      'Flags municipal servitude clearances and restrictive title-deed conditions requiring removal or amendment under MPBL Sections 42(g)-(h) and 47-48.',
  },
  {
    id: 'rezoning-breakdown',
    title: 'Full Per-Parcel Rezoning Application Breakdown',
    badge: 'MPBL Section 42(a)',
    description:
      'Parcel-by-parcel submission checklists, overlay hard-blocker screening (heritage, flood, coastal), and Section 42 departure delta schedules.',
  },
  {
    id: 'sealed-pack',
    title: 'Cryptographically Sealed Feasibility Pack',
    badge: 'Publicly Verifiable',
    description:
      'Downloadable investor-grade PDF feasibility dossier sealed with a SHA-256 verification code independently verifiable at /verify/:sealId.',
  },
] as const;

function formatSqm(value: number): string {
  return `${Math.round(value).toLocaleString('en-ZA')} m²`;
}

function formatSignedSqm(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toLocaleString('en-ZA')} m²`;
}

function formatSignedPercent(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  const sign = rounded > 0 ? '+' : '';
  return `${sign}${rounded.toFixed(1)}%`;
}

export const SiteAssemblyCalculatorPanel: React.FC<SiteAssemblyCalculatorPanelProps> = ({
  initialState,
  onStateChange,
}) => {
  const auth = useOptionalAuth();
  const isSignedIn = Boolean(auth?.user);

  const [parcels, setParcels] = useState<SiteAssemblyParcelDraft[]>(() =>
    (initialState?.parcels ?? DEFAULT_SITE_ASSEMBLY_PARCELS).map((p, idx) => ({
      id: p.id || `erf-${idx + 1}`,
      zoningCode: p.zoningCode,
      areaSqm: p.areaSqm,
    }))
  );
  const [areaInputs, setAreaInputs] = useState<Record<string, string>>(() => {
    const initial = initialState?.parcels ?? DEFAULT_SITE_ASSEMBLY_PARCELS;
    const map: Record<string, string> = {};
    initial.forEach((p, idx) => {
      map[p.id || `erf-${idx + 1}`] = String(p.areaSqm);
    });
    return map;
  });
  const [sharedBoundaryInput, setSharedBoundaryInput] = useState<string>(() =>
    String(initialState?.sharedBoundaryMeters ?? DEFAULT_SHARED_BOUNDARY_METERS)
  );
  const [builtGfaInput, setBuiltGfaInput] = useState<string>(() =>
    initialState?.existingBuiltGfaSqm !== null && initialState?.existingBuiltGfaSqm !== undefined
      ? String(initialState.existingBuiltGfaSqm)
      : ''
  );

  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle');
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const parsedSharedBoundary = useMemo(() => {
    const trimmed = sharedBoundaryInput.trim();
    if (!trimmed) return 0;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? Math.min(5000, Math.round(n * 10) / 10) : 0;
  }, [sharedBoundaryInput]);

  const parsedBuiltGfa = useMemo(() => {
    const trimmed = builtGfaInput.trim();
    if (!trimmed) return null;
    const n = Number(trimmed);
    return Number.isFinite(n) && n >= 0 ? Math.min(1_000_000, Math.round(n)) : null;
  }, [builtGfaInput]);

  const currentState: SiteAssemblyCalculatorState = useMemo(
    () => ({
      parcels,
      sharedBoundaryMeters: parsedSharedBoundary,
      existingBuiltGfaSqm: parsedBuiltGfa,
    }),
    [parcels, parsedSharedBoundary, parsedBuiltGfa]
  );

  useEffect(() => {
    onStateChange?.(currentState);
  }, [currentState, onStateChange]);

  const evaluation = useMemo(() => {
    const hasAllValidAreas =
      parcels.length >= MIN_SITE_ASSEMBLY_PARCELS &&
      parcels.every((p) => Number.isFinite(p.areaSqm) && p.areaSqm > 0);
    if (!hasAllValidAreas) return null;
    return evaluatePublicSiteAssembly({
      parcels,
      sharedBoundaryMeters: parsedSharedBoundary,
      existingBuiltGfaSqm: parsedBuiltGfa,
    });
  }, [parcels, parsedSharedBoundary, parsedBuiltGfa]);

  const handleZoneChange = useCallback((parcelId: string, nextZone: SiteAssemblyZoneCode) => {
    setParcels((prev) =>
      prev.map((p) => (p.id === parcelId ? { ...p, zoningCode: nextZone } : p))
    );
  }, []);

  const handleAreaChange = useCallback((parcelId: string, rawValue: string) => {
    setAreaInputs((prev) => ({ ...prev, [parcelId]: rawValue }));
    const trimmed = rawValue.trim();
    const numeric = Number(trimmed);
    setParcels((prev) =>
      prev.map((p) =>
        p.id === parcelId
          ? {
              ...p,
              areaSqm:
                trimmed !== '' && Number.isFinite(numeric) && numeric > 0
                  ? Math.min(1_000_000, Math.round(numeric))
                  : 0,
            }
          : p
      )
    );
  }, []);

  const handleAddParcel = useCallback(() => {
    setParcels((prev) => {
      if (prev.length >= MAX_SITE_ASSEMBLY_PARCELS) return prev;
      const nextNum = prev.length + 1;
      const newId = `erf-${Date.now()}-${nextNum}`;
      const lastZone = prev[prev.length - 1]?.zoningCode ?? 'SR1';
      const defaultArea = 550;
      setAreaInputs((inputs) => ({ ...inputs, [newId]: String(defaultArea) }));
      return [...prev, { id: newId, zoningCode: lastZone, areaSqm: defaultArea }];
    });
  }, []);

  const handleRemoveParcel = useCallback((parcelId: string) => {
    setParcels((prev) => {
      if (prev.length <= MIN_SITE_ASSEMBLY_PARCELS) return prev;
      return prev.filter((p) => p.id !== parcelId);
    });
    setAreaInputs((prev) => {
      const next = { ...prev };
      delete next[parcelId];
      return next;
    });
  }, []);

  const handleApplyPreset = useCallback((preset: ScenarioPreset) => {
    const cloned = preset.state.parcels.map((p, idx) => ({
      ...p,
      id: `erf-${idx + 1}`,
    }));
    const nextAreaInputs: Record<string, string> = {};
    cloned.forEach((p) => {
      nextAreaInputs[p.id] = String(p.areaSqm);
    });
    setParcels(cloned);
    setAreaInputs(nextAreaInputs);
    setSharedBoundaryInput(String(preset.state.sharedBoundaryMeters));
    setBuiltGfaInput(
      preset.state.existingBuiltGfaSqm !== null ? String(preset.state.existingBuiltGfaSqm) : ''
    );
  }, []);

  const handleCopyLink = useCallback(async () => {
    const path = buildSiteAssemblyPath(currentState);
    const fullUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${path}`
        : path;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(fullUrl);
        setCopyStatus('copied');
      } else {
        setCopyStatus('error');
      }
    } catch {
      setCopyStatus('error');
    }
    window.setTimeout(() => setCopyStatus('idle'), 2500);
  }, [currentState]);

  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const popiaNotice = getPopiaWarrantyNotice();
  const paidWorkspacePlans = [PLAN_CATALOG.pro, PLAN_CATALOG.team, PLAN_CATALOG.enterprise];
  const workspaceCtaHref = isSignedIn ? '/register-tenant' : '/sign-up';
  const workspaceCtaLabel = isSignedIn ? 'Create Workspace' : 'Start Workspace';

  return (
    <div className="space-y-8">
      {/* 1. Interactive Multi-Erf Input Form */}
      <section
        aria-labelledby="assembly-inputs-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 id="assembly-inputs-heading" className="text-lg font-bold text-fg-primary">
              1. Configure Adjacent Erven ({parcels.length} of {MAX_SITE_ASSEMBLY_PARCELS})
            </h2>
            <p className="text-xs text-fg-secondary mt-0.5">
              Model 2 to 4 adjoining Cape Town erven locally in your browser. Zero sign-in required.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleCopyLink}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-border-control bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              {copyStatus === 'copied'
                ? 'Scenario Link Copied'
                : copyStatus === 'error'
                  ? 'Copy from URL Bar'
                  : 'Copy Shareable Link'}
            </button>
          </div>
        </div>

        {/* Scenario Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-mono uppercase tracking-wider text-fg-secondary">
            Presets:
          </span>
          {SCENARIO_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => handleApplyPreset(preset)}
              className="inline-flex min-h-[44px] items-center rounded-lg border border-border-control bg-muted/60 px-3 py-1.5 text-xs font-medium text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Dynamic Erf Rows (2..4) */}
        <div className="space-y-3">
          {parcels.map((parcel, index) => {
            const areaFieldId = `erf-area-${parcel.id}`;
            const zoneFieldId = `erf-zone-${parcel.id}`;
            const rawArea = areaInputs[parcel.id] ?? String(parcel.areaSqm);
            const isAreaInvalid = parcel.areaSqm <= 0;

            return (
              <div
                key={parcel.id}
                className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end rounded-lg border border-border-default bg-muted/40 p-3.5"
              >
                <div className="sm:col-span-2 flex items-center gap-2 self-center sm:self-end sm:pb-2.5">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-primary-600/20 border border-primary-500/40 text-xs font-mono font-bold text-primary-400 shrink-0">
                    {index + 1}
                  </span>
                  <span className="text-xs font-bold uppercase tracking-wider text-fg-primary">
                    Erf {index + 1}
                  </span>
                </div>

                <div className="sm:col-span-5 space-y-1">
                  <label
                    htmlFor={zoneFieldId}
                    className="block text-xs font-semibold text-fg-secondary"
                  >
                    Base Zoning (DMS 2015)
                  </label>
                  <select
                    id={zoneFieldId}
                    value={parcel.zoningCode}
                    onChange={(e) =>
                      handleZoneChange(parcel.id, e.target.value as SiteAssemblyZoneCode)
                    }
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {SITE_ASSEMBLY_ALLOWED_ZONES.map((code) => (
                      <option key={code} value={code}>
                        {ZONE_LABELS[code]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-3 space-y-1">
                  <label
                    htmlFor={areaFieldId}
                    className="block text-xs font-semibold text-fg-secondary"
                  >
                    Erf Area (m²)
                  </label>
                  <input
                    id={areaFieldId}
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={1000000}
                    step={10}
                    value={rawArea}
                    aria-invalid={isAreaInvalid}
                    onChange={(e) => handleAreaChange(parcel.id, e.target.value)}
                    className="w-full min-h-[44px] rounded-lg border border-border-control bg-elevated px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  />
                </div>

                <div className="sm:col-span-2 flex justify-end">
                  <button
                    type="button"
                    disabled={parcels.length <= MIN_SITE_ASSEMBLY_PARCELS}
                    onClick={() => handleRemoveParcel(parcel.id)}
                    aria-label={`Remove Erf ${index + 1}`}
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs font-semibold text-fg-secondary hover:border-state-error hover:text-state-error disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="sm:hidden">Remove</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            disabled={parcels.length >= MAX_SITE_ASSEMBLY_PARCELS}
            onClick={handleAddParcel}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-primary-500/40 bg-primary-600/15 px-4 py-2 text-xs font-bold text-primary-400 hover:bg-primary-600/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
            Add Erf ({parcels.length}/{MAX_SITE_ASSEMBLY_PARCELS})
          </button>
          <span className="text-xs text-fg-secondary">
            Need more than 4 erven or live SG26 polygon selection?{' '}
            <Link
              to="/app/map"
              className="text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Open Interactive Map
            </Link>
          </span>
        </div>

        {/* Shared Boundary Length & Optional Built GFA Override */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-border-default">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="shared-boundary-input"
                className="text-xs font-semibold text-fg-primary flex items-center gap-1.5"
              >
                <Ruler className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                Indicative Shared Internal Boundary (m)
              </label>
              <span className="text-xs font-mono font-bold text-primary-400">
                {parsedSharedBoundary.toFixed(1)} m
              </span>
            </div>
            <div className="flex items-center gap-3">
              <input
                type="range"
                aria-label="Indicative shared internal boundary slider"
                min={0}
                max={200}
                step={1}
                value={Math.min(200, parsedSharedBoundary)}
                onChange={(e) => setSharedBoundaryInput(e.target.value)}
                className="flex-1 min-h-[44px] accent-primary-500 cursor-pointer"
              />
              <input
                id="shared-boundary-input"
                type="number"
                inputMode="decimal"
                min={0}
                max={5000}
                step={1}
                value={sharedBoundaryInput}
                onChange={(e) => setSharedBoundaryInput(e.target.value)}
                className="w-24 min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              />
            </div>
            <p className="text-xs text-fg-secondary">
              Used for DMS Item 22 dissolved internal common-boundary setback expansion.
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="existing-built-gfa-input"
              className="text-xs font-semibold text-fg-primary flex items-center gap-1.5"
            >
              <Building2 className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
              Existing Built Floor Space Override (m², optional)
            </label>
            <input
              id="existing-built-gfa-input"
              type="number"
              inputMode="numeric"
              min={0}
              max={1000000}
              step={10}
              placeholder="Leave blank to assume vacant ground"
              value={builtGfaInput}
              onChange={(e) => setBuiltGfaInput(e.target.value)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-muted px-3 py-2 text-sm font-mono text-fg-primary placeholder:text-fg-secondary/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <p className="text-xs text-fg-secondary">
              Optional total existing GFA across the site to calculate unutilized zoning headroom.
            </p>
          </div>
        </div>
      </section>

      {/* 2. Unlocked Public Consolidation Results */}
      {evaluation && evaluation.ok ? (
        <>
          <section
            aria-labelledby="consolidation-results-heading"
            className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="consolidation-results-heading" className="text-lg font-bold text-fg-primary">
                  2. Indicative Consolidation Bulk Uplift (DMS 2015 Item 21 &amp; 22)
                </h2>
                <p className="text-xs text-fg-secondary mt-0.5">
                  Computed locally via CapeWise DMS schedule {evaluation.dmsScheduleVersion}. Manual
                  inputs assume contiguity.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                    PROVENANCE_COPY[evaluation.lift.provenance].toneClass
                  }`}
                >
                  {PROVENANCE_COPY[evaluation.lift.provenance].label}
                </span>
                {evaluation.consolidated.isSplitZoned && (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-state-warning/40 bg-state-warning/10 px-3 py-1 text-xs font-semibold text-state-warning">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Split-Zoned Assemblage
                  </span>
                )}
              </div>
            </div>

            {/* 4 Primary KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-lg border border-border-default bg-muted/50 p-4 space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                  Combined Site Area
                </span>
                <p className="text-2xl font-extrabold font-mono text-fg-primary">
                  {formatSqm(evaluation.consolidated.consolidatedAreaSqm)}
                </p>
                <p className="text-xs text-fg-secondary">
                  {evaluation.totalParcels} erven ·{' '}
                  {evaluation.consolidated.isSplitZoned
                    ? 'Mixed zoning'
                    : evaluation.consolidated.primaryZoningCode}
                </p>
              </div>

              <div className="rounded-lg border border-primary-500/40 bg-primary-600/10 p-4 space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-primary-400 flex items-center gap-1.5">
                  <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />
                  Net Permissible GFA Uplift
                </span>
                <p className="text-2xl font-extrabold font-mono text-fg-primary">
                  {formatSignedSqm(evaluation.lift.gfaLiftSqm)}
                </p>
                <p className="text-xs text-fg-secondary">
                  {formatSignedPercent(evaluation.lift.gfaLiftPercent)} ({formatSqm(evaluation.baseline.totalPermissibleGfaSqm)} →{' '}
                  {formatSqm(evaluation.consolidated.permissibleGfaSqm)})
                </p>
              </div>

              <div className="rounded-lg border border-border-default bg-muted/50 p-4 space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                  <Maximize2 className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                  Item 22 Setback Expansion
                </span>
                <p className="text-2xl font-extrabold font-mono text-fg-primary">
                  +{formatSqm(evaluation.lift.footprintExpansionSqm)}
                </p>
                <p className="text-xs text-fg-secondary">
                  Across {evaluation.consolidated.internalSetbackDissolvedMeters.toFixed(1)} m
                  dissolved boundary
                </p>
              </div>

              <div className="rounded-lg border border-border-default bg-muted/50 p-4 space-y-1">
                <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-primary-400" aria-hidden="true" />
                  Dwelling Units &amp; Headroom
                </span>
                <p className="text-2xl font-extrabold font-mono text-fg-primary">
                  {evaluation.consolidated.maxDwellingUnits} units
                  {evaluation.lift.dwellingUnitLift > 0 && (
                    <span className="ml-1.5 text-sm font-bold text-state-success">
                      (+{evaluation.lift.dwellingUnitLift})
                    </span>
                  )}
                </p>
                <p className="text-xs text-fg-secondary">
                  Headroom: {formatSqm(evaluation.lift.unutilizedHeadroomSqm)} (
                  {evaluation.lift.unutilizedHeadroomPercent.toFixed(1)}%)
                </p>
              </div>
            </div>

            {/* Baseline vs Consolidated Comparison Strip */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="rounded-lg border border-border-default bg-muted/40 p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  As-Is Individual Erven Baseline
                </h3>
                <dl className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <dt className="text-fg-secondary">Total Permissible GFA</dt>
                    <dd className="font-mono font-bold text-fg-primary text-sm">
                      {formatSqm(evaluation.baseline.totalPermissibleGfaSqm)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-fg-secondary">Baseline Max Units</dt>
                    <dd className="font-mono font-bold text-fg-primary text-sm">
                      {evaluation.baseline.totalDwellingUnits}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-lg border border-primary-500/30 bg-muted/40 p-4 space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-primary-400">
                  Consolidated Site Envelope (Indicative)
                </h3>
                <dl className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <dt className="text-fg-secondary">Permissible GFA</dt>
                    <dd className="font-mono font-bold text-fg-primary text-sm">
                      {formatSqm(evaluation.consolidated.permissibleGfaSqm)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-fg-secondary">Max Coverage</dt>
                    <dd className="font-mono font-bold text-fg-primary text-sm">
                      {formatSqm(evaluation.consolidated.maxCoverageSqm)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-fg-secondary">Max Height</dt>
                    <dd className="font-mono font-bold text-fg-primary text-sm">
                      {evaluation.consolidated.maxHeightMeters.toFixed(1)} m
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Per-Erf Baseline Breakdown Table */}
            <div className="overflow-x-auto rounded-lg border border-border-default">
              <table className="w-full text-left border-collapse text-xs">
                <caption className="sr-only">
                  Individual erf baseline permissible floor space, coverage, and height under DMS 2015
                </caption>
                <thead className="bg-muted/70 text-fg-secondary uppercase tracking-wider font-mono">
                  <tr>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold">
                      Erf
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold">
                      Zoning
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                      Area
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                      Permissible GFA
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                      Max Coverage
                    </th>
                    <th scope="col" className="px-3.5 py-2.5 font-semibold text-right">
                      Max Height
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-default">
                  {evaluation.baseline.parcels.map((p) => (
                    <tr key={p.sg26} className="bg-elevated">
                      <td className="px-3.5 py-2.5 font-semibold text-fg-primary">{p.erfNumber}</td>
                      <td className="px-3.5 py-2.5 font-mono text-primary-400">{p.zoningCode}</td>
                      <td className="px-3.5 py-2.5 font-mono text-right text-fg-primary">
                        {formatSqm(p.areaSqm)}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-right font-semibold text-fg-primary">
                        {formatSqm(p.permissibleGfaSqm)}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-right text-fg-secondary">
                        {formatSqm(p.maxCoverageSqm)}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-right text-fg-secondary">
                        {p.maxHeightMeters.toFixed(1)} m
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Statutory & Provenance Advisories */}
            {evaluation.lift.advisories.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Statutory &amp; Provenance Advisories
                </h3>
                <ul className="space-y-2">
                  {evaluation.lift.advisories.map((advisory) => (
                    <li
                      key={advisory}
                      className="flex items-start gap-2.5 rounded-lg border border-state-warning/40 bg-state-warning/10 p-3 text-xs text-fg-primary"
                    >
                      <AlertTriangle
                        className="w-4 h-4 text-state-warning shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span className="leading-relaxed">{advisory}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          {/* 3. 1,000 m² Rezoning Opportunity Ladder Teaser */}
          <section
            aria-labelledby="rezoning-ladder-heading"
            className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <h2 id="rezoning-ladder-heading" className="text-lg font-bold text-fg-primary">
                  3. 1,000 m² Rezoning Opportunity Ladder (Teaser)
                </h2>
                <p className="text-xs text-fg-secondary leading-relaxed max-w-2xl">
                  Consolidated Cape Town sites of 1,000 m² or larger become practical candidates for
                  MPBL Section 42(a) rezoning to higher-density residential, mixed-use, or commercial
                  envelopes.
                </p>
              </div>
              {evaluation.consolidated.consolidatedAreaSqm >= 1000 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-state-success/40 bg-state-success/10 px-3 py-1 text-xs font-semibold text-state-success">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  1,000 m² Threshold Met
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-state-warning/40 bg-state-warning/10 px-3 py-1 text-xs font-semibold text-state-warning">
                  <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  {formatSqm(1000 - evaluation.consolidated.consolidatedAreaSqm)} below 1,000 m²
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {evaluation.rezoningLadder.map((option) => (
                <div
                  key={option.zoneCode}
                  className="rounded-lg border border-border-default bg-muted/40 p-4 flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-base font-extrabold font-mono text-primary-400">
                        {option.zoneCode}
                      </span>
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-full border ${
                          option.thresholdMet
                            ? 'border-state-success/40 bg-state-success/10 text-state-success'
                            : 'border-border-control bg-elevated text-fg-secondary'
                        }`}
                      >
                        {option.thresholdMet ? 'Eligible ≥1,000 m²' : 'Below 1,000 m²'}
                      </span>
                    </div>
                    <h3 className="text-xs font-bold text-fg-primary leading-snug">
                      {option.zoneTitle}
                    </h3>
                  </div>

                  <dl className="space-y-1 text-xs border-t border-border-default pt-2.5">
                    <div className="flex items-center justify-between">
                      <dt className="text-fg-secondary">Indicative Potential GFA</dt>
                      <dd className="font-mono font-bold text-fg-primary">
                        {formatSqm(option.potentialGfaSqm)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-fg-secondary">Incremental Uplift</dt>
                      <dd className="font-mono font-semibold text-state-success">
                        +{formatSqm(option.incrementalGfaSqm)}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-fg-secondary">Max Height / FAR</dt>
                      <dd className="font-mono text-fg-secondary">
                        {option.maxHeightMeters} m · {option.typicalFloorFactor.toFixed(1)}
                      </dd>
                    </div>
                  </dl>
                </div>
              ))}
            </div>
          </section>

          {/* 4. MPBL Item 139 Development Charges Advisory */}
          <section
            aria-labelledby="dc-advisory-heading"
            className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start gap-3">
              <Info className="w-5 h-5 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <h2 id="dc-advisory-heading" className="text-base font-bold text-fg-primary">
                  4. MPBL Item 139 Development Charges Advisory
                </h2>
                <p className="text-xs text-fg-secondary leading-relaxed">
                  {evaluation.developmentCharges.applicable
                    ? `Net consolidation uplift (+${formatSqm(
                        evaluation.developmentCharges.assessmentBasis.netAdditionalGfaSqm
                      )}${
                        evaluation.developmentCharges.assessmentBasis.netAdditionalDwellingUnits > 0
                          ? ` / +${evaluation.developmentCharges.assessmentBasis.netAdditionalDwellingUnits} dwelling units`
                          : ''
                      }) can trigger municipal Development Charges (DCs) under ${
                        evaluation.developmentCharges.statutoryReference
                      } across five engineering sectors:`
                    : `No immediate bulk uplift triggered on current inputs, though any future rezoning or intensification remains subject to ${evaluation.developmentCharges.statutoryReference} across five engineering sectors:`}
                </p>
              </div>
            </div>

            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {evaluation.developmentCharges.assessmentBasis.engineeringSectors.map((code) => {
                const info = ENGINEERING_SECTOR_LABELS[code] ?? {
                  label: code,
                  detail: 'Municipal civil engineering infrastructure sector',
                };
                return (
                  <li
                    key={code}
                    className="rounded-lg border border-border-default bg-muted/50 p-3 space-y-0.5"
                  >
                    <span className="block text-xs font-bold text-fg-primary">{info.label}</span>
                    <span className="block text-xs text-fg-secondary">{info.detail}</span>
                  </li>
                );
              })}
            </ul>

            <p className="text-xs text-fg-secondary leading-relaxed border-t border-border-default pt-3">
              {evaluation.developmentCharges.disclaimer}
            </p>
          </section>
        </>
      ) : (
        <section
          role="status"
          className="rounded-xl border border-border-default bg-elevated text-fg-secondary p-5 text-sm"
        >
          Enter a positive erf area in square metres for all erven (2 to 4 parcels) to compute
          indicative consolidation yield and rezoning thresholds.
        </section>
      )}

      {/* 5. Gated B2B Verification Panels + R450 Tier 2 Conversion CTA */}
      <section
        aria-labelledby="locked-b2b-heading"
        className="rounded-xl border border-primary-500/40 bg-elevated text-fg-primary p-5 sm:p-6 space-y-6"
      >
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-1.5 rounded-full border border-primary-500/40 bg-primary-600/20 px-3 py-1 text-xs font-semibold text-primary-400">
            <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            Verified Cadastral Checks &amp; Sealed Feasibility Packs
          </div>
          <h2 id="locked-b2b-heading" className="text-xl font-extrabold text-fg-primary">
            Upgrade from Indicative Estimates to Verified Site Assembly
          </h2>
          <p className="text-xs sm:text-sm text-fg-secondary leading-relaxed max-w-3xl">
            Public calculator results run locally on manually entered erf areas and assume
            contiguity. Unlock server-verified cadastral geometry, servitude screening, and
            cryptographically sealed feasibility reports before making an offer.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Locked B2B Cards (Left 7 cols) */}
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {LOCKED_B2B_CAPABILITIES.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-border-default bg-muted/50 p-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-mono font-bold text-primary-400">
                    <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Locked
                  </span>
                  <span className="text-xs font-mono text-fg-secondary">{item.badge}</span>
                </div>
                <h3 className="text-sm font-bold text-fg-primary leading-snug">{item.title}</h3>
                <p className="text-xs text-fg-secondary leading-relaxed">{item.description}</p>
              </div>
            ))}
          </div>

          {/* High-Contrast R450 TIER_2_FEASIBILITY Checkout Card (Right 5 cols) */}
          <div className="lg:col-span-5 rounded-xl border border-primary-500/50 bg-muted p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="space-y-1">
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary-400">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Pay-Per-Parcel Dossier
                </span>
                <h3 className="text-base font-extrabold text-fg-primary">{tier2.title}</h3>
              </div>
              <div className="text-right shrink-0">
                <span className="block text-2xl font-extrabold font-mono text-fg-primary">
                  R{tier2.priceZar}
                </span>
                <span className="block text-xs text-fg-secondary">once-off</span>
              </div>
            </div>

            <p className="text-xs text-fg-secondary leading-relaxed">{tier2.summary}</p>

            <ul className="space-y-1.5 text-xs text-fg-secondary">
              <li className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                <span>DMS 2015 buildable envelope, setbacks &amp; departure deltas</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                <span>Flood, heritage &amp; statutory hard-blocker overlay screening</span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
                <span>Cryptographic seal verifiable at /verify/:sealId</span>
              </li>
            </ul>

            <div className="flex flex-col gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCheckoutOpen(true)}
                className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-primary-600 hover:bg-primary-500 px-4 py-2.5 text-sm font-bold text-fg-primary transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <FileText className="w-4 h-4 shrink-0" aria-hidden="true" />
                Get R{tier2.priceZar} Feasibility Dossier
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <a
                  href={SAMPLE_SEA_POINT_PDF_HREF}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <FileDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Sample PDF
                </a>
                <Link
                  to="/app/map"
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated px-3 py-2 text-xs font-semibold text-fg-primary hover:border-primary-500 hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <MapPin className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Select on Map
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 6. B2B Workspace Subscription Tiers (Pro, Team, Enterprise) */}
      <section
        aria-labelledby="workspace-plans-heading"
        className="rounded-xl border border-border-default bg-elevated text-fg-primary p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div className="space-y-1">
            <h2 id="workspace-plans-heading" className="text-lg font-bold text-fg-primary">
              Workspace Plans for Developers, Brokers &amp; Planning Teams
            </h2>
            <p className="text-xs text-fg-secondary max-w-2xl">
              Run multi-parcel cadastral Rook contiguity checks up to 20 erven, save assembly
              scenarios, and export team dossiers with monthly ZAR billing.
            </p>
          </div>
          <Link
            to="/#pricing"
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-primary-400 hover:text-primary-300 underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Compare all plans
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {paidWorkspacePlans.map((plan) => (
            <div
              key={plan.id}
              className={`rounded-xl border p-5 flex flex-col justify-between gap-4 ${
                plan.popular
                  ? 'border-primary-500/60 bg-primary-600/10'
                  : 'border-border-default bg-muted/40'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-extrabold text-fg-primary">{plan.name}</h3>
                  {plan.popular && (
                    <span className="rounded-full border border-primary-500/40 bg-primary-600/20 px-2.5 py-0.5 text-xs font-semibold text-primary-400">
                      Most Popular
                    </span>
                  )}
                </div>
                <div className="flex items-baseline gap-1">
                  <span className="text-2xl font-extrabold font-mono text-fg-primary">
                    R{plan.monthlyPriceZar.toLocaleString('en-ZA')}
                  </span>
                  <span className="text-xs text-fg-secondary">/month</span>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed">{plan.tagline}</p>
                <ul className="space-y-1.5 text-xs text-fg-secondary pt-1">
                  {plan.features.map((feature) => (
                    <li key={feature} className="flex items-start gap-2">
                      <CheckCircle2
                        className="w-3.5 h-3.5 text-primary-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <Link
                to={`${workspaceCtaHref}?plan=${plan.id}`}
                className={`w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  plan.popular
                    ? 'bg-primary-600 hover:bg-primary-500 text-fg-primary'
                    : 'border border-border-control bg-elevated text-fg-primary hover:border-primary-500 hover:text-primary-400'
                }`}
              >
                {workspaceCtaLabel} ({plan.name})
                <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          ))}
        </div>

        {/* POPIA & Indicative Statutory Disclaimer */}
        <div className="rounded-lg border border-border-default bg-muted/50 p-4 text-xs text-fg-secondary space-y-2">
          <p className="flex items-start gap-2">
            <Shield className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{popiaNotice}</span>
          </p>
          <p className="leading-relaxed">
            Indicative Statutory Disclaimer: Manual site assembly inputs assume physical contiguity
            and do not verify SG26 boundaries, servitudes, title-deed restrictions, or heritage/flood
            overlays. Outputs are indicative planning estimates under the City of Cape Town
            Development Management Scheme (DMS 2015) and do not replace an official municipal zoning
            certificate, registered town planning opinion, or municipal Development Charges
            calculation.
          </p>
        </div>
      </section>

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            erfNumber=""
            suburb=""
            user={auth?.user ?? null}
            initialProfile="TIER_2_FEASIBILITY"
          />
        </Suspense>
      )}
    </div>
  );
};
