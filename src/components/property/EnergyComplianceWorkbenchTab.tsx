/**
 * ============================================================
 * FILE: src/components/property/EnergyComplianceWorkbenchTab.tsx
 * PURPOSE:
 *   Lazy-loaded Energy Compliance (DMRE EPC & SANS 10400-XA / EDGE)
 *   screening workbench tab mounted inside ParcelDetailPage.
 *
 * RESPONSIBILITIES:
 *   - Pre-populate permissible gross floor area (gfaM2) from
 *     calculateStatutoryBulk(), optional roof area from
 *     calculateRoofAreaM2() (UTM Zone 34S), and suburb electricity
 *     context from queryCctSuburbElectricityBilling()
 *   - Let users pick occupancy class (A1, A2, A3, G1), ownership
 *     (Public / Organ of State vs Private Commercial), net floor area
 *     override, and annual electricity consumption (or accept suburb proxy)
 *   - Display deterministic DMRE EPC threshold status, kWh/m2/yr intensity,
 *     indicative SANS 1544 A-G band, SANS 10400-XA solar offset score,
 *     EDGE 20% energy reduction estimate, and verified statutory citations
 *   - Allow authenticated users to export a Plain or Cryptographically
 *     Sealed advisory EPC PDF pack via POST /api/epc/reports/pack and
 *     surface the verifiable CW- short code
 *   - Display explicit fail-closed advisory disclaimers on screen
 *
 * ARCHITECTURE ROLE:
 *   Secondary ParcelDetailPage tab loaded on demand via React.lazy() so
 *   initial parcel summary visits remain lightweight and never bundle pdf-lib.
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/epcComplianceScreener
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk)
 *   - @/source_connectors/cctOpenDataClient (queryCctSuburbElectricityBilling)
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/blobDownload (downloadBlob)
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel EPC & SANS 10400-XA compliance screener.
 *
 * AI AGENT NOTES:
 *   - Styled exclusively with semantic design tokens from src/index.css
 *     (bg-canvas/elevated/muted/primary-fill, text-fg-primary/secondary/on-primary,
 *     border-border-default, state-*). Zero raw hex, slate/indigo/zinc/white/black.
 *   - Never present indicative screening outputs as a legal SANAS EPC.
 * ============================================================
 */

import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  CreditCard,
  Download,
  FileCheck2,
  Info,
  Loader2,
  ShieldCheck,
  Sun,
  Zap,
} from 'lucide-react';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  DOSSIER_TIERS,
  type DossierProfile,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  CAPE_TOWN_ZONE4_BASELINE_GHI_KWH_M2,
  COCT_ODP_SUBURB_TELEMETRY_NOTICE,
  EPC_ADVISORY_DISCLAIMER,
  EPC_OCCUPANCY_CLASSES,
  SANS_1544_BAND_SCALE,
  screenParcelEpcCompliance,
  type EpcEnergyBand,
  type EpcOccupancyClass,
  type EpcOwnershipType,
} from '@/services/permitwise/epcComplianceScreener';
import { calculateStatutoryBulk } from '@/services/ZoningEnvelopeMassingService';
import {
  queryCctSuburbElectricityBilling,
  type CctSuburbBillingSeries,
} from '@/source_connectors/cctOpenDataClient';
import type { Position2D } from '@/types/solar';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export interface EnergyComplianceWorkbenchTabProps {
  parcelId: string;
  erfNumber?: string | null;
  suburb?: string | null;
  zoningCode?: string | null;
  parcelAreaM2?: number | null;
  coordinates?: [number, number] | null; // EPSG:4326 [lng, lat]
  roofPolygonCoordinates?: Position2D[][];
  officialRollValue?: number | null;
  monthlyRatesZar?: number | null;
  isAuthenticated?: boolean;
}

const OCCUPANCY_OPTIONS: readonly EpcOccupancyClass[] = ['G1', 'A1', 'A2', 'A3'];

function getBandStyle(band: EpcEnergyBand): string {
  switch (band) {
    case 'A':
    case 'B':
    case 'C':
      return 'bg-state-success-bg text-state-success border-state-success-border';
    case 'D':
      return 'bg-state-info-bg text-state-info border-state-info-border';
    case 'E':
      return 'bg-state-warning-bg text-state-warning border-state-warning-border';
    case 'F':
    case 'G':
    default:
      return 'bg-state-error-bg text-state-error border-state-error-border';
  }
}

function parsePositiveNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function parseOptionalPositiveNumber(raw: string): { value: number | null; isInvalid: boolean } {
  const trimmed = raw.trim();
  if (!trimmed) return { value: null, isInvalid: false };
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return { value: null, isInvalid: true };
  }
  return { value: parsed, isInvalid: false };
}

export const EnergyComplianceWorkbenchTab: React.FC<EnergyComplianceWorkbenchTabProps> = ({
  parcelId,
  erfNumber,
  suburb,
  zoningCode,
  parcelAreaM2,
  coordinates,
  roofPolygonCoordinates,
  officialRollValue,
  monthlyRatesZar,
  isAuthenticated = false,
}) => {
  const [occupancyClass, setOccupancyClass] = useState<EpcOccupancyClass>('G1');
  const [ownershipType, setOwnershipType] = useState<EpcOwnershipType>('private');
  const [netFloorAreaInput, setNetFloorAreaInput] = useState<string>('');
  const [annualKwhInput, setAnnualKwhInput] = useState<string>('');
  const [roofAreaOverrideInput, setRoofAreaOverrideInput] = useState<string>('');
  const [annualGhiInput, setAnnualGhiInput] = useState<string>(
    String(CAPE_TOWN_ZONE4_BASELINE_GHI_KWH_M2)
  );

  // CoCT suburb electricity billing context (fail-closed)
  const [suburbBilling, setSuburbBilling] = useState<CctSuburbBillingSeries | null>(null);
  const [suburbLoading, setSuburbLoading] = useState<boolean>(false);

  // Export & commercial checkout state
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [exportingTier, setExportingTier] = useState<'PLAIN' | 'SEALED' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [requiresCheckoutUpgrade, setRequiresCheckoutUpgrade] = useState<boolean>(false);
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [checkoutProfile, setCheckoutProfile] = useState<DossierProfile>('EPC_COMPLIANCE_PACK');
  const [sealedResult, setSealedResult] = useState<{
    shortCode: string;
    sha256Digest: string;
    generatedAt: string;
  } | null>(null);

  const openCheckoutModal = (profile: DossierProfile) => {
    setCheckoutProfile(profile);
    setCheckoutOpen(true);
  };

  // Compute permissible statutory bulk GFA to pre-populate floor area placeholder/default
  const statutoryBulk = useMemo(() => {
    if (typeof parcelAreaM2 !== 'number' || !Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
      return null;
    }
    try {
      return calculateStatutoryBulk({
        parcelAreaM2,
        zoningCode: zoningCode || 'GB1',
      });
    } catch {
      return null;
    }
  }, [parcelAreaM2, zoningCode]);

  // Load CoCT suburb electricity billing context when suburb is known
  useEffect(() => {
    if (!suburb || !suburb.trim()) {
      setSuburbBilling(null);
      return;
    }
    let cancelled = false;
    setSuburbLoading(true);
    void (async () => {
      try {
        const series = await queryCctSuburbElectricityBilling(suburb);
        if (!cancelled) {
          setSuburbBilling(series);
        }
      } catch {
        if (!cancelled) {
          setSuburbBilling(null);
        }
      } finally {
        if (!cancelled) {
          setSuburbLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [suburb]);

  const floorAreaParsed = parseOptionalPositiveNumber(netFloorAreaInput);
  const parsedFloorOverride = floorAreaParsed.value;
  const isFloorAreaInvalid = floorAreaParsed.isInvalid;
  const parsedAnnualKwh = parsePositiveNumber(annualKwhInput);
  const parsedRoofOverride = parsePositiveNumber(roofAreaOverrideInput);
  const parsedAnnualGhi = parsePositiveNumber(annualGhiInput);

  // Deterministic EPC & SANS 10400-XA screening
  const screeningState = useMemo(() => {
    if (isFloorAreaInvalid) {
      return {
        result: null,
        error: 'Net floor area must be a positive number greater than 0 m².',
      };
    }

    const effectiveParcelArea =
      typeof parcelAreaM2 === 'number' && Number.isFinite(parcelAreaM2) && parcelAreaM2 > 0
        ? parcelAreaM2
        : null;

    if (parsedFloorOverride === null && effectiveParcelArea === null) {
      return {
        result: null,
        error: 'Enter a positive net floor area in square metres to run the EPC screening.',
      };
    }

    try {
      const result = screenParcelEpcCompliance({
        occupancyClass,
        ownershipType,
        netFloorAreaM2Override: parsedFloorOverride,
        parcelAreaM2: effectiveParcelArea,
        zoningCode: zoningCode || 'GB1',
        annualElectricityKwh: parsedAnnualKwh,
        suburbBillingSeries: suburbBilling,
        roofPolygonCoordinates,
        roofAreaM2Override: parsedRoofOverride,
        annualGhKwhM2Override: parsedAnnualGhi,
      });
      return { result, error: null };
    } catch (err: unknown) {
      return {
        result: null,
        error: err instanceof Error ? err.message : 'Unable to evaluate EPC compliance inputs.',
      };
    }
  }, [
    isFloorAreaInvalid,
    occupancyClass,
    ownershipType,
    parsedFloorOverride,
    parcelAreaM2,
    zoningCode,
    parsedAnnualKwh,
    suburbBilling,
    roofPolygonCoordinates,
    parsedRoofOverride,
    parsedAnnualGhi,
  ]);

  const screening = screeningState.result;

  const handleUseSuburbProxy = () => {
    if (screening?.suburbBenchmark) {
      setAnnualKwhInput(String(screening.suburbBenchmark.estimatedBuildingAnnualKwh));
    }
  };

  const handleExportPack = async (tier: 'PLAIN' | 'SEALED') => {
    if (!screening) return;
    setExportingTier(tier);
    setExportError(null);
    if (tier === 'SEALED') {
      setSealedResult(null);
    }

    try {
      const resolvedCoords: [number, number] =
        coordinates &&
        Number.isFinite(coordinates[0]) &&
        Number.isFinite(coordinates[1]) &&
        !(coordinates[0] === 0 && coordinates[1] === 0)
          ? coordinates
          : [18.4241, -33.9249];

      const response = await fetchWithAuthRetry('/api/epc/reports/pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tier,
          parcelId,
          erfNumber: erfNumber || parcelId,
          allotmentArea: suburb || 'Cape Town',
          zoningCode: zoningCode || 'GB1',
          valuationZar: typeof officialRollValue === 'number' ? officialRollValue : 0,
          monthlyRatesZar: typeof monthlyRatesZar === 'number' ? monthlyRatesZar : 0,
          coordinates: resolvedCoords,
          occupancyClass: screening.occupancyClass,
          ownershipType: screening.ownershipType,
          netFloorAreaM2: screening.netFloorAreaM2,
          parcelAreaM2: typeof parcelAreaM2 === 'number' ? parcelAreaM2 : undefined,
          annualElectricityKwh: screening.annualElectricityKwh,
          roofAreaM2: screening.solarOffset.roofAreaM2,
          annualGhKwhM2: screening.solarOffset.annualGhKwhM2,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        if (response.status === 402) {
          setRequiresCheckoutUpgrade(true);
        }
        throw new Error(payload?.error || `Export failed with status ${response.status}`);
      }
      setRequiresCheckoutUpgrade(false);

      if (payload?.pdfBase64) {
        const binary = atob(payload.pdfBase64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const suffix = tier === 'SEALED' && payload.shortCode ? `-${payload.shortCode}` : '-plain';
        downloadBlob(blob, `capewise-epc-advisory-${erfNumber || parcelId}${suffix}.pdf`);
      }

      if (tier === 'SEALED' && payload?.shortCode && payload?.sha256Digest) {
        setSealedResult({
          shortCode: payload.shortCode,
          sha256Digest: payload.sha256Digest,
          generatedAt: payload.generatedAt || new Date().toISOString(),
        });
      }
    } catch (err: unknown) {
      setExportError(
        err instanceof Error ? err.message : 'Unable to generate the advisory EPC PDF pack.'
      );
    } finally {
      setExportingTier(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Mandatory Fail-Closed Advisory Disclaimer */}
      <div
        role="note"
        aria-label="Advisory EPC screening disclaimer"
        className="rounded-lg border border-state-warning-border bg-state-warning-bg p-4 flex items-start gap-3"
      >
        <AlertTriangle className="w-5 h-5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
        <div className="space-y-1 text-sm">
          <p className="font-semibold text-state-warning">
            Indicative Advisory Screening Only — Not a Legal SANAS EPC
          </p>
          <p className="text-fg-primary leading-relaxed">{EPC_ADVISORY_DISCLAIMER}</p>
        </div>
      </div>

      {/* Section 1: Screening Inputs */}
      <section
        aria-labelledby="epc-inputs-heading"
        className="rounded-lg border border-border-default bg-elevated p-6 shadow-elevation-1 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-default pb-4">
          <div>
            <h2
              id="epc-inputs-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <Zap className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>DMRE EPC &amp; SANS 10400-XA Compliance Screener</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Cape Town Climatic Zone 4 (Temperate Coastal)
              {erfNumber ? ` — ERF ${erfNumber}` : ''}
              {suburb ? ` (${suburb})` : ''}.
            </p>
          </div>
          {screening && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${
                screening.mandatoryEpcTriggered
                  ? 'bg-state-warning-bg text-state-warning border-state-warning-border'
                  : 'bg-state-success-bg text-state-success border-state-success-border'
              }`}
            >
              {screening.mandatoryEpcTriggered ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{screening.mandatoryStatusLabel}</span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Occupancy Class */}
          <div className="space-y-1.5">
            <label htmlFor="epc-occupancy-class" className="block text-sm font-medium text-fg-primary">
              SANS 10400 Occupancy Class
            </label>
            <select
              id="epc-occupancy-class"
              value={occupancyClass}
              onChange={(e) => setOccupancyClass(e.target.value as EpcOccupancyClass)}
              className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {OCCUPANCY_OPTIONS.map((code) => (
                <option key={code} value={code}>
                  {EPC_OCCUPANCY_CLASSES[code].label}
                </option>
              ))}
            </select>
            <p className="text-xs text-fg-secondary">
              {EPC_OCCUPANCY_CLASSES[occupancyClass].description}
            </p>
          </div>

          {/* Ownership Category */}
          <div className="space-y-1.5">
            <span id="epc-ownership-label" className="block text-sm font-medium text-fg-primary">
              Building Ownership Category
            </span>
            <div
              role="group"
              aria-labelledby="epc-ownership-label"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                aria-pressed={ownershipType === 'private'}
                onClick={() => setOwnershipType('private')}
                className={`min-h-[44px] rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  ownershipType === 'private'
                    ? 'bg-primary-fill text-fg-on-primary border-primary-600'
                    : 'bg-canvas text-fg-primary border-border-control hover:bg-muted'
                }`}
              >
                Private (&gt;2,000 m²)
              </button>
              <button
                type="button"
                aria-pressed={ownershipType === 'public'}
                onClick={() => setOwnershipType('public')}
                className={`min-h-[44px] rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  ownershipType === 'public'
                    ? 'bg-primary-fill text-fg-on-primary border-primary-600'
                    : 'bg-canvas text-fg-primary border-border-control hover:bg-muted'
                }`}
              >
                Public (&gt;1,000 m²)
              </button>
            </div>
            <p className="text-xs text-fg-secondary">
              DMRE GN 700 thresholds: &gt;1,000 m² for organs of state, &gt;2,000 m² for private A1/A2/A3/G1.
            </p>
          </div>

          {/* Net Floor Area (m2) */}
          <div className="space-y-1.5">
            <label htmlFor="epc-net-floor-area" className="block text-sm font-medium text-fg-primary">
              Net Floor Area (m²)
            </label>
            <input
              id="epc-net-floor-area"
              type="number"
              min="1"
              step="10"
              value={netFloorAreaInput}
              onChange={(e) => setNetFloorAreaInput(e.target.value)}
              aria-invalid={isFloorAreaInvalid}
              aria-describedby={isFloorAreaInvalid ? 'epc-screening-error' : undefined}
              placeholder={
                statutoryBulk
                  ? `Permissible GFA proxy: ${statutoryBulk.gfaM2.toLocaleString('en-ZA')} m²`
                  : 'Enter net floor area in m²'
              }
              className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <p className="text-xs text-fg-secondary">
              {statutoryBulk
                ? `Pre-populated from permissible statutory bulk (${statutoryBulk.zoningCode}: ${statutoryBulk.gfaM2.toLocaleString('en-ZA')} m² GFA). Enter measured net floor area to override.`
                : 'Enter measured building net floor area in square metres.'}
            </p>
          </div>

          {/* Annual Electricity Consumption (kWh/yr) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="epc-annual-kwh" className="block text-sm font-medium text-fg-primary">
                Annual Electricity Consumption (kWh/yr)
              </label>
              {screening?.suburbBenchmark && (
                <button
                  type="button"
                  onClick={handleUseSuburbProxy}
                  className="inline-flex min-h-6 items-center text-xs font-semibold text-primary-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Use {screening.suburbBenchmark.suburb} proxy
                </button>
              )}
            </div>
            <input
              id="epc-annual-kwh"
              type="number"
              min="1"
              step="1000"
              value={annualKwhInput}
              onChange={(e) => setAnnualKwhInput(e.target.value)}
              placeholder={
                screening
                  ? `Default benchmark: ${screening.annualElectricityKwh.toLocaleString('en-ZA')} kWh/yr`
                  : 'Enter 12-month electricity total in kWh'
              }
              className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <p className="text-xs text-fg-secondary">
              {suburbLoading
                ? `Loading ${suburb} municipal electricity baseline...`
                : screening?.suburbBenchmark
                  ? `Suburb electricity baseline available for ${screening.suburbBenchmark.suburb} (${screening.suburbBenchmark.monthsSampled} months sampled).`
                  : 'Leave blank to use Cape Town Climatic Zone 4 occupancy benchmark.'}
            </p>
          </div>

          {/* Optional Roof Area Override */}
          <div className="space-y-1.5">
            <label htmlFor="epc-roof-area" className="block text-sm font-medium text-fg-primary">
              Rooftop Area for PV Offset (m², optional)
            </label>
            <input
              id="epc-roof-area"
              type="number"
              min="1"
              step="10"
              value={roofAreaOverrideInput}
              onChange={(e) => setRoofAreaOverrideInput(e.target.value)}
              placeholder={
                screening
                  ? `Auto: ${screening.solarOffset.roofAreaM2.toLocaleString('en-ZA')} m²`
                  : 'Auto-calculated from parcel footprint'
              }
              className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>

          {/* Annual GHI Irradiance */}
          <div className="space-y-1.5">
            <label htmlFor="epc-annual-ghi" className="block text-sm font-medium text-fg-primary">
              Annual Solar Irradiance GHI (kWh/m²/yr)
            </label>
            <input
              id="epc-annual-ghi"
              type="number"
              min="500"
              max="3000"
              step="10"
              value={annualGhiInput}
              onChange={(e) => setAnnualGhiInput(e.target.value)}
              className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
          </div>
        </div>

        {screeningState.error && (
          <div
            id="epc-screening-error"
            role="alert"
            className="rounded-md border border-state-error-border bg-state-error-bg p-3 text-sm text-state-error"
          >
            {screeningState.error}
          </div>
        )}
      </section>

      {/* Section 2: Screening Outputs */}
      {screening && (
        <>
          <section
            aria-labelledby="epc-results-heading"
            className="rounded-lg border border-border-default bg-elevated p-6 shadow-elevation-1 space-y-5"
          >
            <h2
              id="epc-results-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <Building2 className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
              <span>Indicative SANS 1544 Energy Rating &amp; Threshold Summary</span>
            </h2>

            <p className="text-sm text-fg-primary leading-relaxed">
              {screening.mandatoryStatusReason}
            </p>

            {/* Primary KPI Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  Indicative SANS 1544 Band
                </span>
                <div className="flex items-baseline gap-2">
                  <span
                    className={`inline-flex items-center justify-center rounded-md border px-2.5 py-0.5 text-2xl font-bold ${getBandStyle(
                      screening.indicativeBand
                    )}`}
                  >
                    {screening.indicativeBand}
                  </span>
                  <span className="text-xs text-fg-secondary">
                    ({screening.referenceRatio}× Zone 4 ref)
                  </span>
                </div>
                <span className="text-xs text-fg-secondary block">
                  Advisory only — not a SANAS EPC
                </span>
              </div>

              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  Annual Energy Intensity
                </span>
                <span className="text-2xl font-bold text-fg-primary font-mono block">
                  {screening.energyIntensityKwhM2Yr}{' '}
                  <span className="text-xs font-normal text-fg-secondary">kWh/m²/yr</span>
                </span>
                <span className="text-xs text-fg-secondary block">
                  Zone 4 Reference: {screening.zone4ReferenceKwhM2Yr} kWh/m²/yr
                </span>
              </div>

              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  Screened Net Floor Area
                </span>
                <span className="text-2xl font-bold text-fg-primary font-mono block">
                  {screening.netFloorAreaM2.toLocaleString('en-ZA')}{' '}
                  <span className="text-xs font-normal text-fg-secondary">m²</span>
                </span>
                <span className="text-xs text-fg-secondary block">
                  Threshold: &gt;{screening.applicableThresholdM2.toLocaleString('en-ZA')} m² (
                  {screening.ownershipType})
                </span>
              </div>
            </div>

            {/* Visual A-G Band Scale */}
            <div className="space-y-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-fg-secondary block">
                Indicative SANS 1544 A–G Scale (Climatic Zone 4)
              </span>
              <div className="grid grid-cols-7 gap-1.5" role="list" aria-label="SANS 1544 A to G bands">
                {SANS_1544_BAND_SCALE.map((item) => {
                  const isActive = item.band === screening.indicativeBand;
                  return (
                    <div
                      key={item.band}
                      role="listitem"
                      aria-current={isActive ? 'true' : undefined}
                      className={`rounded-md border py-2 text-center text-xs font-bold transition-all ${
                        isActive
                          ? `${getBandStyle(item.band)} ring-2 ring-[var(--focus-ring)]`
                          : 'bg-canvas text-fg-secondary border-border-default'
                      }`}
                    >
                      {item.band}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Section 3: SANS 10400-XA Solar Offset & EDGE 20% Readiness */}
          <section
            aria-labelledby="epc-solar-heading"
            className="rounded-lg border border-border-default bg-elevated p-6 shadow-elevation-1 space-y-5"
          >
            <h2
              id="epc-solar-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <Sun className="w-5 h-5 text-state-warning shrink-0" aria-hidden="true" />
              <span>SANS 10400-XA Rooftop Solar Offset &amp; EDGE 20% Readiness</span>
            </h2>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  SANS 10400-XA Solar Offset Score
                </span>
                <span className="text-2xl font-bold text-fg-primary font-mono block">
                  {screening.solarOffset.sans10400XaSolarOffsetScore}/100
                </span>
                <span className="text-xs text-fg-secondary block">
                  {screening.solarOffset.solarOffsetPercent}% of annual demand offset (
                  {screening.solarOffset.estimatedAnnualPvKwh.toLocaleString('en-ZA')} kWh/yr PV)
                </span>
              </div>

              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  Net Intensity After PV Offset
                </span>
                <span className="text-2xl font-bold text-fg-primary font-mono block">
                  {screening.solarOffset.netEnergyIntensityKwhM2Yr}{' '}
                  <span className="text-xs font-normal text-fg-secondary">kWh/m²/yr</span>
                </span>
                <span className="text-xs text-fg-secondary block">
                  Usable roof: {screening.solarOffset.usableRoofAreaM2.toLocaleString('en-ZA')} m² @{' '}
                  {screening.solarOffset.annualGhKwhM2} kWh/m²/yr
                </span>
              </div>

              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  EDGE 20% Energy Reduction Estimate
                </span>
                <span
                  className={`text-2xl font-bold font-mono block ${
                    screening.solarOffset.edge20PercentReady
                      ? 'text-state-success'
                      : 'text-state-warning'
                  }`}
                >
                  {screening.solarOffset.edgeEnergyReductionPercent}%
                </span>
                <span className="text-xs text-fg-secondary block">
                  {screening.solarOffset.edge20PercentReady
                    ? 'Indicatively meets 20% EDGE energy threshold'
                    : 'Additional envelope / HVAC efficiency needed for 20% target'}
                </span>
              </div>
            </div>

            <p className="text-xs text-fg-secondary flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 mt-0.5 text-primary-600" aria-hidden="true" />
              <span>{COCT_ODP_SUBURB_TELEMETRY_NOTICE}</span>
            </p>
          </section>

          {/* Section 4: Export Sealed or Plain Advisory Pack */}
          <section
            aria-labelledby="epc-export-heading"
            className="rounded-lg border border-border-default bg-elevated p-6 shadow-elevation-1 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2
                  id="epc-export-heading"
                  className="text-lg font-semibold text-fg-primary flex items-center gap-2"
                >
                  <ShieldCheck className="w-5 h-5 text-primary-600 shrink-0" aria-hidden="true" />
                  <span>Export Advisory Energy Compliance Pack</span>
                </h2>
                <p className="text-xs text-fg-secondary mt-1">
                  Generate an unsealed exploratory PDF or a cryptographically sealed advisory pack
                  with a verifiable CapeWise short code.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {isAuthenticated ? (
                  <>
                    <button
                      type="button"
                      disabled={exportingTier !== null}
                      onClick={() => handleExportPack('PLAIN')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-border-control bg-canvas px-4 py-2 text-sm font-semibold text-fg-primary hover:bg-muted disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {exportingTier === 'PLAIN' ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Download className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>Export Plain Advisory PDF</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingTier !== null}
                      onClick={() => handleExportPack('SEALED')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-fill px-4 py-2 text-sm font-semibold text-fg-on-primary hover:bg-primary-hover disabled:opacity-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      {exportingTier === 'SEALED' ? (
                        <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                      )}
                      <span>Export Sealed Energy Pack</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      data-testid="epc-workbench-checkout-cta"
                      onClick={() => openCheckoutModal('EPC_COMPLIANCE_PACK')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-primary-fill px-4 py-2 text-sm font-semibold text-fg-on-primary hover:bg-primary-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <CreditCard className="w-4 h-4" aria-hidden="true" />
                      <span>
                        Order Sealed {DOSSIER_TIERS.EPC_COMPLIANCE_PACK.shortLabel}
                      </span>
                    </button>
                    <button
                      type="button"
                      data-testid="epc-workbench-tier2-cta"
                      onClick={() => openCheckoutModal('TIER_2_FEASIBILITY')}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md border border-border-control bg-canvas px-4 py-2 text-sm font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <FileCheck2 className="w-4 h-4" aria-hidden="true" />
                      <span>Bundle {DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel}</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {!isAuthenticated && (
              <p className="text-xs text-fg-secondary">
                Order a one-time sealed EPC Certificate-Readiness Pack (R
                {DOSSIER_TIERS.EPC_COMPLIANCE_PACK.priceZar}) without creating an account, or sign
                in to use your workspace export quota.
              </p>
            )}

            {isAuthenticated && requiresCheckoutUpgrade && (
              <div
                role="status"
                className="rounded-md border border-state-warning-border bg-state-warning-bg p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <span className="text-fg-primary">
                  Your workspace export quota is exhausted or inactive. Purchase a one-time sealed
                  EPC pack for this parcel to download immediately.
                </span>
                <button
                  type="button"
                  data-testid="epc-workbench-quota-checkout-cta"
                  onClick={() => openCheckoutModal('EPC_COMPLIANCE_PACK')}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-md bg-primary-fill px-3.5 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-hover transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <CreditCard className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Order {DOSSIER_TIERS.EPC_COMPLIANCE_PACK.shortLabel}</span>
                </button>
              </div>
            )}

            {exportError && (
              <div
                role="alert"
                className="rounded-md border border-state-error-border bg-state-error-bg p-3 text-sm text-state-error"
              >
                {exportError}
              </div>
            )}

            {sealedResult && (
              <div
                role="status"
                className="rounded-md border border-state-success-border bg-state-success-bg p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-state-success">
                    Advisory Energy Pack Sealed — Verification Code: {sealedResult.shortCode}
                  </p>
                  <p className="text-xs text-fg-secondary font-mono">
                    SHA-256: {sealedResult.sha256Digest.slice(0, 24)}…
                  </p>
                </div>
                <Link
                  to={`/verify/${encodeURIComponent(sealedResult.shortCode)}`}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-md border border-state-success-border bg-canvas px-3 py-2 text-xs font-semibold text-state-success hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Verify Seal
                </Link>
              </div>
            )}
          </section>

          {/* Section 5: Verified Statutory Citations */}
          <section
            aria-labelledby="epc-citations-heading"
            className="rounded-lg border border-border-default bg-elevated p-6 shadow-elevation-1 space-y-3"
          >
            <h2 id="epc-citations-heading" className="text-sm font-semibold uppercase tracking-wider text-fg-secondary">
              Verified Statutory Citations
            </h2>
            <dl className="space-y-3 text-sm">
              <div className="rounded-md border border-border-default bg-muted p-3">
                <dt className="font-semibold text-fg-primary">
                  {screening.citations.sans1544.checklistLabel}
                </dt>
                <dd className="text-xs text-fg-secondary mt-1">
                  {screening.citations.sans1544.fullCitation}
                </dd>
              </div>
              <div className="rounded-md border border-border-default bg-muted p-3">
                <dt className="font-semibold text-fg-primary">
                  {screening.citations.sans10400Xa.checklistLabel}
                </dt>
                <dd className="text-xs text-fg-secondary mt-1">
                  {screening.citations.sans10400Xa.fullCitation}
                </dd>
              </div>
            </dl>
          </section>
        </>
      )}

      {checkoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={checkoutOpen}
            onClose={() => setCheckoutOpen(false)}
            user={user}
            erfNumber={erfNumber || ''}
            suburb={suburb || ''}
            initialProfile={checkoutProfile}
            initialPrivacyMode="no_pi"
            metadata={
              screening
                ? {
                    occupancyClass: screening.occupancyClass,
                    ownershipType: screening.ownershipType,
                    netFloorAreaM2: screening.netFloorAreaM2,
                    ...(parsedAnnualKwh !== null ? { annualElectricityKwh: parsedAnnualKwh } : {}),
                  }
                : undefined
            }
            onComplete={(result) => {
              setSealedResult({
                shortCode: result.shortCode,
                sha256Digest: result.sealId,
                generatedAt: new Date().toISOString(),
              });
              setRequiresCheckoutUpgrade(false);
              setExportError(null);
              setCheckoutOpen(false);
            }}
          />
        </Suspense>
      )}
    </div>
  );
};
