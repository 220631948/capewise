/**
 * ============================================================
 * FILE: src/components/commercial/PublicScreenerHandoffStrip.tsx
 * PURPOSE:
 *   Compact cross-screener handoff strip mounted on public Cape Town
 *   screening pages so guests can chain 2 to 3 relevant next checks for
 *   their active parcel without re-entering erf, suburb, zoning, area,
 *   or valuation parameters.
 *
 * RESPONSIBILITIES:
 *   - Suggest 2 to 3 contextual next public screeners based on currentRoute
 *   - Merge optional page-level parcelOverride with PublicParcelContext.parcel
 *   - Build parcel-preserving URLs via createPublicParcelLinkBuilders().resolveToolHref()
 *   - Surface provisional utility disclaimer when linking to /rates, /sell-ready,
 *     or /water-resilience while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false
 *   - Keep >=44px touch targets and semantic theme tokens from src/index.css
 *
 * ARCHITECTURE ROLE:
 *   Shared guest conversion and cross-tool continuity strip across public
 *   acquisition screeners.
 *
 * KEY ELEMENTS:
 *   - PUBLIC_SCREENER_NEXT_CHECKS (exported route-to-suggestions map)
 *   - PublicScreenerHandoffStripProps
 *   - PublicScreenerHandoffStrip (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react (ArrowRight, Compass)
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - @/config/publicNavCatalog (PUBLIC_ACQUISITION_ROUTES)
 *   - @/contexts/PublicParcelContext (createPublicParcelLinkBuilders, EMPTY_PUBLIC_PARCEL, hasParcelIdentity, useOptionalPublicParcel, PublicParcelState)
 *
 * DATA FLOW:
 *   Input: currentRoute + optional parcelOverride + optional PublicParcelContext
 *   Output: Compact card strip of parcel-aware Links to next relevant screeners
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created compact cross-screener handoff strip preserving
 *     non-PII PublicParcelContext parameters across public screeners.
 *
 * AI AGENT NOTES:
 *   - Keep strictly non-PII (erf, suburb, sg26, zoning, extentM2, valuationZar only).
 *   - Use semantic theme tokens only (bg-elevated, bg-canvas, border-border-default,
 *     text-fg-primary, text-fg-secondary) and >=44px touch targets.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Compass } from 'lucide-react';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  PUBLIC_ACQUISITION_ROUTES,
  type PublicNavCatalogEntry,
} from '@/config/publicNavCatalog';
import {
  createPublicParcelLinkBuilders,
  EMPTY_PUBLIC_PARCEL,
  hasParcelIdentity,
  useOptionalPublicParcel,
  type PublicParcelState,
} from '@/contexts/PublicParcelContext';

export const PUBLIC_SCREENER_NEXT_CHECKS: Readonly<Record<string, readonly string[]>> = {
  '/second-dwelling': ['/micro-developer', '/water-resilience', '/cad-preview'],
  '/rates': ['/sell-ready', '/cad-preview', '/water-resilience'],
  '/str-screener': ['/rates', '/hospitality-screener', '/water-resilience'],
  '/micro-developer': ['/second-dwelling', '/cad-preview', '/rates'],
  '/water-resilience': ['/rates', '/sell-ready', '/second-dwelling'],
  '/hospitality-screener': ['/liquor-screener', '/rates', '/cad-preview'],
  '/semigration-screener': ['/water-resilience', '/rates', '/second-dwelling'],
  '/sell-ready': ['/rates', '/water-resilience', '/cad-preview'],
  '/cad-preview': ['/second-dwelling', '/micro-developer', '/rates'],
};

const UTILITY_PROVISIONAL_TARGETS = new Set(['/rates', '/sell-ready', '/water-resilience']);

const ACQUISITION_BY_PATH: ReadonlyMap<string, PublicNavCatalogEntry> = new Map(
  PUBLIC_ACQUISITION_ROUTES.map((entry) => [entry.canonicalTarget, entry]),
);

export interface PublicScreenerHandoffStripProps {
  /** Canonical path of the currently active public screener (e.g. '/second-dwelling'). */
  currentRoute: string;
  /** Optional live parcel overrides from the current page's form or lookup state. */
  parcelOverride?: Partial<PublicParcelState>;
  /** Optional additional className for spacing alignment. */
  className?: string;
}

export const PublicScreenerHandoffStrip: React.FC<PublicScreenerHandoffStripProps> = ({
  currentRoute,
  parcelOverride,
  className,
}) => {
  const publicParcel = useOptionalPublicParcel();

  const effectiveParcel = useMemo<PublicParcelState>(() => {
    const base = publicParcel?.parcel ?? EMPTY_PUBLIC_PARCEL;
    if (!parcelOverride) return base;
    return {
      erf: parcelOverride.erf !== undefined ? parcelOverride.erf : base.erf,
      suburb: parcelOverride.suburb !== undefined ? parcelOverride.suburb : base.suburb,
      sg26: parcelOverride.sg26 !== undefined ? parcelOverride.sg26 : base.sg26,
      zoning: parcelOverride.zoning !== undefined ? parcelOverride.zoning : base.zoning,
      extentM2: parcelOverride.extentM2 !== undefined ? parcelOverride.extentM2 : base.extentM2,
      valuationZar:
        parcelOverride.valuationZar !== undefined ? parcelOverride.valuationZar : base.valuationZar,
    };
  }, [publicParcel?.parcel, parcelOverride]);

  const suggestions = useMemo(() => {
    const targetPaths = PUBLIC_SCREENER_NEXT_CHECKS[currentRoute] ?? [
      '/rates',
      '/second-dwelling',
      '/water-resilience',
    ];
    const builders = createPublicParcelLinkBuilders(effectiveParcel);
    return targetPaths
      .map((targetPath) => {
        const meta = ACQUISITION_BY_PATH.get(targetPath);
        if (!meta) return null;
        return {
          meta,
          href: builders.resolveToolHref(meta.canonicalTarget),
        };
      })
      .filter((item): item is { meta: PublicNavCatalogEntry; href: string } => item !== null);
  }, [currentRoute, effectiveParcel]);

  if (suggestions.length === 0) {
    return null;
  }

  const parcelActive = hasParcelIdentity(effectiveParcel);
  const parcelLabel = parcelActive
    ? [
        effectiveParcel.erf ? `Erf ${effectiveParcel.erf}` : null,
        effectiveParcel.suburb,
      ]
        .filter(Boolean)
        .join(', ')
    : null;

  const linksUtilityTool = suggestions.some((item) =>
    UTILITY_PROVISIONAL_TARGETS.has(item.meta.canonicalTarget),
  );

  return (
    <section
      aria-label="Next parcel checks"
      className={`rounded-2xl border border-border-default bg-elevated p-5 ${className ?? ''}`}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-mono font-bold uppercase tracking-wider text-primary-500">
            <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Continue Screening This Parcel</span>
          </div>
          <p className="text-xs text-fg-secondary">
            {parcelLabel
              ? `Carry ${parcelLabel} directly into related indicative checks without re-entering parcel details.`
              : 'Jump directly into related indicative Cape Town screeners with your parcel parameters preserved.'}
          </p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        {suggestions.map(({ meta, href }) => (
          <Link
            key={meta.canonicalTarget}
            to={href}
            className="group flex min-h-[44px] flex-col justify-between gap-1.5 rounded-xl border border-border-default bg-canvas px-4 py-3 text-left transition-colors hover:border-primary-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <span className="flex items-center justify-between gap-2 text-xs font-bold text-fg-primary group-hover:text-primary-500">
              <span>{meta.label}</span>
              <ArrowRight
                className="h-3.5 w-3.5 shrink-0 text-primary-500 transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </span>
            <span className="text-[11px] leading-snug text-fg-secondary line-clamp-2">
              {meta.description}
            </span>
          </Link>
        ))}
      </div>

      {!ANNEXURE6_FIXED_UTILITIES_VERIFIED && linksUtilityTool && (
        <p className="mt-3 text-[11px] text-fg-secondary">
          Indicative screening only: fixed municipal water, sanitation, and refuse availability
          charges remain provisional pending primary Annexure 6 tariff verification.
        </p>
      )}
    </section>
  );
};
