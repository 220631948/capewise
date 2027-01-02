/**
 * ============================================================
 * FILE: src/components/property/EnergyComplianceWorkbenchTab.tsx
 * PURPOSE:
 *   Lazy-loaded Energy Compliance (DMRE EPC GN R700 & SANS 10400-XA / EDGE)
 *   screening workbench tab mounted inside ParcelDetailPage.
 *
 * RESPONSIBILITIES:
 *   - Require explicit measured net floor area and GN R700 operational
 *     eligibility confirmation (in operation >= 2 years, no major renovation
 *     within 2 years); display permissible zoning bulk strictly as a
 *     non-binding reference hint only when verified DMS zoning exists
 *   - Never silently fall back missing zoningCode to 'GB1' or copy
 *     permissible statutory bulk GFA into measured net floor area
 *   - Display deterministic DMRE EPC status ('mandatory_triggered',
 *     'exempt_operational_period', 'below_threshold', or 'indeterminate'),
 *     kWh/m2/yr intensity, indicative SANS 1544 A-G band, standalone CoCT
 *     suburb telemetry context, fail-closed rooftop PV / EDGE 20% estimates,
 *     SANS 10400-XA Regulation XA2 hot-water & thermal envelope checklist,
 *     and verified statutory citations
 *   - Gate Cryptographically Sealed advisory EPC PDF export via
 *     POST /api/epc/reports/pack until measured net floor area, operational
 *     eligibility, and verified zoning are confirmed; surface the verifiable
 *     CW- short code
 *   - Display explicit fail-closed advisory disclaimers on screen
 *
 * ARCHITECTURE ROLE:
 *   Secondary ParcelDetailPage tab loaded on demand via React.lazy() so
 *   initial parcel summary visits remain lightweight and never bundle pdf-lib.
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/epcComplianceScreener
 *   - @/services/ZoningEnvelopeMassingService (calculateStatutoryBulk, findExactDmsZoningParams)
 *   - @/source_connectors/cctOpenDataClient (queryCctSuburbElectricityBilling)
 *   - @/utils/apiConfig (fetchWithAuthRetry)
 *   - @/utils/blobDownload (downloadBlob)
 *   - lucide-react
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Rebuilt for GN R700 inclusive thresholds (>= 1,000 / >= 2,000 m²),
 *     operational eligibility inputs, fail-closed zoning/NFA/PV handling, standalone
 *     suburb telemetry context, SANS 10400-XA Regulation XA2 checklist, and gated
 *     sealed PDF export.
 *   - 2026-12-30: Created for parcel EPC & SANS 10400-XA compliance screener.
 *
 * AI AGENT NOTES:
 *   - Styled exclusively with semantic design tokens from src/index.css
 *     (bg-canvas/elevated/muted/primary-fill, text-fg-primary/secondary/on-primary,
 *     border-border-default/control, state-*). Zero raw hex, slate/indigo/zinc/white/black.
 *   - Never present indicative screening outputs as a legal SANAS EPC.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileCheck2,
  Info,
  Loader2,
  ShieldCheck,
  Sun,
  Zap,
} from 'lucide-react';
import {
  CAPE_TOWN_ZONE4_BASELINE_GHI_KWH_M2,
  COCT_ODP_SUBURB_TELEMETRY_NOTICE,
  EPC_ADVISORY_DISCLAIMER,
  EPC_OCCUPANCY_CLASSES,
  SANS_1544_BAND_SCALE,
  screenParcelEpcCompliance,
  type EpcEnergyBand,
  type EpcMandatoryStatus,
  type EpcOccupancyClass,
  type EpcOwnershipType,
} from '@/services/permitwise/epcComplianceScreener';
import {
  calculateStatutoryBulk,
  findExactDmsZoningParams,
} from '@/services/ZoningEnvelopeMassingService';
import {
  queryCctSuburbElectricityBilling,
  type CctSuburbBillingSeries,
} from '@/source_connectors/cctOpenDataClient';
import type { Position2D } from '@/types/solar';
import { fetchWithAuthRetry } from '@/utils/apiConfig';
import { downloadBlob } from '@/utils/blobDownload';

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

function getMandatoryStatusBadgeStyle(status: EpcMandatoryStatus): string {
  switch (status) {
    case 'mandatory_triggered':
      return 'bg-state-warning-bg text-state-warning border-state-warning-border';
    case 'exempt_operational_period':
    case 'below_threshold':
      return 'bg-state-success-bg text-state-success border-state-success-border';
    case 'indeterminate':
    default:
      return 'bg-state-info-bg text-state-info border-state-info-border';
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
  const [inOperationAtLeast2Years, setInOperationAtLeast2Years] = useState<boolean | null>(null);
  const [majorRenovationWithin2Years, setMajorRenovationWithin2Years] = useState<boolean | null>(
    null
  );
  const [netFloorAreaInput, setNetFloorAreaInput] = useState<string>('');
  const [annualKwhInput, setAnnualKwhInput] = useState<string>('');
  const [roofAreaOverrideInput, setRoofAreaOverrideInput] = useState<string>('');
  const [annualGhiInput, setAnnualGhiInput] = useState<string>(
    String(CAPE_TOWN_ZONE4_BASELINE_GHI_KWH_M2)
  );

  // CoCT suburb electricity billing context (fail-closed, standalone contextual telemetry only)
  const [suburbBilling, setSuburbBilling] = useState<CctSuburbBillingSeries | null>(null);
  const [suburbLoading, setSuburbLoading] = useState<boolean>(false);

  // Export state
  const [exportingTier, setExportingTier] = useState<'PLAIN' | 'SEALED' | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [sealedResult, setSealedResult] = useState<{
    shortCode: string;
    sha256Digest: string;
    generatedAt: string;
  } | null>(null);

  // Verify zoning strictly without falling back to 'GB1'
  const verifiedZoningCode = useMemo(() => {
    if (typeof zoningCode !== 'string' || !zoningCode.trim()) return null;
    const match = findExactDmsZoningParams(zoningCode.trim());
    return match ? match.code : null;
  }, [zoningCode]);

  // Compute permissible statutory bulk strictly as a non-binding reference hint when verified zoning exists
  const statutoryBulkHint = useMemo(() => {
    if (
      verifiedZoningCode === null ||
      typeof parcelAreaM2 !== 'number' ||
      !Number.isFinite(parcelAreaM2) ||
      parcelAreaM2 <= 0
    ) {
      return null;
    }
    try {
      return calculateStatutoryBulk({
        parcelAreaM2,
        zoningCode: verifiedZoningCode,
      });
    } catch {
      return null;
    }
  }, [parcelAreaM2, verifiedZoningCode]);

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

  // Deterministic EPC & SANS 10400-XA screening (fail-closed)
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

    try {
      const result = screenParcelEpcCompliance({
        occupancyClass,
        ownershipType,
        netFloorAreaM2Override: parsedFloorOverride,
        inOperationAtLeast2Years,
        majorRenovationWithin2Years,
        parcelAreaM2: effectiveParcelArea,
        zoningCode: zoningCode ?? null,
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
    inOperationAtLeast2Years,
    majorRenovationWithin2Years,
    parcelAreaM2,
    zoningCode,
    parsedAnnualKwh,
    suburbBilling,
    roofPolygonCoordinates,
    parsedRoofOverride,
    parsedAnnualGhi,
  ]);

  const screening = screeningState.result;

  const handleExportPack = async (tier: 'PLAIN' | 'SEALED') => {
    if (!screening) return;
    if (tier === 'SEALED' && !screening.sealedExportEligible) {
      setExportError(
        `Cannot seal advisory pack: ${screening.sealedExportBlockers.join(' ')}`
      );
      return;
    }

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
          zoningCode: screening.verifiedZoningCode ?? undefined,
          valuationZar: typeof officialRollValue === 'number' ? officialRollValue : 0,
          monthlyRatesZar: typeof monthlyRatesZar === 'number' ? monthlyRatesZar : 0,
          coordinates: resolvedCoords,
          occupancyClass: screening.occupancyClass,
          ownershipType: screening.ownershipType,
          netFloorAreaM2: screening.netFloorAreaM2 ?? undefined,
          inOperationAtLeast2Years: screening.inOperationAtLeast2Years,
          majorRenovationWithin2Years: screening.majorRenovationWithin2Years,
          parcelAreaM2: typeof parcelAreaM2 === 'number' ? parcelAreaM2 : undefined,
          annualElectricityKwh: screening.annualElectricityKwh ?? undefined,
          roofPolygonCoordinates,
          roofAreaM2: screening.solarOffset.roofAreaM2 ?? undefined,
          annualGhKwhM2: screening.solarOffset.annualGhKwhM2 ?? undefined,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload?.error || `Export failed with status ${response.status}`);
      }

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
              <span>DMRE EPC (GN R700) &amp; SANS 10400-XA Compliance Screener</span>
            </h2>
            <p className="text-xs text-fg-secondary mt-1">
              Cape Town Climatic Zone 4 (Temperate Coastal)
              {erfNumber ? ` — ERF ${erfNumber}` : ''}
              {suburb ? ` (${suburb})` : ''}
              {verifiedZoningCode ? ` · Zoning: ${verifiedZoningCode}` : ' · Zoning: Unverified'}.
            </p>
          </div>
          {screening && (
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold ${getMandatoryStatusBadgeStyle(
                screening.mandatoryStatus
              )}`}
            >
              {screening.mandatoryStatus === 'mandatory_triggered' ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : screening.mandatoryStatus === 'indeterminate' ? (
                <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{screening.mandatoryStatusLabel}</span>
            </span>
          )}
        </div>

        {verifiedZoningCode === null && (
          <div
            role="note"
            className="rounded-md border border-state-info-border bg-state-info-bg p-3 text-xs text-fg-primary flex items-start gap-2"
          >
            <Info className="w-4 h-4 text-state-info shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Parcel zoning is missing or unverified. CapeWise will not assume a fallback zone or
              fabricate permissible bulk, and sealed PDF export remains disabled until verified DMS
              zoning metadata is available.
            </span>
          </div>
        )}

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
                Private (≥2,000 m²)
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
                Public (≥1,000 m²)
              </button>
            </div>
            <p className="text-xs text-fg-secondary">
              DMRE GN R700 inclusive thresholds: at least 1,000 m² for organs of state, at least
              2,000 m² for private A1/A2/A3/G1 buildings.
            </p>
          </div>

          {/* Operational Eligibility: In Operation >= 2 Years */}
          <div className="space-y-1.5">
            <span id="epc-operation-age-label" className="block text-sm font-medium text-fg-primary">
              In Operation for at Least 2 Years?
            </span>
            <div
              role="group"
              aria-labelledby="epc-operation-age-label"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                aria-pressed={inOperationAtLeast2Years === true}
                onClick={() => setInOperationAtLeast2Years(true)}
                className={`min-h-[44px] rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  inOperationAtLeast2Years === true
                    ? 'bg-primary-fill text-fg-on-primary border-primary-600'
                    : 'bg-canvas text-fg-primary border-border-control hover:bg-muted'
                }`}
              >
                Yes (≥2 years)
              </button>
              <button
                type="button"
                aria-pressed={inOperationAtLeast2Years === false}
                onClick={() => setInOperationAtLeast2Years(false)}
                className={`min-h-[44px] rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  inOperationAtLeast2Years === false
                    ? 'bg-primary-fill text-fg-on-primary border-primary-600'
                    : 'bg-canvas text-fg-primary border-border-control hover:bg-muted'
                }`}
              >
                No (&lt;2 years)
              </button>
            </div>
            <p className="text-xs text-fg-secondary">
              GN R700 applies to buildings in operation for 2 years or longer.
            </p>
          </div>

          {/* Operational Eligibility: Major Renovation Within 2 Years */}
          <div className="space-y-1.5">
            <span id="epc-renovation-label" className="block text-sm font-medium text-fg-primary">
              Major Renovation Within Past 2 Years?
            </span>
            <div
              role="group"
              aria-labelledby="epc-renovation-label"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                aria-pressed={majorRenovationWithin2Years === false}
                onClick={() => setMajorRenovationWithin2Years(false)}
                className={`min-h-[44px] rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  majorRenovationWithin2Years === false
                    ? 'bg-primary-fill text-fg-on-primary border-primary-600'
                    : 'bg-canvas text-fg-primary border-border-control hover:bg-muted'
                }`}
              >
                No Major Renovation
              </button>
              <button
                type="button"
                aria-pressed={majorRenovationWithin2Years === true}
                onClick={() => setMajorRenovationWithin2Years(true)}
                className={`min-h-[44px] rounded-md border px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                  majorRenovationWithin2Years === true
                    ? 'bg-primary-fill text-fg-on-primary border-primary-600'
                    : 'bg-canvas text-fg-primary border-border-control hover:bg-muted'
                }`}
              >
                Yes (Within 2 yrs)
              </button>
            </div>
            <p className="text-xs text-fg-secondary">
              Buildings renovated within the past 2 years are exempt during the post-renovation period.
            </p>
          </div>

          {/* Measured Net Floor Area (m2) */}
          <div className="space-y-1.5">
            <label htmlFor="epc-net-floor-area" className="block text-sm font-medium text-fg-primary">
              Measured Net Floor Area (m²)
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
              placeholder="Enter measured net floor area in m² (required)"
              className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <p className="text-xs text-fg-secondary">
              {statutoryBulkHint
                ? `Reference hint only (not used as net floor area): permissible ${statutoryBulkHint.zoningCode} zoning bulk is ${statutoryBulkHint.gfaM2.toLocaleString('en-ZA')} m² GFA. Enter measured net floor area above.`
                : 'Enter measured building net floor area in square metres. Permissible zoning bulk is never substituted.'}
            </p>
          </div>

          {/* Annual Electricity Consumption (kWh/yr) */}
          <div className="space-y-1.5">
            <label htmlFor="epc-annual-kwh" className="block text-sm font-medium text-fg-primary">
              Annual Electricity Consumption (kWh/yr)
            </label>
            <input
              id="epc-annual-kwh"
              type="number"
              min="1"
              step="1000"
              value={annualKwhInput}
              onChange={(e) => setAnnualKwhInput(e.target.value)}
              placeholder={
                screening?.annualElectricityKwh !== null && screening?.annualElectricityKwh !== undefined
                  ? `Zone 4 benchmark: ${screening.annualElectricityKwh.toLocaleString('en-ZA')} kWh/yr`
                  : 'Enter 12-month metered electricity total in kWh'
              }
              className="w-full min-h-[44px] rounded-md border border-border-control bg-canvas px-3 py-2 text-sm text-fg-primary placeholder:text-fg-placeholder focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            />
            <p className="text-xs text-fg-secondary">
              {suburbLoading
                ? `Loading ${suburb} municipal electricity telemetry context...`
                : 'Leave blank to use the unmodulated Cape Town Climatic Zone 4 occupancy benchmark.'}
            </p>
          </div>

          {/* Optional Roof Area Override */}
          <div className="space-y-1.5">
            <label htmlFor="epc-roof-area" className="block text-sm font-medium text-fg-primary">
              Measured Rooftop Area for PV Estimate (m², optional)
            </label>
            <input
              id="epc-roof-area"
              type="number"
              min="1"
              step="10"
              value={roofAreaOverrideInput}
              onChange={(e) => setRoofAreaOverrideInput(e.target.value)}
              placeholder={
                screening?.solarOffset.available && screening.solarOffset.roofAreaM2 !== null
                  ? `Roof polygon: ${screening.solarOffset.roofAreaM2.toLocaleString('en-ZA')} m²`
                  : 'Enter measured roof area (required if no roof polygon)'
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
              <span>Indicative SANS 1544 Energy Rating &amp; GN R700 Threshold Summary</span>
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
                {screening.indicativeBand !== null && screening.referenceRatio !== null ? (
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
                ) : (
                  <span className="text-sm font-semibold text-fg-secondary block">
                    Indeterminate — enter measured net floor area
                  </span>
                )}
                <span className="text-xs text-fg-secondary block">
                  Advisory only — not a SANAS EPC
                </span>
              </div>

              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  Annual Energy Intensity
                </span>
                <span className="text-2xl font-bold text-fg-primary font-mono block">
                  {screening.energyIntensityKwhM2Yr !== null ? (
                    <>
                      {screening.energyIntensityKwhM2Yr}{' '}
                      <span className="text-xs font-normal text-fg-secondary">kWh/m²/yr</span>
                    </>
                  ) : (
                    <span className="text-sm font-semibold text-fg-secondary font-sans">
                      Unavailable
                    </span>
                  )}
                </span>
                <span className="text-xs text-fg-secondary block">
                  Zone 4 Reference: {screening.zone4ReferenceKwhM2Yr} kWh/m²/yr
                </span>
              </div>

              <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                <span className="text-xs font-medium text-fg-secondary block">
                  Measured Net Floor Area
                </span>
                <span className="text-2xl font-bold text-fg-primary font-mono block">
                  {screening.netFloorAreaM2 !== null ? (
                    <>
                      {screening.netFloorAreaM2.toLocaleString('en-ZA')}{' '}
                      <span className="text-xs font-normal text-fg-secondary">m²</span>
                    </>
                  ) : (
                    <span className="text-sm font-semibold text-fg-secondary font-sans">
                      Not entered
                    </span>
                  )}
                </span>
                <span className="text-xs text-fg-secondary block">
                  Threshold: ≥{screening.applicableThresholdM2.toLocaleString('en-ZA')} m² (
                  {screening.ownershipType})
                </span>
              </div>
            </div>

            {/* Standalone CoCT Suburb Electricity Context (never modulates building intensity) */}
            {screening.suburbBenchmark && (
              <div className="rounded-md border border-border-default bg-muted p-3 text-xs text-fg-secondary space-y-1">
                <p className="font-semibold text-fg-primary">
                  Suburb Electricity Context — {screening.suburbBenchmark.suburb} (Standalone Telemetry)
                </p>
                <p>
                  Annualized suburb municipal billing:{' '}
                  <span className="font-mono text-fg-primary">
                    {screening.suburbBenchmark.annualizedSuburbTotalKwh.toLocaleString('en-ZA')} kWh/yr
                  </span>{' '}
                  ({screening.suburbBenchmark.monthsSampled} months sampled). Displayed for area
                  context only; does not modify building energy intensity.
                </p>
                <p>{screening.suburbBenchmark.notice}</p>
              </div>
            )}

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

          {/* Section 3: Rooftop PV Estimate (Separate) & SANS 10400-XA Regulation XA2 Checklist */}
          <section
            aria-labelledby="epc-solar-heading"
            className="rounded-lg border border-border-default bg-elevated p-6 shadow-elevation-1 space-y-5"
          >
            <h2
              id="epc-solar-heading"
              className="text-lg font-semibold text-fg-primary flex items-center gap-2"
            >
              <Sun className="w-5 h-5 text-state-warning shrink-0" aria-hidden="true" />
              <span>Rooftop PV Potential &amp; EDGE 20% Readiness (Separate from Regulation XA2)</span>
            </h2>

            {screening.solarOffset.available ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="rounded-lg border border-border-default bg-muted p-4 space-y-1">
                  <span className="text-xs font-medium text-fg-secondary block">
                    Estimated Rooftop PV Offset
                  </span>
                  <span className="text-2xl font-bold text-fg-primary font-mono block">
                    {screening.solarOffset.solarOffsetPercent}%
                  </span>
                  <span className="text-xs text-fg-secondary block">
                    {screening.solarOffset.estimatedAnnualPvKwh?.toLocaleString('en-ZA')} kWh/yr PV
                    estimate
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
                    Usable roof: {screening.solarOffset.usableRoofAreaM2?.toLocaleString('en-ZA')} m²
                    @ {screening.solarOffset.annualGhKwhM2} kWh/m²/yr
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
            ) : (
              <div
                role="note"
                className="rounded-md border border-state-info-border bg-state-info-bg p-4 text-sm text-fg-primary flex items-start gap-2.5"
              >
                <Info className="w-4 h-4 text-state-info shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  {screening.solarOffset.unavailableReason ??
                    'Rooftop PV estimate unavailable — provide a verified roof polygon or enter measured rooftop area (m²).'}
                </span>
              </div>
            )}

            {/* SANS 10400-XA Regulation XA2 Advisory Checklist */}
            <div className="space-y-3 pt-2 border-t border-border-default">
              <h3 className="text-sm font-semibold text-fg-primary flex items-center gap-2">
                <ClipboardCheck className="w-4 h-4 text-primary-600 shrink-0" aria-hidden="true" />
                <span>SANS 10400-XA Regulation XA2 Advisory Verification Checklist</span>
              </h3>
              <ul className="space-y-2.5">
                {screening.sans10400XaChecklist.map((item) => (
                  <li
                    key={item.id}
                    className="rounded-md border border-border-default bg-muted p-3 space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-fg-primary">
                        {item.regulationRef} — {item.title}
                      </span>
                      <span className="inline-flex items-center rounded-full border border-state-info-border bg-state-info-bg px-2 py-0.5 text-xs font-medium text-state-info">
                        Manual Verification Required
                      </span>
                    </div>
                    <p className="text-xs text-fg-secondary leading-relaxed">
                      {item.requirementSummary}
                    </p>
                  </li>
                ))}
              </ul>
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
                  with a verifiable CapeWise short code once all required inputs are confirmed.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!isAuthenticated || exportingTier !== null}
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
                  disabled={
                    !isAuthenticated ||
                    exportingTier !== null ||
                    !screening.sealedExportEligible
                  }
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
              </div>
            </div>

            {!screening.sealedExportEligible && (
              <div
                role="note"
                className="rounded-md border border-state-warning-border bg-state-warning-bg p-3 text-xs text-fg-primary space-y-1"
              >
                <p className="font-semibold text-state-warning">
                  Sealed PDF export requires the following confirmed inputs:
                </p>
                <ul className="list-disc pl-5 space-y-0.5">
                  {screening.sealedExportBlockers.map((blocker) => (
                    <li key={blocker}>{blocker}</li>
                  ))}
                </ul>
              </div>
            )}

            {!isAuthenticated && (
              <p className="text-xs text-fg-secondary">
                Sign in to export and cryptographically seal an advisory EPC compliance pack.
              </p>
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
    </div>
  );
};
