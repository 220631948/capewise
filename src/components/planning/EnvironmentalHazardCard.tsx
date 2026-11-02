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
  assessment: EnvironmentalHazardResult;
  parcelSg26?: string;
  className?: string;
}

export const EnvironmentalHazardCard: React.FC<EnvironmentalHazardCardProps> = ({
  assessment,
  parcelSg26,
  className = '',
}) => {
  const [showAllHazards, setShowAllHazards] = useState(false);
  const [showCitations, setShowCitations] = useState(false);

  const {
    verdict,
    hazardIntersects,
    bufferProximity,
    primaryHazard,
    allHazards,
    nearestDistanceMeters,
    statutoryNotice,
    citations,
  } = assessment;

  // Verdict configuration adhering to surface tokens & WCAG AA contrast
  const verdictConfig = {
    HAZARD_INTERSECTS: {
      badgeText: '🌊 Environmental Hazard Intersects',
      badgeClass:
        'bg-red-50 text-red-800 dark:bg-red-950/40 dark:text-red-300 border-red-200 dark:border-red-800',
      icon: ShieldAlert,
      iconColor: 'text-red-600 dark:text-red-400',
      title: 'Statutory Hazard Intersection Detected',
      description:
        'Erf intersects a promulgated environmental hazard zone. Building development restrictions, finished floor elevation rules, or hard blocker caps apply.',
    },
    BUFFER_PROXIMITY: {
      badgeText: '⚠️ Near Hazard Zone (100m Buffer)',
      badgeClass:
        'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-300 border-amber-200 dark:border-amber-800',
      icon: AlertTriangle,
      iconColor: 'text-amber-600 dark:text-amber-400',
      title: '100m Metric Proximity Advisory',
      description:
        'Parcel boundary is situated within 100 meters of a mapped flood or coastal zone. Heightened stormwater attenuation review and freeboard advisories apply.',
    },
    NO_MAPPED_INTERSECTION: {
      badgeText: 'Environmental: No Mapped Hazard (Caveat Applies)',
      badgeClass:
        'bg-surface-100 text-surface-800 dark:bg-surface-800 dark:text-surface-200 border-surface-200 dark:border-surface-700',
      icon: Info,
      iconColor: 'text-surface-600 dark:text-surface-400',
      title: 'Outside Promulgated Regional Hazard Extent',
      description:
        'No mapped 1:50/1:100 yr floodline or coastal setback intersection in City of Cape Town / WCG datasets. Mapped lines do not cover unmodeled micro-catchments or localized ponding.',
    },
    UNKNOWN: {
      badgeText: 'Environmental: Data Unavailable',
      badgeClass:
        'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-400 border-surface-200 dark:border-surface-700',
      icon: Info,
      iconColor: 'text-surface-500 dark:text-surface-400',
      title: 'Hazard Screening Incomplete',
      description:
        'Parcel coordinates could not be resolved or lie outside metropolitan spatial extent. Manual survey required.',
    },
  }[verdict];

  const CurrentIcon = verdictConfig.icon;

  return (
    <section
      aria-labelledby="environmental-hazard-heading"
      className={`rounded-xl border border-surface-200 dark:border-surface-800 bg-surface-50 dark:bg-surface-900 p-5 shadow-sm transition-all ${className}`}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-200 dark:border-surface-800 pb-3">
        <div className="flex items-center gap-2">
          <CurrentIcon className={`h-5 w-5 ${verdictConfig.iconColor}`} aria-hidden="true" />
          <h3
            id="environmental-hazard-heading"
            className="text-base font-semibold text-surface-900 dark:text-surface-50 tracking-tight"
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
      <div className="mt-3 text-sm text-surface-700 dark:text-surface-300">
        <p className="font-medium text-surface-900 dark:text-surface-100">
          {verdictConfig.title}
        </p>
        <p className="mt-1 text-xs leading-relaxed text-surface-600 dark:text-surface-400">
          {verdictConfig.description}
        </p>
      </div>

      {/* Primary Hazard Detail */}
      {primaryHazard && (
        <div className="mt-4 rounded-lg border border-surface-200 dark:border-surface-800 bg-surface-100/60 dark:bg-surface-800/40 p-3.5 text-xs">
          <div className="flex items-start justify-between gap-2">
            <div>
              <span className="font-semibold text-surface-900 dark:text-surface-100">
                {primaryHazard.watercourseOrReach}
              </span>
              <div className="mt-1 flex flex-wrap gap-2 text-surface-600 dark:text-surface-400">
                <span className="rounded bg-surface-200 dark:bg-surface-700 px-1.5 py-0.5 font-mono">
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
              <span className="rounded bg-red-100 dark:bg-red-900/60 px-2 py-0.5 text-[11px] font-semibold text-red-800 dark:text-red-200">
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
            className="flex items-center gap-1.5 text-xs font-medium text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100"
          >
            {showAllHazards ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {showAllHazards
              ? 'Hide additional hazard details'
              : `View all ${allHazards.length} identified hazard zones`}
          </button>

          {showAllHazards && (
            <ul className="mt-2 space-y-2 border-l-2 border-surface-300 dark:border-surface-700 pl-3">
              {allHazards.map((h, i) => (
                <li key={`${h.hazardId}-${i}`} className="text-xs text-surface-600 dark:text-surface-400">
                  <span className="font-medium text-surface-800 dark:text-surface-200">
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
      <div className="mt-4 rounded-lg bg-surface-100 dark:bg-surface-800/80 p-3 text-xs text-surface-600 dark:text-surface-400">
        <div className="flex items-start gap-2">
          <Info className="h-4 w-4 flex-shrink-0 text-surface-500 dark:text-surface-400 mt-0.5" />
          <div className="space-y-1">
            <p className="font-medium text-surface-700 dark:text-surface-300">
              Statutory Safe-Harbor Disclosure
            </p>
            <p className="leading-relaxed">{statutoryNotice}</p>
          </div>
        </div>
      </div>

      {/* Legal Citations Accordion */}
      {citations && citations.length > 0 && (
        <div className="mt-3 border-t border-surface-200 dark:border-surface-800 pt-3">
          <button
            type="button"
            onClick={() => setShowCitations(!showCitations)}
            aria-expanded={showCitations}
            className="flex w-full items-center justify-between text-xs font-medium text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100"
          >
            <span>Statutory Authorities & Proclamations ({citations.length})</span>
            {showCitations ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>

          {showCitations && (
            <div className="mt-2 space-y-2">
              {citations.map((c, idx) => (
                <div
                  key={idx}
                  className="rounded bg-surface-100/80 dark:bg-surface-800/60 p-2.5 text-xs text-surface-700 dark:text-surface-300"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-surface-900 dark:text-surface-100">
                      {c.statute}
                    </span>
                    <span className="rounded bg-surface-200 dark:bg-surface-700 px-1.5 py-0.5 text-[10px] font-mono text-surface-700 dark:text-surface-300">
                      {c.authority}
                    </span>
                  </div>
                  <p className="mt-0.5 text-surface-600 dark:text-surface-400">{c.section}</p>
                  {c.gazetteNotice && (
                    <p className="mt-0.5 text-[11px] text-surface-500 dark:text-surface-400">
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
