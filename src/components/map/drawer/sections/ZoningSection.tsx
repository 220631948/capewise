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
 * DESIGN TOKENS: surface-*, primary-*, zoning-* only — never raw accent colors.
 * The zoning-* ramp is the categorical land-use axis; state-* is the health
 * axis and must never be re-keyed onto land use.
 *
 * CHANGE NOTES:
 *   - 2026-11-29 (unslop pass 8): L7 — the development-parameters grid leads with a
 *     full-width Floor Factor tile above five compact tiles, and the extent /
 *     market-value strip is now 3/5 + 2/5 instead of two equal halves.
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
 * Determine the CATEGORICAL zoning token for a zoning code's DMS base zone.
 *
 * Land use is a categorical axis (residential / commercial / industrial /
 * mixed-use / open-space), NOT a semantic one. The previous implementation
 * keyed these categories onto `state-*` health tokens — contract-legal (only
 * sanctioned tokens) but semantically wrong-axis: it implied that industrial
 * zoning was a "warning" and commercial zoning a "success". The `zoning-*`
 * ramp in src/index.css exists for exactly this axis.
 *
 * Used only for the code chip. The card also renders the full human-readable
 * zoning string (`zoningRaw`), so the category is never conveyed by hue alone.
 */
function zoningCategoryToken(zoningCode: string | undefined): string {
  const neutral = 'bg-muted text-fg-secondary border-border-default';
  if (!zoningCode) return neutral;
  const code = zoningCode.toUpperCase().replace(/[^A-Z0-9]/g, '');
  // Residential and general residential.
  if (code.startsWith('SR') || code.startsWith('GR')) return 'bg-zoning-residential/10 text-zoning-residential border-zoning-residential/20';
  // General business, mixed use, local business.
  if (code.startsWith('GB') || code.startsWith('MU') || code.startsWith('LB')) return 'bg-zoning-mixed-use/10 text-zoning-mixed-use border-zoning-mixed-use/20';
  // Community / commercial.
  if (code.startsWith('CO')) return 'bg-zoning-commercial/10 text-zoning-commercial border-zoning-commercial/20';
  // Open space, conservation — a distinct land use from commercial, which the
  // former shared state-success fallback had collapsed together.
  if (code.startsWith('OS')) return 'bg-zoning-open-space/10 text-zoning-open-space border-zoning-open-space/20';
  // General industry, mining, industrial.
  if (code.startsWith('GI') || code.startsWith('ME') || code.startsWith('MI')) return 'bg-zoning-industrial/10 text-zoning-industrial border-zoning-industrial/20';
  return neutral;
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
        <div className="h-12 w-12 rounded-full bg-muted border border-border-default flex items-center justify-center text-surface-400 mb-3">
          <Scale className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="text-sm font-semibold text-fg-primary mb-1">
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
  const baseCode = extractBaseCode(zoningRaw, zoningCategory) ?? zoningEnvelope?.zoningCode;
  const envelopeCode = zoningEnvelope?.zoningCode || baseCode;

  const marketValuation = feature.lastValuation ?? feature.marketValuation ?? feature.valuationZar ?? null;
  const extentM2 = feature.areaSqm ?? feature.extentSqm ?? feature.extentM2 ?? null;
  const usesRaw = zoningEnvelope?.primaryUses ?? '';
  const permittedUses = usesRaw.split(',').map((u: string) => u.trim()).filter(Boolean);

  const zoningFeaturePresent = feature.zoningFeature != null;

  if (!zoningEnvelope) {
    return (
      <div className={cn('flex flex-col gap-4 py-4', className)} role="status">
        <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-state-warning-border space-y-3 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Scale className="h-4 w-4 text-state-warning shrink-0" aria-hidden="true" />
              <h4 className="text-xs font-bold text-fg-primary uppercase tracking-wider truncate">
                Zoning Parameters Unavailable
              </h4>
            </div>
            <span className={cn(
              'text-xs font-mono font-bold px-2.5 py-0.5 rounded-full border shrink-0',
              zoningCategoryToken(baseCode)
            )}>
              {baseCode ?? zoningRaw ?? 'UNMAPPED'}
            </span>
          </div>
          <p className="text-xs text-fg-secondary leading-relaxed">
            {zoningRaw
              ? `Zoning designation "${zoningRaw}" is not codified in the City of Cape Town DMS 2015 base-zone schedule.`
              : 'No City of Cape Town DMS 2015 zoning designation was returned for this parcel.'}{' '}
            Indicative floor factor, height, coverage, and setback limits are withheld rather than substituting Single Residential (SR1) rules.
          </p>
          <p className="text-[11px] text-fg-secondary leading-relaxed border-t border-border-default/60 pt-2 flex items-start gap-1.5">
            <Info className="h-3 w-3 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            Obtain a formal Section 13 Zoning Certificate from the City of Cape Town Land Use Management office to confirm statutory development rights.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col gap-4 py-4', className)}>
      {/* ── Zoning classification header ── */}
      <div className="bg-elevated/80 backdrop-blur-xs p-4 rounded-xl border border-border-default/80 space-y-3 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Scale className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            <h4 className="text-xs font-bold text-fg-primary uppercase tracking-wider truncate">
              Zoning Classification
            </h4>
          </div>
          <span className={cn(
            'text-xs font-mono font-bold px-2.5 py-0.5 rounded-full border shrink-0',
            zoningCategoryToken(baseCode)
          )}>
            {baseCode ?? envelopeCode ?? '—'}
          </span>
        </div>

        {/* Zoning description */}
        {zoningRaw && (
          <p className="text-sm font-medium text-fg-primary leading-relaxed break-words min-w-0">
            {zoningRaw}
          </p>
        )}

        {/* Scheme + indicative badge row */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider">
            Scheme: {zoningScheme}
          </span>
          <span className="text-[10px] text-fg-secondary">•</span>
          <ConfidenceBadge
            tier={DataConfidenceTier.COMPUTED}
            source="DMS 2015 rule table — indicative bulk parameters, not a municipal zoning certificate"
          />
        </div>

        {/* Statutory disclaimer */}
        {zoningEnvelope.disclaimer && (
          <p className="text-[11px] text-fg-secondary leading-relaxed border-t border-border-default/60 pt-2">
            {zoningEnvelope.disclaimer}
          </p>
        )}
      </div>

      {/* ── Development parameters grid ── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
        <div className="col-span-2 sm:col-span-3 bg-muted/70 p-3 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Floor Factor</div>
          <div className="tabular-nums font-mono text-sm font-bold text-fg-primary">
            {zoningEnvelope.floorFactor.toFixed(1)}
          </div>
          <div className="tabular-nums font-mono text-[10px] text-surface-500 truncate">
            {zoningEnvelope.maxPermissibleBulkM2} m² bulk
          </div>
        </div>

        <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Max Height</div>
          <div className="tabular-nums font-mono text-sm font-bold text-fg-primary">
            {zoningEnvelope.maxHeightM.toFixed(1)}m
          </div>
          <div className="text-[10px] text-surface-500">wall plate</div>
        </div>

        <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Coverage</div>
          <div className="tabular-nums font-mono text-sm font-bold text-fg-primary">
            {zoningEnvelope.coveragePct}%
          </div>
          <div className="tabular-nums font-mono text-[10px] text-surface-500 truncate">
            {zoningEnvelope.maxFootprintM2} m² base
          </div>
        </div>

        <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">2nd Dwelling</div>
          <div className={cn('text-xs font-bold pt-0.5', zoningEnvelope.secondDwellingAllowed ? 'text-state-success' : 'text-state-warning')}>
            {zoningEnvelope.secondDwellingAllowed ? 'Permitted' : 'Consent'}
          </div>
          <div className="text-[10px] text-surface-500">As of right</div>
        </div>

        <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Street Setback</div>
          <div className="tabular-nums font-mono text-sm font-bold text-fg-primary">
            {zoningEnvelope.streetSetbackM.toFixed(1)}m
          </div>
          <div className="text-[10px] text-surface-500">boundary</div>
        </div>

        <div className="bg-muted/70 p-3 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Common Setback</div>
          <div className="tabular-nums font-mono text-sm font-bold text-fg-primary">
            {zoningEnvelope.boundarySetbackM.toFixed(1)}m
          </div>
          <div className="text-[10px] text-surface-500">boundary</div>
        </div>
      </div>

      {/* ── Extent & valuation strip ── */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
        <div className="sm:col-span-3 bg-elevated/60 p-2.5 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Extent</div>
          <div className="tabular-nums font-mono text-sm font-bold text-fg-primary">
            {extentM2 != null ? `${Number(extentM2).toLocaleString()} m²` : '—'}
          </div>
        </div>
        <div className="sm:col-span-2 bg-elevated/60 p-2.5 rounded-lg border border-border-default/60 text-center">
          <div className="text-[10px] uppercase font-bold text-surface-500 tracking-wider mb-0.5">Market Value</div>
          <div className="tabular-nums font-mono text-sm font-bold text-fg-primary">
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
              <li key={u} className="text-xs text-fg-primary bg-muted/60 px-2.5 py-1.5 rounded-md border border-border-default/40">
                {u}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* ── Source provenance strip ── */}
      <div className="space-y-1 border-t border-border-default/60 pt-3">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0 text-xs text-fg-secondary">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider shrink-0">Source:</span>
          <span className="font-medium text-fg-primary break-words min-w-0">
            City of Cape Town Open Data (CoCT ODP)
          </span>
          {zoningFeaturePresent && (
            <ConfidenceBadge
              tier={DataConfidenceTier.VERIFIED}
              source="Live CoCT zoning polygon matched at parcel coordinates"
            />
          )}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0 text-xs text-fg-secondary">
          <span className="text-[10px] uppercase font-bold text-surface-500 tracking-wider shrink-0">Retrieved:</span>
          <span className="font-mono text-fg-secondary">
            {feature.provenance?.fetchedAt
              ? new Date(feature.provenance.fetchedAt).toLocaleDateString('en-ZA')
              : new Date().toLocaleDateString('en-ZA')}
          </span>
        </div>
        <p className="text-[11px] text-fg-secondary leading-relaxed pt-1 flex items-start gap-1.5">
          <Info className="h-3 w-3 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
          Indicative only. This is NOT a municipal zoning certificate. Bulk parameters are
          derived from the DMS 2015 rule table — verify rights, consent uses, and any
          scheme amendments with CoCT Planning & Building Directorate before relying on them.
        </p>
      </div>
    </div>
  );
};