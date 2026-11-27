/**
 * ============================================================
 * FILE: src/components/map/drawer/sections/ZoningSection.tsx
 * PURPOSE:
 *   Indicative zoning screen for RightDetailDrawer — displays DMS 2015
 *   zoning classification and development parameters for the selected parcel.
 *
 * RESPONSIBILITIES:
 *   - Render live CoCT zoning classification from the parcel record
 *   - Display DMS 2015 development parameters from zoningEnvelope (floor factor,
 *     max height, coverage, setbacks, second dwelling, primary uses)
 *   - Show statutory context: zoning scheme, retrieved date, source
 *   - Mark all derived bulk parameters as indicative (COMPUTED tier) —
 *     not a municipal zoning certificate
 *   - Handle loading and empty states gracefully
 *
 * ARCHITECTURE ROLE:
 *   Leaf section component in the drawer modularization tree.
 *   Owned by RightDetailDrawer shell via DrawerTabComponentProps.
 *
 * DATA FLOW:
 *   Input: tabContext.feature (ParcelRecord) + tabContext.zoningEnvelope
 *   Output: Zoning classification card grid + statutory provenance strip
 *
 * DEPENDENCIES:
 *   - @/components/ui/ConfidenceBadge (tier badge)
 *   - @/types/confidence (DataConfidenceTier)
 *   - @/lib/utils (cn)
 *
 * DESIGN TOKENS: surface-*, primary-*, state-* only — never raw accent colors.
 * ============================================================
 */
import React from 'react';
import { Scale, Info } from 'lucide-react';
import { ConfidenceBadge } from '@/components/ui/ConfidenceBadge';
import { DataConfidenceTier } from '@/types/confidence';
import { cn } from '@/lib/utils';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';

const SCHEME_DEFAULT = 'DMS 2015';

/**
 * Determine the semantic state token for a zoning code's DMS base zone.
 * Used only for the code chip — never for user text.
 */
function zoningStateToken(zoningCode: string | undefined): string {
  if (!zoningCode) return 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300 border-surface-200 dark:border-surface-700';
  const code = zoningCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.startsWith('SR') || code.startsWith('GR')) return 'bg-primary-500/10 text-primary-700 dark:text-primary-300 border-primary-500/20';
  if (code.startsWith('GB') || code.startsWith('MU') || code.startsWith('LB')) return 'bg-state-info/10 text-state-info border-state-info/20';
  if (code.startsWith('CO') || code.startsWith('OS')) return 'bg-state-success/10 text-state-success border-state-success/20';
  if (code.startsWith('GI') || code.startsWith('ME') || code.startsWith('MI')) return 'bg-state-warning/10 text-state-warning border-state-warning/20';
  return 'bg-surface-100 text-surface-600 dark:bg-surface-800 dark:text-surface-300 border-surface-200 dark:border-surface-700';
}

/** Narrow an index-signature `unknown` value to a string. */
function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Narrow an index-signature `unknown` value to a finite number. */
function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Split a zoning description like "Single Residential 1: Conventional Housing (SR1)" into code. */
function extractBaseCode(zoning: string | undefined, category: string | undefined): string | undefined {
  const candidates = [zoning, category];
  for (const c of candidates) {
    if (!c) continue;
    // Pattern-match a DMS base zone code embedded in prose
    const m = c.toUpperCase().match(/\b(SR|GR|GB|MU|LB|CO|OS|GI|ME|MI|TR|SA)\s?(\d{1,2})\b/);
    if (m) return `${m[1]}${m[2]}`;
    // Direct compact code
    const direct = c.toUpperCase().match(/^[A-Z]{2}\s?\d{1,2}$/);
    if (direct) return direct[0].replace(/\s/g, '');
  }
  return undefined;
}

export interface ZoningSectionProps {
  tabContext: DrawerTabComponentProps;
  className?: string;
}

export const ZoningSection: React.FC<ZoningSectionProps> = ({
  tabContext,
  className,
}) => {
  const { feature, zoningEnvelope } = tabContext;

  if (!feature) {
    return (
      <div className={cn('flex flex-col items-center justify-center text-center py-8 px-4', className)}>
        <div className="h-12 w-12 rounded-full bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 flex items-center justify-center text-surface-400 mb-3">
          <Scale className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-surface-900 dark:text-surface-100 mb-1">
          No parcel selected
        </h3>
        <p className="text-xs text-surface-500 leading-relaxed max-w-[220px]">
          Select a land parcel on the map to view its indicative zoning classification and
          DMS 2015 development parameters.
        </p>
      </div>
    );
  }

  const zoningRaw = asString(feature.zoning);
  const zoningCategory = asString(feature.zoningCategory);
  const zoningScheme = asString(feature.zoningScheme) ?? SCHEME_DEFAULT;
  const baseCode = extractBaseCode(zoningRaw, zoningCategory) ?? zoningEnvelope.zoningCode;
  const envelopeCode = zoningEnvelope.zoningCode || baseCode;

  const marketValuation = feature.lastValuation ?? feature.marketValuation ?? feature.valuationZar ?? null;
  const extentM2 = feature.areaSqm ?? feature.extentSqm ?? feature.extentM2 ?? null;
  const usesRaw = zoningEnvelope.primaryUses;
  const permittedUses = usesRaw.split(',').map((u: string) => u.trim()).filter(Boolean);

  const zoningFeaturePresent = feature.zoningFeature != null;

  return (
    <div className={cn('flex flex-col gap-4 py-4', className)}>
      {/* ── Zoning classification header ── */}
      <div className="bg-surface-50/80 dark:bg-surface-900/80 backdrop-blur-xs p-4 rounded-xl border border-surface-200/80 dark:border-surface-800 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 uppercase tracking-wider truncate">
              Zoning Classification
            </h4>
          </div>
          <span className={cn(
            'text-xs font-mono font-bold px-2.5 py-0.5 rounded-full border shrink-0',
            zoningStateToken(baseCode)
          )}>
            {baseCode ?? envelopeCode ?? '—'}
          </span>
        </div>

        {/* Zoning description */}
        {zoningRaw && (
          <p className="text-sm font-medium text-surface-800 dark:text-surface-200 leading-relaxed break-words min-w-0">
            {zoningRaw}
          </p>
        )}

        {/* Scheme + indicative badge row */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">
            Scheme: {zoningScheme}
          </span>
          <span className="text-[10px] text-surface-400">•</span>
          <ConfidenceBadge
            tier={DataConfidenceTier.COMPUTED}
            source="DMS 2015 rule table — indicative bulk parameters, not a municipal zoning certificate"
          />
        </div>

        {/* Statutory disclaimer */}
        {zoningEnvelope.disclaimer && (
          <p className="text-[11px] text-surface-600 dark:text-surface-400 leading-relaxed border-t border-surface-200/60 dark:border-surface-800/60 pt-2">
            {zoningEnvelope.disclaimer}
          </p>
        )}
      </div>

      {/* ── Development parameters grid ── */}
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Floor Factor</div>
          <div className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
            {zoningEnvelope.floorFactor.toFixed(1)}
          </div>
          <div className="tabular-nums font-mono text-[10px] text-surface-500 truncate">
            {zoningEnvelope.maxPermissibleBulkM2} m² bulk
          </div>
        </div>

        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Max Height</div>
          <div className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
            {zoningEnvelope.maxHeightM.toFixed(1)}m
          </div>
          <div className="text-[10px] text-surface-500">wall plate</div>
        </div>

        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Coverage</div>
          <div className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
            {zoningEnvelope.coveragePct}%
          </div>
          <div className="tabular-nums font-mono text-[10px] text-surface-500 truncate">
            {zoningEnvelope.maxFootprintM2} m² base
          </div>
        </div>

        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">2nd Dwelling</div>
          <div className={cn('text-xs font-bold pt-0.5', zoningEnvelope.secondDwellingAllowed ? 'text-state-success' : 'text-state-warning')}>
            {zoningEnvelope.secondDwellingAllowed ? 'Permitted' : 'Consent'}
          </div>
          <div className="text-[10px] text-surface-500">As of right</div>
        </div>

        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Street Setback</div>
          <div className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
            {zoningEnvelope.streetSetbackM.toFixed(1)}m
          </div>
          <div className="text-[10px] text-surface-500">boundary</div>
        </div>

        <div className="bg-surface-100/70 dark:bg-surface-800/60 p-3 rounded-lg border border-surface-200/60 dark:border-surface-700/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Common Setback</div>
          <div className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
            {zoningEnvelope.boundarySetbackM.toFixed(1)}m
          </div>
          <div className="text-[10px] text-surface-500">boundary</div>
        </div>
      </div>

      {/* ── Extent & valuation strip ── */}
      <div className="grid grid-cols-2 gap-2">
        <div className="bg-surface-50/60 dark:bg-surface-900/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/40 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Extent</div>
          <div className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
            {extentM2 != null ? `${Number(extentM2).toLocaleString()} m²` : '—'}
          </div>
        </div>
        <div className="bg-surface-50/60 dark:bg-surface-900/60 p-2.5 rounded-lg border border-surface-200/60 dark:border-surface-700/40 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Market Value</div>
          <div className="tabular-nums font-mono text-sm font-bold text-surface-900 dark:text-surface-100">
            {marketValuation != null ? `R ${Number(marketValuation).toLocaleString()}` : '—'}
          </div>
        </div>
      </div>

      {/* ── Primary permitted uses ── */}
      {permittedUses.length > 0 && (
        <div className="space-y-1.5">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">Primary Permitted Uses</div>
          <ul className="flex flex-col gap-1">
            {permittedUses.map((u: string) => (
              <li key={u} className="text-xs text-surface-800 dark:text-surface-200 bg-surface-100/60 dark:bg-surface-800/40 px-2.5 py-1.5 rounded-md border border-surface-200/40 dark:border-surface-700/40">
                {u}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Source provenance strip ── */}
      <div className="space-y-1 border-t border-surface-200/60 dark:border-surface-800/60 pt-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0 text-xs text-surface-600 dark:text-surface-400">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider shrink-0">Source:</span>
          <span className="font-medium text-surface-800 dark:text-surface-200 break-words min-w-0">
            City of Cape Town Open Data (CoCT ODP)
          </span>
          {zoningFeaturePresent && (
            <ConfidenceBadge
              tier={DataConfidenceTier.VERIFIED}
              source="Live CoCT zoning polygon matched at parcel coordinates"
            />
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0 text-xs text-surface-600 dark:text-surface-400">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider shrink-0">Retrieved:</span>
          <span className="font-mono text-surface-700 dark:text-surface-300">
            {feature.provenance?.fetchedAt
              ? new Date(feature.provenance.fetchedAt).toLocaleDateString('en-ZA')
              : new Date().toLocaleDateString('en-ZA')}
          </span>
        </div>
        <p className="text-[11px] text-surface-500 dark:text-surface-400 leading-relaxed pt-1 flex items-start gap-1.5">
          <Info className="h-3 w-3 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          Indicative only. This is NOT a municipal zoning certificate. Bulk parameters are
          derived from the DMS 2015 rule table — verify rights, consent uses, and any
          scheme amendments with CoCT Planning & Building Directorate before relying on them.
        </p>
      </div>
    </div>
  );
};