/**
 * ============================================================
 * FILE: src/components/map/drawer/MusipWaterResilienceCard.tsx
 * PURPOSE:
 *   Interactive CoCT Policy 21142 (MUSIP) SuDS trigger screener,
 *   preliminary detention volume pre-sizing calculator, live pluvial
 *   flood and drought/water-stress display, and CoCT borehole
 *   registration checklist for RightDetailDrawer EnvironmentTab.
 *
 * RESPONSIBILITIES:
 *   - Fetch live site-specific pluvial flood and drought/water-stress
 *     screening via ClimateResilienceService with AbortController reset
 *   - Display explicit Unavailable badges and reasons when CoCT GIS or
 *     Sentinel-2 NDWI feeds are missing or cloud-masked (zero synthetic fallback)
 *   - Provide an instant-feedback (zero-debounce) proposed impervious-coverage
 *     slider that recalculates MUSIP 4,000 m² triggers and detention m³ live
 *   - Display Cape Flats Aquifer / shallow water-table cautions and the
 *     structured 4-point CoCT borehole registration checklist
 *   - Render a permanent statutory PrEng Stormwater Management Plan disclaimer
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside EnvironmentTab.tsx alongside FloodWaterTableRiskCard.tsx.
 *   Never imports server-only sentinelCogSampler.ts.
 *
 * KEY ELEMENTS:
 *   - MusipWaterResilienceCard (React.FC)
 *   - MusipWaterResilienceCardProps interface
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/hooks/useParcelAsyncFetch
 *   - @/services/planning/ClimateResilienceService
 *   - @/types/planning (ParcelClimateResilienceProfile)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     feature (ParcelRecord) + optional elevationM + optional pre-evaluated profile
 *   Output:
 *     Compact semantic-token resilience card with live slider & checklist
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial implementation for MUSIP SuDS trigger & water-resilience screener.
 *
 * AI AGENT NOTES:
 *   - Semantic design tokens ONLY from src/index.css (no raw hex, slate/zinc/white/black).
 *   - Reset slider and async state on parcel switch (feature.id).
 *   - Never debounce the impervious-coverage slider.
 * ============================================================
 */

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  CloudRain,
  Droplets,
  ShieldAlert,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  FileText,
  SlidersHorizontal,
} from 'lucide-react';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import {
  ClimateResilienceService,
  MUSIP_IMPERVIOUS_THRESHOLD_M2,
  MUSIP_STATUTORY_DISCLAIMER,
  buildBoreholeRegistrationChecklist,
  evaluateMusipSuDS,
  extractParcelAreaM2,
  inferDefaultImperviousRatio,
} from '@/services/planning/ClimateResilienceService';
import type { ParcelClimateResilienceProfile } from '@/types/planning';
import type { ErfRecord } from '@/types/spatial';
import type { ParcelRecord } from '@/types/domain';
import { cn } from '@/lib/utils';

export interface MusipWaterResilienceCardProps {
  /** Selected parcel feature from RightDetailDrawer */
  feature?: ParcelRecord | Partial<ErfRecord> | null;
  /** Optional elevation in metres above sea level */
  elevationM?: number | null;
  /** Optional pre-computed resilience profile (skips live fetch when provided) */
  profile?: ParcelClimateResilienceProfile | null;
  /** Additional container CSS classes */
  className?: string;
}

function getRatingBadgeClass(rating: string): string {
  switch (rating) {
    case 'Critical':
    case 'Severe':
      return 'bg-state-error/15 text-state-error border-state-error/30';
    case 'Moderate':
      return 'bg-state-warning/15 text-state-warning border-state-warning/30';
    case 'Low':
    case 'None':
      return 'bg-state-success/15 text-state-success border-state-success/30';
    default:
      return 'bg-muted text-fg-secondary border-border-default';
  }
}

export const MusipWaterResilienceCard: React.FC<MusipWaterResilienceCardProps> = ({
  feature,
  elevationM,
  profile: propProfile,
  className,
}) => {
  const sliderId = useId();
  const featureRecord = feature as (Partial<ErfRecord> & Record<string, unknown>) | null | undefined;
  const parcelKey = String(featureRecord?.id ?? featureRecord?.sg26 ?? propProfile?.parcelId ?? '');

  const parcelAreaM2 = useMemo(() => {
    if (propProfile?.stormwaterWaterResilience?.musip?.formulaInputs?.parcelAreaM2) {
      return propProfile.stormwaterWaterResilience.musip.formulaInputs.parcelAreaM2;
    }
    return featureRecord ? extractParcelAreaM2(featureRecord as ErfRecord) : 0;
  }, [featureRecord, propProfile]);

  const defaultRatios = useMemo(() => {
    if (propProfile?.stormwaterWaterResilience?.musip?.formulaInputs) {
      return {
        proposed: propProfile.stormwaterWaterResilience.musip.formulaInputs.proposedImperviousRatio,
        existing: propProfile.stormwaterWaterResilience.musip.formulaInputs.existingImperviousRatio,
      };
    }
    return featureRecord ? inferDefaultImperviousRatio(featureRecord as ErfRecord) : { proposed: 0.55, existing: 0.35 };
  }, [featureRecord, propProfile]);

  const [proposedImperviousPct, setProposedImperviousPct] = useState<number>(() =>
    Math.round(defaultRatios.proposed * 100),
  );
  const [retryTick, setRetryTick] = useState(0);

  // Per-parcel reset convention: RightDetailDrawer stays mounted across parcel switches
  useEffect(() => {
    setProposedImperviousPct(Math.round(defaultRatios.proposed * 100));
  }, [parcelKey, defaultRatios.proposed]);

  const { data: fetchedProfile, isLoading } = useParcelAsyncFetch<ParcelClimateResilienceProfile>({
    parcelKey,
    enabled: Boolean(feature && !propProfile),
    deps: [parcelKey, retryTick],
    fetcher: async (signal) => {
      if (!featureRecord) return null;
      const parcelInput = {
        ...featureRecord,
        elevationM:
          typeof elevationM === 'number' && Number.isFinite(elevationM)
            ? elevationM
            : featureRecord.elevationM,
      };
      try {
        return await ClimateResilienceService.assessParcelResilience(parcelInput as ErfRecord, {
          proposedImperviousRatio: defaultRatios.proposed,
          existingImperviousRatio: defaultRatios.existing,
          signal,
        });
      } catch {
        return null;
      }
    },
  });

  const activeProfile = propProfile ?? fetchedProfile;
  const swr = activeProfile?.stormwaterWaterResilience;

  // Instant zero-debounce MUSIP & SuDS detention recalculation as slider moves
  const liveMusip = useMemo(
    () =>
      evaluateMusipSuDS({
        parcelAreaM2,
        proposedImperviousRatio: proposedImperviousPct / 100,
        existingImperviousRatio: defaultRatios.existing,
        designRainfallDepthMm: swr?.musip?.formulaInputs?.designRainfallDepthMm,
      }),
    [
      parcelAreaM2,
      proposedImperviousPct,
      defaultRatios.existing,
      swr?.musip?.formulaInputs?.designRainfallDepthMm,
    ],
  );

  // Borehole checklist derived immediately from parcel suburb / catchment even while live feeds load
  const boreholeChecklist = useMemo(() => {
    if (swr?.boreholeChecklist) return swr.boreholeChecklist;
    if (!featureRecord) return null;
    const suburb = String(featureRecord.suburb || featureRecord.allotmentArea || featureRecord.address || 'Cape Town Metro');
    return buildBoreholeRegistrationChecklist(
      suburb,
      typeof elevationM === 'number' && Number.isFinite(elevationM) ? elevationM : null,
      Boolean(featureRecord.floodHazardArea),
      null,
    );
  }, [swr?.boreholeChecklist, featureRecord, elevationM]);

  if (!feature && !propProfile) return null;

  const pluvial = swr?.pluvialFlood ?? null;
  const drought = swr?.droughtWaterStress ?? null;

  const musipBadgeClass =
    liveMusip.status === 'unavailable'
      ? 'bg-muted text-fg-secondary border-border-default'
      : liveMusip.musipTriggered
        ? 'bg-state-warning/15 text-state-warning border-state-warning/30'
        : 'bg-state-success/15 text-state-success border-state-success/30';

  const musipBadgeLabel =
    liveMusip.status === 'unavailable'
      ? 'Area Unavailable'
      : liveMusip.musipTriggered
        ? 'MUSIP Triggered'
        : 'Below 4,000 m²';

  return (
    <section
      className={cn(
        'bg-elevated rounded-xl border border-border-default p-4 space-y-3.5',
        className,
      )}
      aria-label="MUSIP SuDS trigger and water-resilience screener"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-primary-500/15 text-primary-600 dark:text-primary-400 shrink-0">
            <CloudRain className="w-4 h-4" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-fg-primary uppercase tracking-wider leading-tight">
              MUSIP SuDS &amp; Water Resilience
            </h4>
            <p className="text-[10px] text-fg-secondary">
              CoCT Policy 21142 Stormwater &amp; Water-Stress Screener
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={cn(
              'text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-full border',
              musipBadgeClass,
            )}
          >
            {musipBadgeLabel}
          </span>
          {!propProfile && (
            <button
              type="button"
              onClick={() => setRetryTick((n) => n + 1)}
              disabled={isLoading}
              aria-label="Refresh live water-resilience screening"
              className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg border border-border-control bg-muted/60 text-fg-secondary hover:text-fg-primary transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <RefreshCw className={cn('w-3.5 h-3.5', isLoading && 'animate-spin')} />
            </button>
          )}
        </div>
      </div>

      {/* Live Pluvial Flood & Drought / Water Stress Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
        {/* Pluvial Flood Tile */}
        <div className="bg-muted/70 p-2.5 rounded-lg border border-border-default/60 space-y-1.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] uppercase font-bold text-fg-secondary tracking-wider">
              Pluvial Flood Risk
            </span>
            {isLoading && !pluvial ? (
              <span className="text-[10px] font-mono text-fg-secondary">Screening…</span>
            ) : pluvial && pluvial.status !== 'unavailable' && pluvial.score !== null ? (
              <span
                className={cn(
                  'text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border',
                  getRatingBadgeClass(pluvial.exposureRating),
                )}
              >
                {pluvial.exposureRating}
              </span>
            ) : (
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border bg-state-warning/15 text-state-warning border-state-warning/30">
                Unavailable
              </span>
            )}
          </div>

          {pluvial && pluvial.status !== 'unavailable' && pluvial.score !== null ? (
            <>
              <div className="flex items-baseline gap-1.5">
                <span className="text-base font-bold font-mono tabular-nums text-fg-primary">
                  {pluvial.score}
                </span>
                <span className="text-[10px] text-fg-secondary font-mono">/ 100</span>
              </div>
              <p className="text-[10px] text-fg-secondary leading-snug">
                {pluvial.intersectsFloodLine ? 'Floodline intersects parcel' : 'No mapped floodline hit'}
                {' · '}
                {pluvial.nearWetland
                  ? `${pluvial.wetlandCount ?? 1} wetland(s) within 100 m`
                  : 'No wetland within 100 m'}
              </p>
              {pluvial.status === 'partial' && pluvial.unavailableReason && (
                <p className="text-[10px] text-state-warning leading-snug">
                  Partial feed: {pluvial.unavailableReason}
                </p>
              )}
            </>
          ) : (
            <p className="text-[11px] text-fg-secondary leading-snug">
              {isLoading
                ? 'Querying CoCT flood-line and wetland layers…'
                : pluvial?.unavailableReason ||
                  'Live CoCT flood-line and wetland layers unavailable. No fallback score applied.'}
            </p>
          )}
        </div>

        {/* Drought & Water Stress Tile */}
        <div className="bg-muted/70 p-2.5 rounded-lg border border-border-default/60 space-y-1.5">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] uppercase font-bold text-fg-secondary tracking-wider">
              Drought &amp; Water Stress
            </span>
            {isLoading && !drought ? (
              <span className="text-[10px] font-mono text-fg-secondary">Screening…</span>
            ) : drought && drought.status !== 'unavailable' && drought.score !== null ? (
              <span
                className={cn(
                  'text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border',
                  getRatingBadgeClass(drought.exposureRating),
                )}
              >
                {drought.exposureRating}
              </span>
            ) : (
              <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border bg-state-warning/15 text-state-warning border-state-warning/30">
                Unavailable
              </span>
            )}
          </div>

          {drought && drought.status !== 'unavailable' && drought.score !== null ? (
            <>
              <div className="flex items-baseline gap-1.5">
                <span className="text-base font-bold font-mono tabular-nums text-fg-primary">
                  {drought.score}
                </span>
                <span className="text-[10px] text-fg-secondary font-mono">/ 100</span>
              </div>
              <p className="text-[10px] text-fg-secondary leading-snug">
                {drought.sentinelNdwi !== null
                  ? `NDWI ${drought.sentinelNdwi >= 0 ? '+' : ''}${drought.sentinelNdwi.toFixed(2)}`
                  : 'NDWI unavailable'}
                {' · '}
                {drought.billingTrendDeltaPct !== null
                  ? `Suburb billing ${drought.billingTrendDeltaPct >= 0 ? '+' : ''}${drought.billingTrendDeltaPct.toFixed(1)}%`
                  : 'Billing trend unavailable'}
              </p>
              {drought.status === 'partial' && drought.unavailableReason && (
                <p className="text-[10px] text-state-warning leading-snug">
                  Partial feed: {drought.unavailableReason}
                </p>
              )}
            </>
          ) : (
            <p className="text-[11px] text-fg-secondary leading-snug">
              {isLoading
                ? 'Querying suburb water billing & Sentinel-2 NDWI…'
                : drought?.unavailableReason ||
                  'Live suburb water billing and Sentinel-2 NDWI unavailable. No fallback score applied.'}
            </p>
          )}
        </div>
      </div>

      {/* Interactive Impervious-Coverage Slider & SuDS Detention Pre-Sizing */}
      <div className="bg-muted/50 rounded-xl border border-border-default/70 p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={sliderId}
            className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-primary-500 shrink-0" />
            <span>Proposed Impervious Coverage</span>
          </label>
          <span className="text-xs font-bold font-mono tabular-nums text-primary-600 dark:text-primary-400">
            {proposedImperviousPct}%
          </span>
        </div>

        <div className="min-h-[44px] flex items-center">
          <input
            id={sliderId}
            type="range"
            min={0}
            max={95}
            step={5}
            value={proposedImperviousPct}
            onChange={(e) => setProposedImperviousPct(Number(e.target.value))}
            aria-valuemin={0}
            aria-valuemax={95}
            aria-valuenow={proposedImperviousPct}
            aria-valuetext={`${proposedImperviousPct} percent proposed impervious coverage`}
            className="w-full accent-primary-500 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded"
          />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="bg-elevated p-2 rounded-lg border border-border-default/60">
            <span className="text-[10px] uppercase font-bold text-fg-secondary block tracking-wider">
              Proposed Hardstand
            </span>
            <span className="text-xs font-bold font-mono tabular-nums text-fg-primary block">
              {liveMusip.proposedImperviousAreaM2 !== null
                ? `${liveMusip.proposedImperviousAreaM2.toLocaleString('en-ZA')} m²`
                : 'Unavailable'}
            </span>
            <span className="text-[10px] text-fg-secondary block">
              Threshold: {MUSIP_IMPERVIOUS_THRESHOLD_M2.toLocaleString('en-ZA')} m²
            </span>
          </div>

          <div className="bg-elevated p-2 rounded-lg border border-border-default/60">
            <span className="text-[10px] uppercase font-bold text-fg-secondary block tracking-wider">
              Advisory Detention
            </span>
            <span className="text-xs font-bold font-mono tabular-nums text-fg-primary block">
              {liveMusip.detentionVolumeM3 !== null
                ? `${liveMusip.detentionVolumeM3.toFixed(1)} m³`
                : 'Unavailable'}
            </span>
            <span className="text-[10px] text-fg-secondary block">
              {liveMusip.formulaInputs
                ? `C ${liveMusip.formulaInputs.preDevelopmentRunoffCoefficient.toFixed(2)}→${liveMusip.formulaInputs.postDevelopmentRunoffCoefficient.toFixed(2)} · ${liveMusip.formulaInputs.designRainfallDepthMm} mm`
                : 'Parcel extent required'}
            </span>
          </div>
        </div>

        <ul className="space-y-1">
          {liveMusip.triggerReasons.map((reason, idx) => (
            <li key={idx} className="text-[11px] text-fg-secondary leading-snug flex items-start gap-1.5">
              <AlertTriangle
                className={cn(
                  'w-3.5 h-3.5 shrink-0 mt-0.5',
                  liveMusip.musipTriggered ? 'text-state-warning' : 'text-primary-500',
                )}
              />
              <span>{reason}</span>
            </li>
          ))}
        </ul>

        <p className="text-[10px] font-mono text-fg-secondary bg-elevated/80 px-2 py-1.5 rounded border border-border-default/50">
          {liveMusip.formulaSummary}
        </p>
      </div>

      {/* CoCT Borehole Registration Checklist & Aquifer Caution */}
      {boreholeChecklist && (
        <div className="space-y-2 pt-1 border-t border-border-default/60">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold text-fg-secondary uppercase tracking-wider">
              CoCT Borehole Registration Checklist
            </span>
            <span className="text-[10px] font-mono text-fg-secondary truncate max-w-[170px]" title={boreholeChecklist.aquiferCatchmentName}>
              {boreholeChecklist.aquiferCatchmentName}
            </span>
          </div>

          {boreholeChecklist.waterTableCaution && (
            <div className="bg-state-info/10 border border-state-info/30 rounded-xl p-2.5 flex items-start gap-2">
              <Droplets className="w-4 h-4 text-state-info shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <span className="text-[10px] font-bold text-state-info uppercase tracking-wider block">
                  Aquifer &amp; Shallow Water-Table Caution
                </span>
                <p className="text-xs text-state-info leading-snug">
                  {boreholeChecklist.waterTableCaution}
                </p>
              </div>
            </div>
          )}

          <ul className="space-y-1.5">
            {boreholeChecklist.items.map((item) => (
              <li key={item.id} className="flex items-start gap-2 text-xs text-fg-secondary leading-snug">
                <CheckCircle2 className="w-3.5 h-3.5 text-primary-500 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-fg-primary font-semibold">{item.title}:</strong>{' '}
                  {item.requirement}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Permanent Fail-Closed Statutory Disclaimer */}
      <div
        className="bg-state-warning/10 border border-state-warning/30 rounded-xl p-2.5 flex items-start gap-2"
        role="note"
        aria-label="Statutory engineering disclaimer"
      >
        <ShieldAlert className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
        <p className="text-[11px] text-state-warning leading-snug">
          {MUSIP_STATUTORY_DISCLAIMER}
        </p>
      </div>

      {/* Statutory Reference Footer */}
      <div className="pt-1 border-t border-border-default/60 flex items-center gap-1.5 text-[10px] text-fg-secondary">
        <FileText className="w-3.5 h-3.5 shrink-0" />
        <span>
          CoCT Policy 21142 (MUSIP), Stormwater Management By-Law (2005) &amp; CoCT Water By-Law.
        </span>
      </div>
    </section>
  );
};
