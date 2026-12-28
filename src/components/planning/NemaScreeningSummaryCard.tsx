/**
 * ============================================================
 * FILE: src/components/planning/NemaScreeningSummaryCard.tsx
 * PURPOSE:
 *   Compact 5-theme NEMA environmental pre-screening summary card rendered
 *   inside ParcelPlanningTab with a 1-click deep link to /app/environmental.
 *
 * RESPONSIBILITIES:
 *   - Run deterministic 5-theme screening via NemaScreeningService
 *   - Display canonical tri-state verdicts across Biodiversity, Freshwater,
 *     Coastal, Heritage, and Aquifer themes
 *   - Surface deterministic NEMA process route and competent authority count
 *   - Provide an accessible deep link to /app/environmental?erf=<erfNumber>
 *
 * ARCHITECTURE ROLE:
 *   Embedded planning summary card consumed by ParcelPlanningTab.tsx.
 *   Does not import PDF or Shapefile export modules to preserve lazy chunks.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, ShieldAlert, Trees } from 'lucide-react';
import { nemaScreeningService } from '@/services/spatial/NemaScreeningService';
import type { NemaThemeVerdict } from '@/types/nemaScreening';
import type { ErfRecord } from '@/types/spatial';

export interface NemaScreeningSummaryCardProps {
  feature: ErfRecord;
  constructionYear?: number | null;
}

function getVerdictBadgeClasses(verdict: NemaThemeVerdict): string {
  switch (verdict) {
    case 'INTERSECTS':
      return 'bg-state-error-bg text-state-error border-state-error/30';
    case 'BUFFER_PROXIMITY':
      return 'bg-state-warning-bg text-state-warning border-state-warning/30';
    case 'NO_MAPPED_INTERSECTION':
      return 'bg-state-info-bg text-state-info border-state-info/30';
    case 'UNKNOWN_COVERAGE':
    default:
      return 'bg-surface-100 text-fg-secondary border-border-default';
  }
}

function formatVerdictShort(verdict: NemaThemeVerdict): string {
  switch (verdict) {
    case 'INTERSECTS':
      return 'Intersects';
    case 'BUFFER_PROXIMITY':
      return 'Buffer';
    case 'NO_MAPPED_INTERSECTION':
      return 'No Mapped Hit';
    case 'UNKNOWN_COVERAGE':
    default:
      return 'Unknown';
  }
}

export const NemaScreeningSummaryCard: React.FC<NemaScreeningSummaryCardProps> = ({
  feature,
  constructionYear,
}) => {
  const navigate = useNavigate();

  const screening = useMemo(() => {
    const featAny = feature as unknown as Record<string, unknown>;
    const center = feature.center;
    const lng =
      center?.lng ??
      (typeof featAny.centroidLng === 'number' ? featAny.centroidLng : undefined) ??
      (Array.isArray(featAny.lngLat) ? Number(featAny.lngLat[0]) : undefined);
    const lat =
      center?.lat ??
      (typeof featAny.centroidLat === 'number' ? featAny.centroidLat : undefined) ??
      (Array.isArray(featAny.lngLat) ? Number(featAny.lngLat[1]) : undefined);

    const coords: [number, number] | null =
      lng !== undefined && lat !== undefined && Number.isFinite(lng) && Number.isFinite(lat)
        ? [lng, lat]
        : null;

    const currentYear = new Date().getFullYear();
    const structureAgeYears =
      constructionYear && Number.isFinite(constructionYear)
        ? Math.max(0, currentYear - constructionYear)
        : null;

    const rawExtent = Number(feature.areaSqm);
    const extentM2 = Number.isFinite(rawExtent) && rawExtent > 0 ? rawExtent : null;

    return nemaScreeningService.evaluate({
      parcelId: String(feature.id || feature.erfNumber || 'parcel'),
      erfNumber: String(feature.erfNumber || feature.id || 'Unknown'),
      suburb: String(feature.suburb || feature.allotmentArea || 'Cape Town'),
      extentM2,
      coordinates: coords,
      checklistOverrides: {
        structureAgeYears,
      },
    });
  }, [feature, constructionYear]);

  const erfParam = encodeURIComponent(String(feature.erfNumber || feature.id || ''));

  return (
    <div className="bg-elevated rounded-xl border border-border-default p-4 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold uppercase tracking-wider text-fg-primary flex items-center gap-1.5">
          <Trees className="w-4 h-4 text-primary-600" aria-hidden="true" />
          NEMA 5-Theme Pre-Screener
        </span>
        <span className="inline-flex items-center rounded-md border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 text-[10px] font-semibold text-primary-600">
          {screening.processRoute.replace(/_/g, ' ')}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {screening.themeList.map((theme) => (
          <div
            key={theme.theme}
            className="flex items-center justify-between gap-2 rounded-lg border border-border-default bg-surface-50 px-2.5 py-1.5"
          >
            <span className="text-[11px] font-medium text-fg-primary truncate">
              {theme.theme.charAt(0).toUpperCase() + theme.theme.slice(1)}
            </span>
            <span
              className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getVerdictBadgeClasses(theme.verdict)}`}
            >
              {formatVerdictShort(theme.verdict)}
            </span>
          </div>
        ))}
      </div>

      <div className="flex items-start gap-2 rounded-lg border border-border-default bg-surface-50 px-2.5 py-2 text-[11px] text-fg-secondary">
        <ShieldAlert className="w-3.5 h-3.5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
        <span>
          {screening.triggeredActivities.length} statutory trigger
          {screening.triggeredActivities.length === 1 ? '' : 's'} •{' '}
          {screening.competentAuthorities.length} authorities routed. Advisory pre-screen only; never certifies environmental clearance.
        </span>
      </div>

      <button
        type="button"
        onClick={() => navigate(`/app/environmental${erfParam ? `?erf=${erfParam}` : ''}`)}
        className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-lg border border-primary-500/40 bg-primary-500/10 hover:bg-primary-500/20 text-primary-600 font-semibold text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
      >
        <span>Open EAP NEMA Studio &amp; Scoping Pack</span>
        <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
};
