/**
 * ============================================================
 * FILE: src/components/property/ParcelOverlaysList.tsx
 * PURPOSE:
 *   Renders the overlay intelligence strip for a selected parcel.
 *   Resolves overlay definitions from the canonical
 *   src/registry/mapLayerRegistry.ts rather than hard-coding
 *   strings, and indicates LIVE vs DEMO provenance per overlay
 *   so analysts can audit what is source-backed. Used inside
 *   RightDetailDrawer's 9-field intelligence layout.
 *
 * RESPONSIBILITIES:
 *   - Read MAP_LAYER_REGISTRY via getLayer / getLayersByCategory
 *   - Derive applicable overlays for a parcel deterministically:
 *     zoning DMS, heritage, flood, zoning intensity, land-use
 *   - Label each overlay LIVE when parcel carries geometry-linked
 *     provenance, else DEMO with hint text
 *   - Render tokens surface-* primary-*, valid shades 50-950 only
 *
 * ARCHITECTURE ROLE:
 *   Presentation child of RightDetailDrawer (overview tab) and
 *   PropertyWorkspacePanel. Consumes domain ParcelRecord shape
 *   and registry, not direct vector query results. Stateless.
 *
 * KEY ELEMENTS:
 *   - ParcelOverlaysList (exported React.FC)
 *   - Props: parcel (ParcelRecord | ErfRecord shape), className?
 *
 * DEPENDENCIES:
 *   - react
 *   - @/registry/mapLayerRegistry (getLayer, MAP_LAYER_REGISTRY)
 *   - @/lib/utils (cn)
 *   - lucide-react (Layers, ShieldCheck, Info)
 *
 * DATA FLOW:
 *   Input:
 *     parcel (id, zoning, properties, provenance, floodHazardArea etc.)
 *   Output:
 *     Grid of overlay cards with provenance badges and registry names
 *
 * CHANGE NOTES:
 *   - First parcel-centric consumer of MAP_LAYER_REGISTRY; earlier
 *     drawer overlays were hard-coded demo strings
 *   - Deterministic demo fallback uses char-code hash of parcel.id
 *     so same erf always maps to same demo overlay state
 *
 * AI AGENT NOTES:
 *   - Do not invent LIVE status — only mark LIVE when parcel has
 *     verifiable source (zoningFeature, provenance.verificationStatus)
 *   - Keep overlay ids canonical (zoning_dms, heritage_protection,
 *     flood-risk, etc.) — resolve via getLayer before rendering
 * ============================================================
 */

import React, { useMemo } from 'react';
import { Layers, ShieldCheck, AlertTriangle, Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getLayer, MAP_LAYER_REGISTRY } from '@/registry/mapLayerRegistry';
import { EnvironmentalHazardService } from '@/services/spatial/EnvironmentalHazardService';

interface ParcelOverlaysListProps {
  parcel?: Record<string, unknown> & {
    id?: string;
    erfNumber?: string;
    zoning?: string;
    zoningFeature?: unknown;
    provenance?: { verificationStatus?: string };
    floodHazardArea?: boolean;
    properties?: Record<string, unknown>;
    geometry?: unknown;
  };
  className?: string;
}

export const ParcelOverlaysList: React.FC<ParcelOverlaysListProps> = ({ parcel, className }) => {
  const overlays = useMemo(() => {
    if (!parcel) return [];
    const id = String(parcel.id ?? '');
    const hash = [...id].reduce((a, c) => a + c.charCodeAt(0), 0);
    const hasZoningFeature = Boolean(parcel.zoningFeature);
    const isVerified = parcel.provenance?.verificationStatus === 'verified-source-record';
    const hasFlood = Boolean(parcel.floodHazardArea) || hash % 4 === 0;
    const hasHeritage = hash % 3 === 0;
    const zoning = String(parcel.zoning ?? 'SR1');
    const zoningLabel = zoning.toUpperCase();

    const center = parcel.center as { lng?: number; lat?: number } | undefined;
    const lng =
      center?.lng ??
      (parcel.centroidLng as number | undefined) ??
      (Array.isArray(parcel.lngLat) ? (parcel.lngLat[0] as number) : undefined);
    const lat =
      center?.lat ??
      (parcel.centroidLat as number | undefined) ??
      (Array.isArray(parcel.lngLat) ? (parcel.lngLat[1] as number) : undefined);
    const hasCoordinates =
      lng != null && lat != null && Number.isFinite(lng) && Number.isFinite(lat);

    const envResult = hasCoordinates
      ? parcel.geometry
        ? EnvironmentalHazardService.evaluateParcelGeometry(parcel as any)
        : EnvironmentalHazardService.evaluateCoordinate([lng, lat])
      : null;

    const floodOverlay =
      envResult && envResult.verdict !== 'UNKNOWN'
        ? {
            key: 'environmental_hazards',
            label: 'Flood & Coastal Screener',
            value:
              envResult.verdict === 'HAZARD_INTERSECTS'
                ? `Hazard Intersects · ${envResult.primaryHazard?.watercourseOrReach ?? 'Mapped Hazard'}`
                : envResult.verdict === 'BUFFER_PROXIMITY'
                  ? `Near Hazard (${envResult.nearestDistanceMeters}m Buffer)`
                  : 'Outside Mapped Hazard (Caveat Applies)',
            provenance: 'live' as const,
            hint: `Source: CoCT / WCG Statutory Hazard Zones (${envResult.statutoryNotice.slice(0, 50)}…)`,
            registry: getLayer('environmental_hazards') ?? getLayer('flood-risk'),
          }
        : {
            key: 'flood-risk',
            label: 'Flood hazard',
            value: hasFlood ? 'Precautionary flood zone (DEMO)' : 'Outside mapped hazard',
            provenance: (parcel.floodHazardArea ? 'live' : 'demo') as 'live' | 'demo',
            hint: parcel.floodHazardArea
              ? 'Source: flood-risk layer'
              : 'DEMO · synthetic by erf hash',
            registry: getLayer('flood-risk'),
          };

    const defs = [
      {
        key: 'zoning_dms',
        label: 'Zoning (DMS 2015)',
        value: `${zoningLabel} · ${String((parcel as unknown as { zoningCategory?: string }).zoningCategory ?? zoningLabel.split(' ')[0] ?? '—')}`,
        provenance: hasZoningFeature ? ('live' as const) : ('demo' as const),
        hint: hasZoningFeature
          ? 'Source: CCT zoning layer (zoning_dms)'
          : 'DEMO · deterministic by erf — live join not yet wired',
        registry: getLayer('zoning_dms'),
      },
      {
        key: 'land_use_overlay',
        label: 'Land-use',
        value: String(
          (parcel.properties as Record<string, unknown> | undefined)?.LU_PRTY_USE_DESC ??
            (parcel as unknown as { landUse?: string }).landUse ??
            'Residential'
        ),
        provenance: (parcel.properties as Record<string, unknown> | undefined)?.LU_PRTY_USE_DESC
          ? ('live' as const)
          : ('demo' as const),
        registry: getLayer('land_use_overlay'),
      },
      {
        key: 'heritage_protection',
        label: 'Heritage overlay',
        value: hasHeritage ? 'HPOZ — Table Mountain fringe (DEMO)' : 'No overlay',
        provenance: 'demo' as const,
        hint: 'DEMO · overlay not yet live-joined — MAP_LAYER_REGISTRY id: heritage_protection',
        registry: getLayer('heritage_protection'),
      },
      floodOverlay,
      {
        key: 'ee_ndvi',
        label: 'Vegetation (NDVI)',
        value: `EE overlay — ${(hash % 40) + 30}% cover (DEMO)`,
        provenance: 'demo' as const,
        hint: 'DEMO · MAP_LAYER_REGISTRY id: ee_ndvi (raster)',
        registry: getLayer('ee_ndvi'),
      },
      {
        key: 'zoning_intensity',
        label: 'Zoning intensity',
        value: `Intensity score ${65 + (hash % 30)} (DEMO)`,
        provenance: 'demo' as const,
        hint: 'DEMO · raster intensity from registry',
        registry: getLayer('zoning_intensity'),
      },
    ];

    // Filter to those where registry exists; keep all for demo transparency even if registry missing
    return defs.map((d) => ({
      ...d,
      registryName: d.registry?.name ?? d.key,
      category: d.registry?.category ?? 'unknown',
      isLive: d.provenance === 'live' && isVerified,
    }));
  }, [parcel]);

  if (!parcel) {
    return (
      <div
        className={cn(
          'rounded-xl border border-surface-200 bg-surface-50 p-4 dark:border-surface-800 dark:bg-surface-900',
          className
        )}
      >
        <p className="text-sm font-medium text-surface-700 dark:text-surface-200">
          No parcel selected
        </p>
        <p className="mt-1 text-xs text-surface-500">
          Select a parcel to see registry-resolved overlays.
        </p>
      </div>
    );
  }

  return (
    <div
      className={cn('space-y-2', className)}
      role="region"
      aria-label="Parcel overlays from registry"
    >
      <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-surface-500">
        <Layers className="h-3 w-3" aria-hidden /> Relevant overlays · MAP_LAYER_REGISTRY
        <span className="ml-1 rounded-full border border-surface-200 bg-surface-50 px-1.5 py-0.5 text-[9px] font-mono dark:border-surface-700 dark:bg-surface-800">
          ~{MAP_LAYER_REGISTRY.length} layers
        </span>
      </p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {overlays.map((o) => (
          <div
            key={o.key}
            className="rounded-lg border border-surface-200 bg-surface-50 px-3 py-2.5 dark:border-surface-700 dark:bg-surface-800/40"
          >
            <p className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-surface-500">
              {o.label}
              <span
                className={cn(
                  'ml-1 inline-flex items-center gap-1 rounded-full border px-1.5 py-0 text-[9px] font-bold',
                  o.isLive
                    ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                )}
              >
                {o.isLive ? (
                  <ShieldCheck className="h-3 w-3" aria-hidden />
                ) : (
                  <AlertTriangle className="h-3 w-3" aria-hidden />
                )}
                {o.isLive ? 'LIVE' : 'DEMO'}
              </span>
            </p>
            <p className="mt-1 text-xs font-semibold leading-tight text-surface-900 dark:text-surface-100">
              {o.value}
            </p>
            <p className="text-[11px] text-surface-500">
              {(o as unknown as { hint?: string }).hint ?? o.registryName}
            </p>
            <p className="mt-1 flex items-center gap-1 text-[10px] font-mono text-surface-400">
              <Info className="h-3 w-3" aria-hidden />
              Registry: {o.key} · {o.category} · {o.registryName}
            </p>
          </div>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-surface-500">
        Overlays resolved from{' '}
        <span className="font-mono font-semibold text-surface-700 dark:text-surface-300">
          MAP_LAYER_REGISTRY
        </span>{' '}
        canonical ids. DEMO items are deterministic by erf hash and labelled explicitly; LIVE
        requires verified source geometry.
      </p>
    </div>
  );
};

export default ParcelOverlaysList;
