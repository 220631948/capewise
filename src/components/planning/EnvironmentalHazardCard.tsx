/**
 * ============================================================
 * FILE: src/components/planning/EnvironmentalHazardCard.tsx
 * PURPOSE:
 *   Shared UI presentation card for Environmental Floodlines,
 *   Coastal Setback Lines, and High-Water Mark statutory screening
 *   (PBI-016 / FEAT-SPAT-002 / QDR-088).
 *
 * RESPONSIBILITIES:
 *   - Render tri-state statutory verdict badge under QDR-088:
 *     - HAZARD_INTERSECTS (Red-600): Direct floodline or coastal setback intersection
 *     - BUFFER_PROXIMITY (Amber-600): Within 100m metric buffer of hazard zone
 *     - NO_MAPPED_INTERSECTION (Surface-700): Beyond 100m; caveat applies
 *     - UNKNOWN (Surface-400): Coordinates invalid or Null Island
 *   - Display primary hazard details (watercourse, reach, recurrence interval, restriction)
 *   - Enforce PRAR-X Pattern 2: Strict prohibition on "Clear" or "Flood-Clear" badges
 *   - Render expandable statutory citations (NWA §144, NEM:ICMA §15, Coastal By-Law 2020)
 *   - Adhere strictly to surface-50..900 design tokens and WCAG AA contrast standards
 *
 * ARCHITECTURE ROLE:
 *   Presentation component consumed by PropertyOverviewCard, RightDetailDrawer,
 *   and PlanningScreening views.
 * ============================================================
 */

import React, { useState } from 'react';
import {
  AlertTriangle,
  ShieldAlert,
  Info,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  EnvironmentalHazardResult,
} from '@/types/environmentalHazard';

export interface EnvironmentalHazardCardProps {
  assessment?: EnvironmentalHazardResult | null;
  parcelSg26?: string;
  isLoading?: boolean;
  isUnavailable?: boolean;
  unavailableMessage?: string | null;
  className?: string;
}

export const EnvironmentalHazardCard: React.FC<EnvironmentalHazardCardProps> = ({
  assessment,
  parcelSg26,
  isLoading = false,
  isUnavailable = false,
  unavailableMessage = null,
  className = '',
}) => {
  const [showAllHazards, setShowAllHazards] = useState(false);
  const [showCitations, setShowCitations] = useState(false);

  if (isLoading) {
    return (
      <section
        aria-label="Loading environmental hazard screening"
        aria-busy="true"
        className={`rounded-xl border border-border-default bg-elevated p-5 shadow-sm animate-pulse space-y-3 ${className}`}
      >
        <div className="h-5 w-56 rounded bg-muted" />
        <div className="h-12 w-full rounded-lg bg-muted" />
        <div className="h-10 w-3/4 rounded-lg bg-muted" />
      </section>
    );
  }

  if (isUnavailable || !assessment) {
    return (
      <section
        aria-labelledby="environmental-hazard-heading"
        data-testid="environmental-hazard-unavailable"
        className={`rounded-xl border border-border-default bg-elevated p-5 shadow-sm transition-all ${className}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
          <div className="flex items-center gap-2">
            <Info className="h-5 w-5 text-fg-secondary" aria-hidden="true" />
            <h3
              id="environmental-hazard-heading"
              className="text-base font-semibold text-fg-primary tracking-tight"
            >
              Environmental Flood & Coastal Setback Screener
            </h3>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border-default bg-muted px-3 py-1 text-xs font-semibold text-fg-secondary">
            Environmental: Screening Unavailable
          </span>
        </div>
        <div className="mt-3 rounded-lg bg-muted/80 p-3 text-xs text-fg-secondary space-y-1">
          <p className="font-medium text-fg-primary">
            Metro-wide spatial screening temporarily unavailable
          </p>
          <p className="leading-relaxed">
            {unavailableMessage ||
              'Environmental hazard spatial screening could not be completed. Do not assume this parcel is free of flood, wetland, or coastal setback constraints; verify against City of Cape Town registers.'}
          </p>
        </div>
      </section>
    );
  }

  const {
    verdict,
    hazardIntersects,
    bufferProximity,
    primaryHazard,
    allHazards,
    nearestDistanceMeters,
    statutoryNotice,
    citations,
    datasetProvenance,
  } = assessment;

  // Verdict configuration adhering to surface tokens & WCAG AA contrast
  const verdictConfig = {
    HAZARD_INTERSECTS: {
      badgeText: '🌊 Environmental Hazard Intersects',
      badgeClass:
        'bg-state-error-bg text-state-error border-state-error-border',
      icon: ShieldAlert,
      iconColor: 'text-state-error',
      title: 'Statutory Hazard Intersection Detected',
      description:
        'Erf intersects a promulgated environmental hazard zone. Building development restrictions, finished floor elevation rules, or hard blocker caps apply.',
    },
    BUFFER_PROXIMITY: {
      badgeText: '⚠️ Near Hazard Zone (100m Buffer)',
      badgeClass:
        'bg-state-warning-bg text-state-warning border-state-warning-border',
      icon: AlertTriangle,
      iconColor: 'text-state-warning',
      title: '100m Metric Proximity Advisory',
      description:
        'Parcel boundary is situated within 100 meters of a mapped flood or coastal zone. Heightened stormwater attenuation review and freeboard advisories apply.',
    },
    NO_MAPPED_INTERSECTION: {
      badgeText: 'Environmental: No Mapped Hazard (Caveat Applies)',
      badgeClass:
        'bg-muted text-fg-primary border-border-default',
      icon: Info,
      iconColor: 'text-fg-secondary',
      title: 'Outside Promulgated Regional Hazard Extent',
      description:
        'No mapped 1:50/1:100 yr floodline or coastal setback intersection in City of Cape Town / WCG datasets. Mapped lines do not cover unmodeled micro-catchments or localized ponding.',
    },
    UNKNOWN: {
      badgeText: 'Environmental: Data Unavailable',
      badgeClass:
        'bg-muted text-fg-secondary border-border-default',
      icon: Info,
      iconColor: 'text-fg-secondary',
      title: 'Hazard Screening Incomplete',
      description:
        'Parcel coordinates could not be resolved or lie outside metropolitan spatial extent. Manual survey required.',
    },
  }[verdict];

  const CurrentIcon = verdictConfig.icon;

  return (
    <section
      aria-labelledby="environmental-hazard-heading"
      className={`rounded-xl border border-border-default bg-elevated p-5 shadow-sm transition-all ${className}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
        <div className="flex items-center gap-2">
          <CurrentIcon className={`h-5 w-5 ${verdictConfig.iconColor}`} aria-hidden="true" />
          <h3
            id="environmental-hazard-heading"
            className="text-base font-semibold text-fg-primary tracking-tight"
          >
            Environmental Flood & Coastal Setback Screener
          </h3>
        </div>

        {/* Canonical Tri-State Badge */}
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${verdictConfig.badgeClass}`}
        >
          {verdictConfig.badgeText}
        </span>
      </div>

      {/* Primary Verdict Summary */}
      <div className="mt-3 text-sm text-fg-secondary">
        <p className="font-medium text-fg-primary">
          {verdictConfig.title}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-fg-secondary">
          {verdictConfig.description}
        </p>
      </div>

      {/* Primary Hazard Detail */}
      {primaryHazard && (
        <div className="mt-4 rounded-lg border border-border-default bg-muted/60 p-3.5 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="font-semibold text-fg-primary">
                {primaryHazard.watercourseOrReach}
              </span>
              <div className="mt-1 flex flex-wrap gap-2 text-fg-secondary">
                <span className="rounded bg-muted px-1.5 py-0.5 font-mono">
                  {primaryHazard.hazardType}
                </span>
                {primaryHazard.recurrenceIntervalYears && (
                  <span>Recurrence: 1:{primaryHazard.recurrenceIntervalYears} yr</span>
                )}
                <span>
                  Distance:{' '}
                  {primaryHazard.distanceMeters === 0 ? 'Inside (0m)' : `${primaryHazard.distanceMeters}m`}
                </span>
              </div>
            </div>

            {primaryHazard.developmentRestricted && (
              <span className="rounded bg-state-error-bg px-2 py-0.5 text-[11px] font-semibold text-state-error">
                Development Restricted
              </span>
            )}
          </div>
        </div>
      )}

      {/* Additional Intersecting / Proximal Hazards Toggle */}
      {allHazards.length > 1 && (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setShowAllHazards(!showAllHazards)}
            aria-expanded={showAllHazards}
            className="min-h-6 flex items-center gap-1.5 text-xs font-medium text-fg-secondary hover:text-fg-primary"
          >
            {showAllHazards ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {showAllHazards
              ? 'Hide additional hazard details'
              : `View all ${allHazards.length} identified hazard zones`}
          </button>

          {showAllHazards && (
            <ul className="mt-2 space-y-2 border-l-2 border-border-default pl-3">
              {allHazards.map((h, i) => (
                <li key={`${h.hazardId}-${i}`} className="text-xs text-fg-secondary">
                  <span className="font-medium text-fg-primary">
                    {h.watercourseOrReach}
                  </span>{' '}
                  ({h.hazardType}) —{' '}
                  {h.distanceMeters === 0 ? 'Intersecting (0m)' : `${h.distanceMeters}m`}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Statutory Advisory Notice */}
      <div className="mt-4 rounded-lg bg-muted/80 p-3 text-xs text-fg-secondary">
        <div className="flex items-start gap-2">
          <Info className="h-4 w-4 shrink-0 text-fg-secondary mt-0.5" />
          <div className="space-y-1">
            <p className="font-medium text-fg-secondary">
              Statutory Safe-Harbor Disclosure
            </p>
            <p className="leading-relaxed">{statutoryNotice}</p>
            {datasetProvenance?.unmappedDatasets && datasetProvenance.unmappedDatasets.length > 0 && (
              <p className="leading-relaxed text-[11px] text-fg-secondary">
                {datasetProvenance.unmappedDatasets[0]}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Legal Citations Accordion */}
      {citations && citations.length > 0 && (
        <div className="mt-3 border-t border-border-default pt-3">
          <button
            type="button"
            onClick={() => setShowCitations(!showCitations)}
            aria-expanded={showCitations}
            className="min-h-6 flex w-full items-center justify-between text-xs font-medium text-fg-secondary hover:text-fg-primary"
          >
            <span>Statutory Authorities & Proclamations ({citations.length})</span>
            {showCitations ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showCitations && (
            <div className="mt-2 space-y-2">
              {citations.map((c, idx) => (
                <div
                  key={idx}
                  className="rounded bg-muted/80 p-2.5 text-xs text-fg-secondary"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-fg-primary">
                      {c.statute}
                    </span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-mono text-fg-secondary">
                      {c.authority}
                    </span>
                  </div>
                  <p className="mt-0.5 text-fg-secondary">{c.section}</p>
                  {c.gazetteNotice && (
                    <p className="mt-0.5 text-[11px] text-fg-secondary">
                      Proclamation: {c.gazetteNotice}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
