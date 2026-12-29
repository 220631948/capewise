/**
 * ============================================================
 * FILE: src/components/planning/SecondDwellingCalculatorPanel.tsx
 * PURPOSE:
 *   Standalone, zero-backend client-only Cape Town second-dwelling
 *   eligibility calculator panel evaluating SR1 and SR2 development
 *   rights under City of Cape Town Municipal Planning By-Law Section 35.
 *
 * RESPONSIBILITIES:
 *   - Execute DevelopmentRightsService.evaluateDevelopmentRights() directly
 *     in the browser with zero network or backend API calls
 *   - Provide manual inputs for zoning (SR1/SR2), erf area (m²), optional
 *     existing house GFA (m²), and parking zone (Standard/PT1/PT2)
 *   - Sync valid state snapshots to parent URL query-parameter handler
 *   - Display floor-area cap (120m² or 50% of existing GFA), 6.0m wall
 *     plate height, 8.0m roof height, 5-tier coverage & setback schedules,
 *     and PT2 zero-bay parking relief
 *   - Render the MPBL Item 139 Development Charges advisory across all 5
 *     municipal engineering sectors
 *   - Render the legal-rental-unit upgrade card linking to /app/map and
 *     DOSSIER_TIERS.TIER_2_FEASIBILITY (R450) with getPopiaWarrantyNotice()
 *   - Keep .public-editorial semantic tokens and 44px minimum touch targets
 *
 * ARCHITECTURE ROLE:
 *   Public calculator UI mounted by SecondDwellingCalculatorPage (/second-dwelling).
 *
 * KEY ELEMENTS:
 *   - SecondDwellingCalculatorStateSnapshot
 *   - SecondDwellingCalculatorPanelProps
 *   - SecondDwellingCalculatorPanel
 *   - ERF_BAND_SCHEDULE (5-tier SR1/SR2 coverage & setback reference)
 *   - DEVELOPMENT_CHARGES_SECTORS (5 municipal engineering sectors)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react
 *   - @/services/planning/DevelopmentRightsService
 *   - @/components/commercial/DossierTierComparisonTable
 *   - @/utils/secondDwellingCalculatorUrl
 *
 * DATA FLOW:
 *   Input: initialZoning, initialAreaSqm, initialExistingGfaSqm, initialParkingZone
 *   Output: live indicative SR1/SR2 development rights + URL state sync callback
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for standalone client-only /second-dwelling route.
 *
 * AI AGENT NOTES:
 *   - Keep surface-950 out of this component (reserved for .public-editorial page root).
 *   - Spell out "Section 35" and "Item 139" in user-facing copy (no §N markers).
 *   - Zero fetch/API calls allowed in this component.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Building2,
  Car,
  Check,
  CheckCircle2,
  Compass,
  Home,
  Info,
  Link2,
  MapPin,
  Ruler,
  ShieldCheck,
} from 'lucide-react';
import { DevelopmentRightsService } from '@/services/planning/DevelopmentRightsService';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  DEFAULT_SECOND_DWELLING_AREA_SQM,
  DEFAULT_SECOND_DWELLING_PARKING_ZONE,
  DEFAULT_SECOND_DWELLING_ZONING,
  MAX_SECOND_DWELLING_ERF_AREA_SQM,
  MAX_SECOND_DWELLING_EXISTING_GFA_SQM,
  buildSecondDwellingPath,
  type SecondDwellingParkingZone,
  type SecondDwellingZoningCode,
} from '@/utils/secondDwellingCalculatorUrl';

export interface SecondDwellingCalculatorStateSnapshot {
  zoning: SecondDwellingZoningCode;
  area: number;
  gfa: number | null;
  parking: SecondDwellingParkingZone;
}

export interface SecondDwellingCalculatorPanelProps {
  initialZoning?: SecondDwellingZoningCode;
  initialAreaSqm?: number;
  initialExistingGfaSqm?: number;
  initialParkingZone?: SecondDwellingParkingZone;
  onStateChange?: (state: SecondDwellingCalculatorStateSnapshot) => void;
}

interface ErfBandRow {
  id: string;
  label: string;
  coveragePct: number;
  streetSetbackM: number;
  commonSetbackM: number;
  rearSetbackM: number;
  presetAreaSqm: number;
  matches: (areaSqm: number) => boolean;
}

export const ERF_BAND_SCHEDULE: readonly ErfBandRow[] = [
  {
    id: 'under-200',
    label: 'Under 200 m²',
    coveragePct: 80,
    streetSetbackM: 1.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    presetAreaSqm: 180,
    matches: (areaSqm) => areaSqm < 200,
  },
  {
    id: '200-350',
    label: '200 – 350 m²',
    coveragePct: 65,
    streetSetbackM: 2.0,
    commonSetbackM: 0.0,
    rearSetbackM: 0.0,
    presetAreaSqm: 280,
    matches: (areaSqm) => areaSqm >= 200 && areaSqm <= 350,
  },
  {
    id: '351-500',
    label: '351 – 500 m²',
    coveragePct: 60,
    streetSetbackM: 3.5,
    commonSetbackM: 1.5,
    rearSetbackM: 1.5,
    presetAreaSqm: 450,
    matches: (areaSqm) => areaSqm > 350 && areaSqm <= 500,
  },
  {
    id: '501-1000',
    label: '501 – 1,000 m²',
    coveragePct: 50,
    streetSetbackM: 3.5,
    commonSetbackM: 1.5,
    rearSetbackM: 1.5,
    presetAreaSqm: 650,
    matches: (areaSqm) => areaSqm > 500 && areaSqm <= 1000,
  },
  {
    id: 'over-1000',
    label: 'Over 1,000 m²',
    coveragePct: 40,
    streetSetbackM: 4.5,
    commonSetbackM: 3.0,
    rearSetbackM: 3.0,
    presetAreaSqm: 1200,
    matches: (areaSqm) => areaSqm > 1000,
  },
] as const;

export const DEVELOPMENT_CHARGES_SECTORS: readonly {
  code: string;
  label: string;
}[] = [
  { code: 'BULK_POTABLE_WATER', label: 'Bulk potable water' },
  {
    code: 'SEWERAGE_CONVEYANCE_AND_TREATMENT',
    label: 'Sewerage conveyance and treatment',
  },
  {
    code: 'ROADS_TRANSPORT_INFRASTRUCTURE',
    label: 'Roads and transport infrastructure',
  },
  { code: 'STORMWATER_MANAGEMENT', label: 'Stormwater management' },
  { code: 'ELECTRICAL_GRID_CAPACITY', label: 'Electrical grid capacity' },
] as const;

const ZONING_OPTIONS: readonly {
  id: SecondDwellingZoningCode;
  label: string;
  description: string;
}[] = [
  {
    id: 'SR1',
    label: 'SR1 — Single Residential 1',
    description: 'Conventional suburban single-residential housing',
  },
  {
    id: 'SR2',
    label: 'SR2 — Single Residential 2',
    description: 'Incremental housing and compact residential erven',
  },
] as const;

const PARKING_OPTIONS: readonly {
  id: SecondDwellingParkingZone;
  label: string;
  detail: string;
}[] = [
  {
    id: 'Standard',
    label: 'Standard',
    detail: '1 additional bay required',
  },
  {
    id: 'PT1',
    label: 'PT1 Zone',
    detail: '1 additional bay (0.5 rounded up)',
  },
  {
    id: 'PT2',
    label: 'PT2 Zone',
    detail: '0 bays — PT2 parking relief',
  },
] as const;

export const SecondDwellingCalculatorPanel: React.FC<
  SecondDwellingCalculatorPanelProps
> = ({
  initialZoning = DEFAULT_SECOND_DWELLING_ZONING,
  initialAreaSqm = DEFAULT_SECOND_DWELLING_AREA_SQM,
  initialExistingGfaSqm,
  initialParkingZone = DEFAULT_SECOND_DWELLING_PARKING_ZONE,
  onStateChange,
}) => {
  const [zoning, setZoning] = useState<SecondDwellingZoningCode>(initialZoning);
  const [rawArea, setRawArea] = useState<string>(String(initialAreaSqm));
  const [areaTouched, setAreaTouched] = useState<boolean>(false);
  const [rawGfa, setRawGfa] = useState<string>(
    initialExistingGfaSqm !== undefined ? String(initialExistingGfaSqm) : ''
  );
  const [gfaTouched, setGfaTouched] = useState<boolean>(false);
  const [parkingZone, setParkingZone] =
    useState<SecondDwellingParkingZone>(initialParkingZone);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>(
    'idle'
  );

  const parsedArea = useMemo(() => {
    const trimmed = rawArea.trim();
    if (!trimmed) return null;
    const value = Number(trimmed);
    if (
      !Number.isFinite(value) ||
      value <= 0 ||
      value > MAX_SECOND_DWELLING_ERF_AREA_SQM
    ) {
      return null;
    }
    return Math.round(value);
  }, [rawArea]);

  const isAreaEmpty = rawArea.trim() === '';
  const isAreaInvalid = !isAreaEmpty && parsedArea === null;

  const parsedGfa = useMemo(() => {
    const trimmed = rawGfa.trim();
    if (!trimmed) return null;
    const value = Number(trimmed);
    if (
      !Number.isFinite(value) ||
      value <= 0 ||
      value > MAX_SECOND_DWELLING_EXISTING_GFA_SQM
    ) {
      return null;
    }
    return Math.round(value);
  }, [rawGfa]);

  const isGfaEmpty = rawGfa.trim() === '';
  const isGfaInvalid = !isGfaEmpty && parsedGfa === null;

  // Sync valid calculator state back to URL query parameters
  useEffect(() => {
    if (!onStateChange || parsedArea === null || isGfaInvalid) return;
    onStateChange({
      zoning,
      area: parsedArea,
      gfa: parsedGfa,
      parking: parkingZone,
    });
  }, [zoning, parsedArea, parsedGfa, isGfaInvalid, parkingZone, onStateChange]);

  const evaluation = useMemo(() => {
    if (parsedArea === null) return null;
    return DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: zoning,
      erfAreaSqm: parsedArea,
      existingGfaSqm: parsedGfa ?? undefined,
      parkingZone,
    });
  }, [zoning, parsedArea, parsedGfa, parkingZone]);

  const activeBand = useMemo(() => {
    if (parsedArea === null) return null;
    return ERF_BAND_SCHEDULE.find((band) => band.matches(parsedArea)) ?? null;
  }, [parsedArea]);

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const popiaNotice = getPopiaWarrantyNotice();

  const handleCopyShareableLink = async () => {
    if (parsedArea === null) return;
    const sharePath = buildSecondDwellingPath({
      zoning,
      area: parsedArea,
      gfa: parsedGfa,
      parking: parkingZone,
    });
    const shareUrl =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${sharePath}`
        : sharePath;

    try {
      if (
        typeof navigator === 'undefined' ||
        !navigator.clipboard ||
        typeof navigator.clipboard.writeText !== 'function'
      ) {
        throw new Error('Clipboard unavailable');
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('error');
    }
  };

  const secondary = evaluation?.secondaryDwelling ?? null;
  const isGfaConstrained =
    parsedGfa !== null && Math.round(parsedGfa * 0.5) < 120;

  return (
    <section
      aria-label="Cape Town Second-Dwelling Eligibility Calculator"
      className="space-y-6"
    >
      {/* Input Card */}
      <div className="rounded-xl border border-surface-800 bg-surface-900 text-surface-100 p-5 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-500/15 text-primary-400">
              <Home className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-bold text-surface-50">
                Enter Your Erf Parameters
              </h2>
              <p className="text-xs sm:text-sm text-surface-300">
                Runs 100% locally in your browser using the City of Cape Town
                Development Management Scheme (DMS 2015) and Municipal Planning
                By-Law Section 35 rules.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyShareableLink()}
            disabled={parsedArea === null}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-surface-700 bg-surface-800 px-3.5 py-2 text-xs font-semibold text-surface-100 hover:bg-surface-700 disabled:opacity-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {copyStatus === 'copied' ? (
              <Check className="h-4 w-4 text-state-success" aria-hidden="true" />
            ) : (
              <Link2 className="h-4 w-4 text-primary-400" aria-hidden="true" />
            )}
            <span>
              {copyStatus === 'copied' ? 'Share Link Copied' : 'Copy Share Link'}
            </span>
          </button>
        </div>

        {copyStatus !== 'idle' && (
          <p
            role="status"
            aria-live="polite"
            className={`text-xs ${
              copyStatus === 'copied'
                ? 'text-state-success'
                : 'text-state-warning'
            }`}
          >
            {copyStatus === 'copied'
              ? 'Shareable /second-dwelling URL copied to clipboard.'
              : 'Copy the URL directly from your browser address bar to share this scenario.'}
          </p>
        )}

        {/* Zoning Radio Group */}
        <div className="space-y-2">
          <span
            id="second-dwelling-zoning-label"
            className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
          >
            Residential Zoning Code
          </span>
          <div
            role="radiogroup"
            aria-labelledby="second-dwelling-zoning-label"
            className="grid gap-3 sm:grid-cols-2"
          >
            {ZONING_OPTIONS.map((opt) => {
              const selected = zoning === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setZoning(opt.id);
                    setCopyStatus('idle');
                  }}
                  className={`min-h-[44px] rounded-lg border p-3.5 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    selected
                      ? 'border-primary-500 bg-primary-500/15 text-surface-50'
                      : 'border-surface-700 bg-surface-800/70 text-surface-200 hover:border-surface-600 hover:bg-surface-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold">{opt.label}</span>
                    <span className="font-mono text-xs px-2 py-0.5 rounded bg-surface-900 border border-surface-700 text-primary-400">
                      {opt.id}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-surface-300">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Numeric Inputs Grid */}
        <div className="grid gap-4 md:grid-cols-2">
          {/* Erf Area Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="second-dwelling-area-input"
              className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
            >
              Erf Area (m²)
            </label>
            <input
              id="second-dwelling-area-input"
              type="number"
              inputMode="decimal"
              min={1}
              max={MAX_SECOND_DWELLING_ERF_AREA_SQM}
              step={10}
              value={rawArea}
              onChange={(e) => {
                setRawArea(e.target.value);
                setCopyStatus('idle');
              }}
              onBlur={() => setAreaTouched(true)}
              placeholder="e.g. 500"
              aria-invalid={areaTouched && (isAreaEmpty || isAreaInvalid)}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-800 px-3 py-2 font-mono text-sm text-surface-50 placeholder:text-fg-placeholder transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            {areaTouched && (isAreaEmpty || isAreaInvalid) ? (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-xs font-medium text-state-error pt-1"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {isAreaEmpty
                    ? 'Enter your erf area in square metres to calculate coverage and setbacks.'
                    : `Erf area must be a positive number up to ${MAX_SECOND_DWELLING_ERF_AREA_SQM.toLocaleString('en-ZA')} m².`}
                </span>
              </p>
            ) : (
              <p className="text-xs text-surface-300">
                Determines your 5-tier coverage ceiling and street, common, and
                rear building line setbacks.
              </p>
            )}
            {/* Quick Erf Size Band Presets */}
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ERF_BAND_SCHEDULE.map((band) => (
                <button
                  key={band.id}
                  type="button"
                  onClick={() => {
                    setRawArea(String(band.presetAreaSqm));
                    setAreaTouched(false);
                    setCopyStatus('idle');
                  }}
                  className="inline-flex min-h-[44px] items-center rounded-lg border border-surface-700 bg-surface-800/80 px-2.5 py-1 font-mono text-xs text-surface-200 hover:border-primary-500/60 hover:text-primary-300 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {band.presetAreaSqm} m²
                </button>
              ))}
            </div>
          </div>

          {/* Optional Existing House GFA Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="second-dwelling-gfa-input"
              className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
            >
              Existing Main House GFA (m², Optional)
            </label>
            <input
              id="second-dwelling-gfa-input"
              type="number"
              inputMode="decimal"
              min={1}
              max={MAX_SECOND_DWELLING_EXISTING_GFA_SQM}
              step={10}
              value={rawGfa}
              onChange={(e) => {
                setRawGfa(e.target.value);
                setCopyStatus('idle');
              }}
              onBlur={() => setGfaTouched(true)}
              placeholder="Leave blank for 120 m² statutory ceiling"
              aria-invalid={gfaTouched && isGfaInvalid}
              className="w-full min-h-[44px] rounded-lg border border-border-control bg-surface-800 px-3 py-2 font-mono text-sm text-surface-50 placeholder:text-fg-placeholder transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            {gfaTouched && isGfaInvalid ? (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-xs font-medium text-state-error pt-1"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Existing house GFA must be a positive number up to{' '}
                  {MAX_SECOND_DWELLING_EXISTING_GFA_SQM.toLocaleString('en-ZA')}{' '}
                  m², or left blank.
                </span>
              </p>
            ) : (
              <p className="text-xs text-surface-300">
                When entered, the indicative second-dwelling floor cap is the
                lesser of 120 m² or 50% of your existing main house gross floor
                area.
              </p>
            )}
          </div>
        </div>

        {/* Parking Zone Selector */}
        <div className="space-y-2">
          <span
            id="second-dwelling-parking-label"
            className="block text-xs font-semibold uppercase tracking-wider text-surface-300"
          >
            Public Transport Parking Zone
          </span>
          <div
            role="radiogroup"
            aria-labelledby="second-dwelling-parking-label"
            className="grid gap-3 sm:grid-cols-3"
          >
            {PARKING_OPTIONS.map((opt) => {
              const selected = parkingZone === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => {
                    setParkingZone(opt.id);
                    setCopyStatus('idle');
                  }}
                  className={`min-h-[44px] rounded-lg border p-3 text-left transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    selected
                      ? 'border-primary-500 bg-primary-500/15 text-surface-50'
                      : 'border-surface-700 bg-surface-800/70 text-surface-200 hover:border-surface-600 hover:bg-surface-800'
                  }`}
                >
                  <div className="text-sm font-bold">{opt.label}</div>
                  <div className="mt-0.5 text-xs text-surface-300">
                    {opt.detail}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Results Section */}
      {evaluation && secondary ? (
        <div className="space-y-6">
          {/* Primary Right Banner */}
          <div className="rounded-xl border border-state-success/40 bg-state-success-bg p-5 flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="h-6 w-6 text-state-success shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-base sm:text-lg font-bold text-surface-50">
                    Second Dwelling Permitted as Primary Right ({evaluation.zoningCode})
                  </h2>
                  <span className="inline-flex items-center rounded-full border border-state-success/40 bg-surface-900 px-2.5 py-0.5 font-mono text-xs font-semibold text-state-success">
                    MPBL Section 35
                  </span>
                </div>
                <p className="text-xs sm:text-sm text-surface-200 leading-relaxed">
                  Under City of Cape Town Municipal Planning By-Law Section 35,
                  a second dwelling is an automatic primary right on{' '}
                  {evaluation.zoningCode} residential erven subject to DMS 2015
                  floor area, height, coverage, setback, and building plan
                  approval rules.
                </p>
              </div>
            </div>
          </div>

          {/* 4 Key Indicative Ceiling Cards */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Max Floor Area */}
            <div className="rounded-xl border border-surface-800 bg-surface-900 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-surface-300">
                <Ruler className="h-4 w-4 text-primary-400" aria-hidden="true" />
                <span>Second-Dwelling Cap</span>
              </div>
              <p
                data-testid="result-max-footprint"
                className="font-mono text-2xl font-extrabold text-surface-50"
              >
                {secondary.maxFootprintSqm.toLocaleString('en-ZA')} m²
              </p>
              <p className="text-xs text-surface-300">
                {isGfaConstrained && parsedGfa !== null
                  ? `Capped at 50% of ${parsedGfa.toLocaleString('en-ZA')} m² existing GFA`
                  : '120 m² statutory floor space maximum'}
              </p>
            </div>

            {/* Site Coverage */}
            <div className="rounded-xl border border-surface-800 bg-surface-900 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-surface-300">
                <Building2
                  className="h-4 w-4 text-primary-400"
                  aria-hidden="true"
                />
                <span>Site Coverage Ceiling</span>
              </div>
              <p
                data-testid="result-coverage"
                className="font-mono text-2xl font-extrabold text-surface-50"
              >
                {evaluation.coveragePct}%
              </p>
              <p className="text-xs text-surface-300">
                Up to{' '}
                <strong className="font-mono text-surface-100">
                  {evaluation.maxCoverageSqm.toLocaleString('en-ZA')} m²
                </strong>{' '}
                combined footprint ({activeBand?.label ?? 'Erf band'})
              </p>
            </div>

            {/* Height Ceilings */}
            <div className="rounded-xl border border-surface-800 bg-surface-900 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-surface-300">
                <Compass
                  className="h-4 w-4 text-primary-400"
                  aria-hidden="true"
                />
                <span>Height Limits</span>
              </div>
              <p
                data-testid="result-height"
                className="font-mono text-2xl font-extrabold text-surface-50"
              >
                {secondary.maxHeightWallPlateM.toFixed(1)}m /{' '}
                {secondary.maxHeightRoofM.toFixed(1)}m
              </p>
              <p className="text-xs text-surface-300">
                {secondary.maxHeightWallPlateM.toFixed(1)} m wall plate ·{' '}
                {secondary.maxHeightRoofM.toFixed(1)} m top of roof
              </p>
            </div>

            {/* Parking Requirement */}
            <div className="rounded-xl border border-surface-800 bg-surface-900 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-surface-300">
                <Car className="h-4 w-4 text-primary-400" aria-hidden="true" />
                <span>Parking ({evaluation.parkingStandard.zone})</span>
              </div>
              <p
                data-testid="result-parking"
                className="font-mono text-2xl font-extrabold text-surface-50"
              >
                {evaluation.parkingStandard.secondaryDwellingBays}{' '}
                {evaluation.parkingStandard.secondaryDwellingBays === 1
                  ? 'bay'
                  : 'bays'}
              </p>
              <p className="text-xs text-surface-300">
                {evaluation.parkingStandard.zone === 'PT2'
                  ? 'PT2 zero-bay parking relief applies (0 bays total)'
                  : `${evaluation.parkingStandard.totalBaysRequired} total on-site bays (main + second dwelling)`}
              </p>
            </div>
          </div>

          {/* Building Line Setbacks + 5-Tier Erf Schedule */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Setbacks Card */}
            <div className="rounded-xl border border-surface-800 bg-surface-900 p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-surface-50">
                  Indicative Building Line Setbacks
                </h3>
                <p className="text-xs text-surface-300 mt-0.5">
                  Based on a {evaluation.erfAreaSqm.toLocaleString('en-ZA')} m²{' '}
                  {evaluation.zoningCode} erf (max combined GFA ceiling{' '}
                  {evaluation.maxGfaSqm.toLocaleString('en-ZA')} m²).
                </p>
              </div>
              <dl className="grid grid-cols-3 gap-3">
                <div className="rounded-lg border border-surface-800 bg-surface-800/60 p-3 text-center">
                  <dt className="text-xs uppercase tracking-wider text-surface-300">
                    Street
                  </dt>
                  <dd
                    data-testid="result-street-setback"
                    className="mt-1 font-mono text-lg font-bold text-surface-50"
                  >
                    {evaluation.setbacks.streetSetbackM.toFixed(1)} m
                  </dd>
                </div>
                <div className="rounded-lg border border-surface-800 bg-surface-800/60 p-3 text-center">
                  <dt className="text-xs uppercase tracking-wider text-surface-300">
                    Common
                  </dt>
                  <dd
                    data-testid="result-common-setback"
                    className="mt-1 font-mono text-lg font-bold text-surface-50"
                  >
                    {evaluation.setbacks.commonSetbackM.toFixed(1)} m
                  </dd>
                </div>
                <div className="rounded-lg border border-surface-800 bg-surface-800/60 p-3 text-center">
                  <dt className="text-xs uppercase tracking-wider text-surface-300">
                    Rear
                  </dt>
                  <dd
                    data-testid="result-rear-setback"
                    className="mt-1 font-mono text-lg font-bold text-surface-50"
                  >
                    {evaluation.setbacks.rearSetbackM.toFixed(1)} m
                  </dd>
                </div>
              </dl>

              <div className="space-y-1.5 border-t border-surface-800 pt-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-surface-300">
                  Standard Statutory Conditions
                </p>
                <ul className="space-y-1.5 text-xs text-surface-200">
                  {secondary.conditions.map((condition) => (
                    <li key={condition} className="flex items-start gap-2">
                      <Check
                        className="h-3.5 w-3.5 text-primary-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{condition}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* 5-Tier Coverage & Setback Reference Table */}
            <div className="rounded-xl border border-surface-800 bg-surface-900 p-5 space-y-3">
              <div>
                <h3 className="text-sm font-bold text-surface-50">
                  5-Tier SR1 / SR2 Erf Coverage &amp; Setback Schedule
                </h3>
                <p className="text-xs text-surface-300 mt-0.5">
                  Active band highlighted for your{' '}
                  {evaluation.erfAreaSqm.toLocaleString('en-ZA')} m² erf.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <caption className="sr-only">
                    5-tier City of Cape Town SR1 and SR2 coverage and building
                    line setback schedule by erf extent
                  </caption>
                  <thead>
                    <tr className="border-b border-surface-800 text-surface-300 font-mono">
                      <th scope="col" className="py-2 pr-2 font-semibold">
                        Erf Extent
                      </th>
                      <th scope="col" className="py-2 px-2 font-semibold">
                        Coverage
                      </th>
                      <th scope="col" className="py-2 px-2 font-semibold">
                        Street
                      </th>
                      <th scope="col" className="py-2 pl-2 font-semibold">
                        Common / Rear
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-800/70">
                    {ERF_BAND_SCHEDULE.map((band) => {
                      const isActive = activeBand?.id === band.id;
                      return (
                        <tr
                          key={band.id}
                          className={
                            isActive
                              ? 'bg-primary-500/15 text-surface-50 font-semibold'
                              : 'text-surface-300'
                          }
                        >
                          <td className="py-2 pr-2 font-mono">{band.label}</td>
                          <td className="py-2 px-2 font-mono">
                            {band.coveragePct}%
                          </td>
                          <td className="py-2 px-2 font-mono">
                            {band.streetSetbackM.toFixed(1)} m
                          </td>
                          <td className="py-2 pl-2 font-mono">
                            {band.commonSetbackM.toFixed(1)} m /{' '}
                            {band.rearSetbackM.toFixed(1)} m
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div
          role="status"
          className="rounded-xl border border-surface-800 bg-surface-900 p-5 text-sm text-surface-300 flex items-center gap-2.5"
        >
          <Info className="h-4 w-4 text-primary-400 shrink-0" aria-hidden="true" />
          <span>
            Enter a valid positive erf area above to compute indicative SR1 or
            SR2 second-dwelling limits.
          </span>
        </div>
      )}

      {/* MPBL Item 139 Development Charges Advisory Callout */}
      <aside
        aria-label="MPBL Item 139 Development Charges Advisory"
        className="rounded-xl border border-state-warning/40 bg-state-warning-bg p-5 space-y-3"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle
            className="h-5 w-5 text-state-warning shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="space-y-2">
            <h3 className="text-sm font-bold text-surface-50">
              Development Charges Advisory (MPBL Item 139)
            </h3>
            <p className="text-xs sm:text-sm text-surface-200 leading-relaxed">
              Adding a second dwelling unit or net additional gross floor area
              may trigger statutory Development Charges (DCs) under City of Cape
              Town Municipal Planning By-Law Item 139 across 5 municipal
              engineering sectors:
            </p>
            <ul className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 text-xs text-surface-100">
              {DEVELOPMENT_CHARGES_SECTORS.map((sector) => (
                <li
                  key={sector.code}
                  className="flex items-center gap-2 rounded-md border border-surface-700/70 bg-surface-900/80 px-2.5 py-1.5"
                >
                  <span
                    className="h-1.5 w-1.5 rounded-full bg-state-warning shrink-0"
                    aria-hidden="true"
                  />
                  <span>{sector.label}</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-surface-300 leading-relaxed">
              Development Charges are statutory engineering capital
              contributions levied by the City of Cape Town. Actual monetary
              liability is determined solely by City of Cape Town civil
              engineering calculations during building plan approval and is not
              a CapeWise tariff estimate.
            </p>
          </div>
        </div>
      </aside>

      {/* Legal Rental Unit Upgrade Card (R450 Tier 2 PermitWise Pack) */}
      <section
        aria-label="Site-Specific Parcel Verification and Tier 2 Feasibility Pack"
        className="rounded-xl border border-primary-500/40 bg-surface-900 p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/15 px-3 py-1 text-xs font-semibold text-primary-300">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Ready to Build a Legal Rental Unit?</span>
            </div>
            <h3 className="text-lg font-bold text-surface-50">
              {tier2Spec.title}
            </h3>
            <p className="text-xs sm:text-sm text-surface-200 leading-relaxed">
              Manual screening cannot detect site-specific title-deed
              restrictions, Heritage Protection Overlay Zones (HPOZ), flood or
              wetland buffers, or Section 42 departure triggers. Open the live
              map to inspect your exact Cape Town parcel and unlock the{' '}
              <strong className="font-mono text-surface-50">
                R{tier2Spec.priceZar} one-time
              </strong>{' '}
              PermitWise feasibility dossier.
            </p>
            <p className="text-xs text-surface-300">{tier2Spec.summary}</p>
          </div>

          <div className="flex flex-col items-start sm:items-end gap-2 shrink-0">
            <div className="rounded-lg border border-surface-700 bg-surface-800 px-3.5 py-2 text-left sm:text-right">
              <div className="font-mono text-xl font-extrabold text-surface-50">
                R{tier2Spec.priceZar}
              </div>
              <div className="text-xs text-surface-300">
                One-time parcel pack · {tier2Spec.shortLabel}
              </div>
            </div>
            <Link
              to="/app/map"
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-primary-600 px-4 py-2.5 text-xs font-bold text-surface-50 hover:bg-primary-700 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <MapPin className="h-4 w-4" aria-hidden="true" />
              <span>Verify Parcel on Live Map</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <p className="border-t border-surface-800 pt-3 text-xs text-surface-300 leading-relaxed">
          {popiaNotice}
        </p>
      </section>

      {/* Statutory Advisory Disclaimer */}
      <div className="rounded-xl border border-surface-800 bg-surface-900/80 p-4 text-xs text-surface-300 flex items-start gap-2.5 leading-relaxed">
        <Info className="h-4 w-4 text-primary-400 shrink-0 mt-0.5" aria-hidden="true" />
        <p>
          <strong className="text-surface-100">Indicative Advisory Only:</strong>{' '}
          These figures are calculated client-side from standard City of Cape
          Town DMS 2015 SR1 and SR2 parameters and do not constitute a municipal
          zoning certificate, formal town planning advice, or an official
          Development Charges quote. Always confirm title deed conditions,
          overlay zones, and building plan requirements with the City of Cape
          Town or a registered town planner before committing capital.
        </p>
      </div>
    </section>
  );
};
