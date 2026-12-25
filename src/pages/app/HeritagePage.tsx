/**
 * ============================================================
 * FILE: src/pages/app/HeritagePage.tsx
 * PURPOSE:
 *   Statutory Heritage Protection Overlay Zone (HPOZ) screener and
 *   National Heritage Resources Act (NHRA Act 25 of 1999) compliance console.
 *   Resolves Cape Town parcels via the shared `resolveParcelByErf` connector
 *   and screens validated EPSG:4326 centroids against live City of Cape Town
 *   ODP_SPLIT_3 HPOZ boundaries (`DATA-022`) with fail-soft static promulgated
 *   fallback (`cct-heritage-overlay-v1`).
 *
 * RESPONSIBILITIES:
 *   - Resolve Cape Town parcels by Erf number via `resolveParcelByErf`.
 *   - Validate EPSG:4326 parcel centroids and reject Null-Island `[0, 0]` or
 *     out-of-range coordinates before invoking `HeritageService.checkHeritageStatusLive`.
 *   - Evaluate NHRA Section 34 (60-year structure rule) using optional user-entered
 *     construction year (`source: 'user-entered'`) without fabricating structure age.
 *   - Evaluate NHRA Section 38 (NID trigger for site extent > 5,000 m²).
 *   - Render the canonical tri-state verdict (`INSIDE_MAPPED_HPOZ`, `WITHIN_50M_BUFFER`,
 *     `OUTSIDE_MAPPED_EXTENT`, `UNKNOWN_COVERAGE`, `REVIEW_REQUIRED`) and never label
 *     any parcel as heritage-clear.
 *   - Surface exact provenance (`dataSource`, `datasetId`, `datasetVersionDate`,
 *     `retrievedAt`, `proclamationGazette`, and fallback disclosure when applicable).
 *
 * ARCHITECTURE ROLE:
 *   Specialized heritage intelligence page mounted at /app/heritage.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Replaced broken `searchCCTParcels` array access, hardcoded 6-suburb
 *     check, and fabricated lineage metadata with `resolveParcelByErf`
 *     and `HeritageService.checkHeritageStatusLive`.
 * ============================================================
 */

import React, { useId, useState } from 'react';
import {
  Landmark,
  ShieldAlert,
  AlertTriangle,
  Search,
  FileText,
  Info,
  HelpCircle,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/useToast';
import {
  resolveParcelByErf,
  type ResolvedErfParcel,
} from '@/source_connectors/cctOpenDataClient';
import {
  HeritageService,
  type HeritageCheckOptions,
  type HeritageStatusResult,
  type HeritageVerdict,
} from '@/services/planning/HeritageService';
import {
  extractValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import { useRouteMeta } from '@/hooks/useRouteMeta';

export interface HeritageScreeningResult {
  parcel: ResolvedErfParcel;
  coordinates: [number, number];
  status: HeritageStatusResult;
  section38Trigger: boolean | null;
  requiredApprovals: string[];
}

export const HERITAGE_STATUTORY_DISCLAIMER =
  'STATUTORY ADVISORY: Heritage screenings are non-authoritative indicators compiled from published City of Cape Town GIS layers. Outside mapped HPOZ boundaries does not mean a parcel is heritage-clear — alteration, demolition, or development affecting any structure older than 60 years requires formal permit application to Heritage Western Cape (HWC) under Section 34 of the NHRA (Act 25 of 1999). Work within an HPOZ requires City of Cape Town Environmental & Heritage Management (E&HM) approval.';

function deriveRequiredApprovals(
  status: HeritageStatusResult,
  section38Trigger: boolean | null
): string[] {
  const approvals: string[] = [];

  if (status.verdict === 'INSIDE_MAPPED_HPOZ') {
    approvals.push(
      'City of Cape Town Environmental & Heritage Management (E&HM) HPOZ consent / departure review'
    );
  } else if (status.verdict === 'WITHIN_50M_BUFFER') {
    approvals.push(
      'Heritage visual impact advisory review (within 50m statutory buffer of a promulgated HPOZ)'
    );
  } else if (status.verdict === 'UNKNOWN_COVERAGE' || status.verdict === 'REVIEW_REQUIRED') {
    approvals.push(
      'Manual heritage verification with City of Cape Town E&HM and Heritage Western Cape (HWC)'
    );
  }

  if (status.section34.section34Triggered) {
    approvals.push(
      'Heritage Western Cape (HWC) Section 34 Permit prior to alteration or demolition (structure >= 60 years)'
    );
  } else if (status.section34.source === 'unverified') {
    approvals.push(
      'Verify structure construction date to confirm whether NHRA Section 34 (60-year rule) applies'
    );
  }

  if (section38Trigger === true) {
    approvals.push(
      'Notice of Intent to Develop (NID) to Heritage Western Cape under NHRA Section 38 (site > 5,000 m²)'
    );
  }

  if (approvals.length === 0) {
    approvals.push(
      'Standard National Building Regulations (NBR) & DMS 2015 submission (subject to independent HWC / E&HM verification)'
    );
  }

  return approvals;
}

function getVerdictPresentation(verdict: HeritageVerdict, zoneName: string | null, distanceMeters: number) {
  switch (verdict) {
    case 'INSIDE_MAPPED_HPOZ':
      return {
        badge: 'INSIDE_MAPPED_HPOZ',
        heading: `Inside Promulgated Heritage Overlay${zoneName ? ` (${zoneName})` : ''}`,
        containerClass: 'bg-state-warning/10 border-state-warning/30 text-state-warning',
        icon: 'alert' as const,
      };
    case 'WITHIN_50M_BUFFER':
      return {
        badge: 'WITHIN_50M_BUFFER',
        heading: `Within 50m Statutory Buffer${zoneName ? ` of ${zoneName}` : ''}${distanceMeters > 0 ? ` (${distanceMeters}m)` : ''}`,
        containerClass: 'bg-state-warning/10 border-state-warning/30 text-state-warning',
        icon: 'warning' as const,
      };
    case 'OUTSIDE_MAPPED_EXTENT':
      return {
        badge: 'OUTSIDE_MAPPED_EXTENT',
        heading: 'Outside Mapped HPOZ Extent (Not Heritage-Clear)',
        containerClass: 'bg-state-info/10 border-state-info/30 text-state-info',
        icon: 'info' as const,
      };
    case 'UNKNOWN_COVERAGE':
    case 'REVIEW_REQUIRED':
    default:
      return {
        badge: verdict,
        heading: 'Coverage Unknown — Manual Heritage Verification Required',
        containerClass: 'bg-surface-100 border-surface-300 text-surface-800 dark:bg-surface-800 dark:border-surface-700 dark:text-surface-200',
        icon: 'unknown' as const,
      };
  }
}

export const HeritagePage: React.FC = () => {
  useRouteMeta({ title: 'Heritage Overlay Screener — CapeWise GIS' });
  const { toast } = useToast();
  const erfInputId = useId();
  const yearBuiltInputId = useId();

  const [searchErf, setSearchErf] = useState('');
  const [yearBuiltInput, setYearBuiltInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<HeritageScreeningResult | null>(null);

  const handleScreenErf = async (e: React.SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const query = searchErf.trim();
    if (!query) return;

    setLoading(true);
    try {
      const parcel = await resolveParcelByErf(query);

      if (!parcel) {
        toast({
          title: 'Parcel Not Found',
          description: `No parcel matching Erf '${query}' was located in the cadastral registry.`,
          variant: 'destructive',
        });
        return;
      }

      // Reject Null-Island [0, 0] and out-of-range coordinates before calling checkHeritageStatusLive
      const validCoords = extractValidLngLat(
        parcel.lngLat ?? parcel.center,
        NULL_ISLAND_EPSILON_1E4
      );
      if (!validCoords) {
        toast({
          title: 'Invalid Parcel Coordinates',
          description: `Resolved Erf ${parcel.erfNumber}, but its geometry did not yield valid EPSG:4326 coordinates outside Null Island [0, 0].`,
          variant: 'destructive',
        });
        return;
      }

      const trimmedYear = yearBuiltInput.trim();
      const parsedYear = trimmedYear ? Number(trimmedYear) : NaN;
      const currentYear = new Date().getFullYear();
      let heritageOptions: HeritageCheckOptions | undefined;

      if (trimmedYear) {
        if (!Number.isInteger(parsedYear) || parsedYear < 1652 || parsedYear > currentYear) {
          toast({
            title: 'Invalid Construction Year',
            description: `Enter a valid 4-digit year between 1652 and ${currentYear}, or leave blank.`,
            variant: 'destructive',
          });
          return;
        }
        heritageOptions = {
          yearBuilt: parsedYear,
          source: 'user-entered',
        };
      }

      const status = await HeritageService.checkHeritageStatusLive(
        validCoords,
        heritageOptions
      );

      const section38Trigger =
        parcel.extentM2 !== null ? parcel.extentM2 > 5000 : null;

      const screened: HeritageScreeningResult = {
        parcel,
        coordinates: validCoords,
        status,
        section38Trigger,
        requiredApprovals: deriveRequiredApprovals(status, section38Trigger),
      };

      setResult(screened);
      toast({
        title: 'Heritage Screening Complete',
        description: `Screened Erf ${parcel.erfNumber} (${parcel.suburb}) — verdict: ${status.verdict}.`,
      });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unable to complete heritage screening.';
      toast({
        title: 'Heritage Screening Error',
        description: message,
        variant: 'destructive',
      });
    } finally {
      setLoading(false);
    }
  };

  const verdictUi = result
    ? getVerdictPresentation(
        result.status.verdict,
        result.status.zoneName,
        result.status.distanceMeters
      )
    : null;

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      {/* Page Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-surface-200 dark:border-surface-800 pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <Landmark className="w-6 h-6 text-primary-600" aria-hidden="true" />
            <h1 className="text-2xl font-bold tracking-tight text-surface-900 dark:text-surface-100 font-display">
              Heritage Overlay &amp; NHRA Compliance Screener
            </h1>
          </div>
          <p className="text-sm text-surface-600 dark:text-surface-400">
            Screen Cape Town parcels against live City of Cape Town HPOZ boundaries (ODP_SPLIT_3 / DATA-022) and NHRA Section 34/38 triggers.
          </p>
        </div>
      </div>

      {/* Erf Search & Construction Year Form */}
      <form
        onSubmit={handleScreenErf}
        className="grid grid-cols-1 md:grid-cols-12 gap-3 max-w-3xl items-end"
      >
        <div className="md:col-span-6 space-y-1.5">
          <label
            htmlFor={erfInputId}
            className="text-xs font-semibold text-surface-700 dark:text-surface-300 block"
          >
            Cape Town Erf Number
          </label>
          <div className="relative">
            <Search
              className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-surface-400"
              aria-hidden="true"
            />
            <input
              id={erfInputId}
              type="text"
              value={searchErf}
              onChange={(e) => setSearchErf(e.target.value)}
              placeholder="Enter Erf number (e.g. 1029, 2045, 6721)..."
              className="w-full min-h-[44px] pl-9 pr-4 py-2.5 text-sm rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-2xs"
            />
          </div>
        </div>

        <div className="md:col-span-4 space-y-1.5">
          <label
            htmlFor={yearBuiltInputId}
            className="text-xs font-semibold text-surface-700 dark:text-surface-300 block"
          >
            Building Construction Year (Optional)
          </label>
          <input
            id={yearBuiltInputId}
            type="number"
            min={1652}
            max={new Date().getFullYear()}
            value={yearBuiltInput}
            onChange={(e) => setYearBuiltInput(e.target.value)}
            placeholder="e.g. 1955 for Section 34"
            className="w-full min-h-[44px] px-3 py-2.5 text-sm rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 text-surface-900 dark:text-surface-100 focus:outline-none focus:ring-2 focus:ring-primary-500 shadow-2xs"
          />
        </div>

        <div className="md:col-span-2">
          <Button
            type="submit"
            disabled={loading || !searchErf.trim()}
            className="w-full min-h-[44px] px-5 text-xs font-semibold cursor-pointer"
          >
            {loading ? 'Screening...' : 'Screen Erf'}
          </Button>
        </div>
      </form>

      {/* Empty Prompt State */}
      {!result && (
        <div className="p-6 rounded-2xl border border-dashed border-surface-300 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-sm text-surface-600 dark:text-surface-400 space-y-2">
          <p className="font-semibold text-surface-800 dark:text-surface-200">
            Enter a Cape Town Erf number to run live HPOZ spatial screening
          </p>
          <p className="text-xs leading-relaxed">
            CapeWise resolves the parcel geometry from the City of Cape Town cadastre, validates its EPSG:4326 centroid, and evaluates promulgated Heritage Protection Overlay Zones via ODP_SPLIT_3 (DATA-022) with automatic static-seed fallback if the municipal GIS service is unreachable.
          </p>
        </div>
      )}

      {/* Results View */}
      {result && verdictUi && (
        <div className="space-y-6">
          {/* Resolved Parcel Summary & Provenance Badges */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Erf {result.parcel.erfNumber} — {result.parcel.suburb}
                </span>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold ${
                    result.parcel.provenance === 'demo-fixture'
                      ? 'bg-state-warning/15 text-state-warning'
                      : 'bg-primary-500/15 text-primary-700 dark:text-primary-300'
                  }`}
                >
                  {result.parcel.provenanceBadge}
                </span>
                <span
                  className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold ${
                    result.status.dataSource === 'cct-odp-split3-live'
                      ? 'bg-state-success/15 text-state-success'
                      : 'bg-state-warning/15 text-state-warning'
                  }`}
                >
                  {result.status.dataSource ?? 'cct-hpoz-static-seed'}
                </span>
              </div>
              <p className="text-xs text-surface-600 dark:text-surface-400">
                {result.parcel.address} · Centroid [{result.coordinates[0].toFixed(5)}, {result.coordinates[1].toFixed(5)}] (EPSG:4326)
                {result.parcel.extentM2 !== null ? ` · Extent ${result.parcel.extentM2.toLocaleString('en-ZA')} m²` : ''}
              </p>
            </div>
          </div>

          {/* Tri-State Verdict Banner */}
          <div
            className={`p-5 rounded-2xl border flex items-start gap-4 ${verdictUi.containerClass}`}
          >
            {verdictUi.icon === 'alert' && (
              <ShieldAlert className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            {verdictUi.icon === 'warning' && (
              <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            {verdictUi.icon === 'info' && (
              <Info className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            {verdictUi.icon === 'unknown' && (
              <HelpCircle className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <div className="space-y-1 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold">{verdictUi.heading}</h2>
                <span className="px-2 py-0.5 rounded text-[11px] font-mono font-semibold bg-surface-50/70 dark:bg-surface-900/60 border border-current/20">
                  {verdictUi.badge}
                </span>
              </div>
              <p className="text-xs opacity-90">{result.status.provenanceNote}</p>
            </div>
          </div>

          {/* Screening Breakdown Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                HPOZ Grading &amp; Tier
              </span>
              <span className="text-xl font-bold text-surface-900 dark:text-surface-100 block">
                {result.status.grade ?? 'Not Listed in Mapped HPOZ'}
              </span>
              <p className="text-xs text-surface-500">
                {result.status.protectionTier
                  ? `Protection Tier: ${result.status.protectionTier}${result.status.managementLevel ? ` · Management Level: ${result.status.managementLevel}` : ''}`
                  : 'No promulgated HPOZ grade matched at this centroid. Individual SAHRIS or local inventory grading may still apply.'}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                NHRA Section 34 Trigger
              </span>
              <div className="flex items-center gap-1.5">
                {result.status.section34.section34Triggered ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" /> Triggered (&gt;= 60 Years)
                  </span>
                ) : result.status.section34.isStructureAge60Plus === false ? (
                  <span className="inline-flex items-center gap-1 text-state-info font-bold text-sm">
                    <Info className="w-4 h-4" aria-hidden="true" /> Below 60-Year Threshold
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <HelpCircle className="w-4 h-4" aria-hidden="true" /> Unverified Structure Age
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-500">
                {result.status.section34.advisoryNotice}
              </p>
            </div>

            <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-2">
              <span className="text-xs font-semibold text-surface-500 uppercase tracking-wider block">
                NHRA Section 38 (NID)
              </span>
              <div className="flex items-center gap-1.5">
                {result.section38Trigger === true ? (
                  <span className="inline-flex items-center gap-1 text-state-warning font-bold text-sm">
                    <AlertTriangle className="w-4 h-4" aria-hidden="true" /> NID Required (&gt;5,000 m²)
                  </span>
                ) : result.section38Trigger === false ? (
                  <span className="inline-flex items-center gap-1 text-state-info font-bold text-sm">
                    <Info className="w-4 h-4" aria-hidden="true" /> Below 5,000 m² Extent Threshold
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-surface-600 dark:text-surface-400 font-bold text-sm">
                    <HelpCircle className="w-4 h-4" aria-hidden="true" /> Extent Unavailable
                  </span>
                )}
              </div>
              <p className="text-xs text-surface-500">
                {result.parcel.extentM2 !== null
                  ? `Parcel extent ${result.parcel.extentM2.toLocaleString('en-ZA')} m². Other Section 38 triggers (linear >300m, consolidation of 3+ erven, rezoning) still require review.`
                  : 'Parcel extent was not provided by the cadastre response; verify site area for Section 38 NID thresholds.'}
              </p>
            </div>
          </div>

          {/* Required Approvals & Evidence Lineage */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3">
              <div className="flex items-center gap-2">
                <FileText className="w-4 h-4 text-primary-600" aria-hidden="true" />
                <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Required Statutory Approvals &amp; Checks
                </h3>
              </div>
              <ul className="space-y-2 text-xs text-surface-700 dark:text-surface-300">
                {result.requiredApprovals.map((app, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary-600 mt-1.5 shrink-0" />
                    <span>{app}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="p-5 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 space-y-3">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-primary-600" aria-hidden="true" />
                <h3 className="text-sm font-bold text-surface-900 dark:text-surface-100">
                  Evidence &amp; Lineage Verification
                </h3>
              </div>
              <div className="space-y-1.5 text-xs text-surface-600 dark:text-surface-400">
                <p>
                  <strong>HPOZ Data Source:</strong>{' '}
                  <span className="font-mono">{result.status.dataSource ?? 'cct-hpoz-static-seed'}</span>
                </p>
                <p>
                  <strong>Dataset ID:</strong>{' '}
                  <span className="font-mono">{result.status.datasetId}</span>
                </p>
                <p>
                  <strong>Dataset Version Date:</strong>{' '}
                  <span className="font-mono">{result.status.datasetVersionDate}</span>
                </p>
                <p>
                  <strong>Retrieved At:</strong>{' '}
                  <span className="font-mono">{result.status.retrievedAt}</span>
                </p>
                <p>
                  <strong>Proclamation Gazette:</strong>{' '}
                  {result.status.proclamationGazette ?? 'None matched at centroid'}
                </p>
                {result.status.liveFallbackReason && (
                  <p className="pt-1 text-state-warning">
                    <strong>Fallback Disclosure:</strong> Live ODP_SPLIT_3 endpoint unavailable ({result.status.liveFallbackReason}); evaluated against promulgated static seed ({result.status.datasetId}).
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Statutory Disclaimer */}
          <div className="p-4 rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-100/60 dark:bg-surface-800/40 text-xs text-surface-600 dark:text-surface-400 space-y-1">
            <span className="font-bold text-surface-800 dark:text-surface-200 block">
              Statutory Heritage Notice
            </span>
            <p>{HERITAGE_STATUTORY_DISCLAIMER}</p>
          </div>
        </div>
      )}
    </div>
  );
};
