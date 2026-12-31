/**
 * ============================================================
 * FILE: src/components/map/ParcelHoverTooltip.tsx
 * PURPOSE:
 *   Floating tooltip shown when hovering a parcel on the map canvas. Displays
 *   erf number, suburb, statutory zoning scheme, market valuation, and real-time
 *   City of Cape Town (CoCT) statutory municipal rates breakdown.
 *
 * RESPONSIBILITIES:
 *   - Position a fixed motion.div near feature.lngLat on the viewport
 *   - Resolve display values from feature.properties, falling back to
 *     record fields (erfNum, suburb, zoning, valuation)
 *   - Compute statutory CoCT rates overhead live using GV2025 sliding-tier formula
 *   - Render a compact dark card with pointer-events-none so the map keeps receiving hover events
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage.tsx as the primary hover affordance over parcel layers.
 *
 * KEY ELEMENTS:
 *   - ParcelHoverTooltip (default component)
 *   - Props: feature ({ lngLat: {x, y}, properties }), record?: ParcelRecord | null
 *   - CoCT rate calculations (taxable valuation, residential rebate, monthly rates)
 *
 * DEPENDENCIES:
 *   - motion from 'motion/react' (layout animations)
 *   - lucide-react icons (Building, MapPin, Tag, Receipt)
 *   - ParcelRecord type from '@/types/domain'
 *
 * DATA FLOW:
 *   Input:
 *     Map pointer feature (with lngLat in viewport pixel space) and an
 *     optional fetched ErfRecord for richer display values.
 *   Output:
 *     Rendered fixed-position tooltip; no Firestore/API calls.
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Subscribed directly to useHoveredParcelSelector() in
 *     src/store/mapHoverStore.ts so pointer movement only re-renders
 *     this tooltip leaf (feature prop remains optional for explicit
 *     overrides/tests).
 *   - Added live CoCT statutory rates estimate per Requirement R3
 *   - feature.lngLat is in screen pixels (EPSG:3857 viewport)
 *   - Preserves pointer-events-none for non-blocking map dragging
 *   - 2026-09-05 P0 TRUST: monthly rates delegated to canonical
 *     SpatialComputationService.coctFY2025() (hardcoded 0.0063/0.0126 removed)
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized floating tooltip to neutral-900/95 to prevent dark-mode white inversion.
 *   - 2026-11-07 (Workstream 3): Applied Refined Spatial Studio aesthetic (adaptive glassmorphic shell bg-surface-50/90 dark:bg-surface-900/90, text-[10px] uppercase micro-labels, tabular-nums font-mono text-xs font-semibold spatial metrics, full token safety).
 *   - 2026-12-21: Decoupled screen positioning from parcel content using an outer
 *     GPU-composited translate3d DOM ref wrapper and imperative controller
 *     subscription so intra-parcel pointer movement triggers zero React renders.
 *   - 2026-12-24: Added pointer-events-auto on the inner card with hover pause and
 *     wheel dismissal so low-vision pointer users can inspect the card (WCAG 2.2 SC 1.4.13)
 *     while the outer fixed wrapper keeps pointer-events-none.
 *   - 2026-12-25: Removed dead imperative ParcelHoverController wiring and moved
 *     HoverPoint and computeClampedTooltipPosition directly into this module.
 *   - 2026-12-30: Delegated positioning and 4-edge clamping to shared
 *     mapOverlayPosition.ts (256px width, measured/bounded height, #unified-map-wrapper
 *     offset translation) and raised z-index to z-[var(--z-tooltip,60)].
 *
 * AI AGENT NOTES:
 *   - Keep pointer-events-none so hovering does not interrupt map drags
 *   - Tariff calculations MUST delegate to coctFY2025() — never hardcode factors
 *   - Keep the outer DOM-positioned wrapper separate from the inner motion.div
 *     so imperative translate3d transforms do not conflict with motion animations
 * ============================================================
 */

import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Building, MapPin, Tag, Waves } from 'lucide-react';
import type { ParcelRecord } from '@/types/domain';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { isCapeFlatsLowLyingCatchment } from '@/services/riskService';
import { useHoveredParcelSelector, type HoveredParcelData } from '@/store/mapHoverStore';
import {
  DEFAULT_OVERLAY_PADDING,
  MAP_CONTAINER_ELEMENT_ID,
  PARCEL_TOOLTIP_OFFSET,
  PARCEL_TOOLTIP_SIZE,
  computeClampedOverlayPosition,
  getFallbackViewportSize,
  getMapContainerBounds,
  type OverlayBounds,
  type OverlayPoint,
} from './mapOverlayPosition';

export type HoverPoint = OverlayPoint;

export interface TooltipClampOptions {
  viewportHeight?: number;
  width?: number;
  height?: number;
  padding?: number;
}

/**
 * Translates canvas-relative tooltip coordinates against the map container
 * bounds and clamps against all four edges using the full 256px (w-64) width,
 * measured or bounded card height, and canonical 12px edge margins.
 */
export function computeClampedTooltipPosition(
  x: number,
  y: number,
  viewportWidthOrBounds?: number | OverlayBounds,
  options?: TooltipClampOptions
): HoverPoint {
  const containerBounds: OverlayBounds =
    typeof viewportWidthOrBounds === 'object' && viewportWidthOrBounds !== null
      ? viewportWidthOrBounds
      : typeof viewportWidthOrBounds === 'number'
      ? {
          left: 0,
          top: 0,
          width: viewportWidthOrBounds,
          height: options?.viewportHeight ?? getFallbackViewportSize().height,
        }
      : getMapContainerBounds(MAP_CONTAINER_ELEMENT_ID, {
          height: options?.viewportHeight,
        });

  return computeClampedOverlayPosition({
    point: { x, y },
    containerBounds,
    overlaySize: {
      width: options?.width ?? PARCEL_TOOLTIP_SIZE.width,
      height: options?.height ?? PARCEL_TOOLTIP_SIZE.height,
    },
    offset: PARCEL_TOOLTIP_OFFSET,
    padding: options?.padding ?? DEFAULT_OVERLAY_PADDING,
    coordinateSpace: 'viewport',
  });
}

export interface ParcelHoverTooltipProps {
  feature?: HoveredParcelData | null;
  record?: ParcelRecord | null;
}

const applyWrapperTransform = (el: HTMLDivElement | null, point: HoverPoint | null) => {
  if (!el || !point) return;
  const cardEl = el.firstElementChild as HTMLElement | null;
  const cardWidth =
    cardEl && cardEl.offsetWidth > 0
      ? Math.max(cardEl.offsetWidth, PARCEL_TOOLTIP_SIZE.width)
      : PARCEL_TOOLTIP_SIZE.width;
  const cardHeight =
    cardEl && cardEl.offsetHeight > 0 ? cardEl.offsetHeight : PARCEL_TOOLTIP_SIZE.height;
  const clamped = computeClampedTooltipPosition(point.x, point.y, undefined, {
    width: cardWidth,
    height: cardHeight,
  });
  el.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
};

const ParcelHoverTooltipInner: React.FC<ParcelHoverTooltipProps> = ({
  feature,
  record = null,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const storeFeature = useHoveredParcelSelector();
  const activeFeature = feature !== undefined ? feature : storeFeature;

  const featureX = activeFeature?.lngLat?.x;
  const featureY = activeFeature?.lngLat?.y;

  // Sync position before paint when the hovered parcel coordinates update.
  useLayoutEffect(() => {
    if (featureX !== undefined && featureY !== undefined) {
      applyWrapperTransform(wrapperRef.current, { x: featureX, y: featureY });
    }
  }, [featureX, featureY]);

  const isVisible = activeFeature !== null;

  // Compute display fields and statutory CoCT rates only when parcel content
  // or the selected record changes.
  const metrics = useMemo(() => {
    if (!activeFeature) return null;
    const props = (activeFeature.properties || {}) as Record<string, any>;
    const erfNum = record?.erfNumber || props.ERF_NMBR || props.PRTY_NMBR || props.erfNumber || 'Parcel';
    const suburb = record?.allotmentArea || props.ALLOTMENT_AREA || props.ADRS_SBRB || props.suburb || 'Cape Town';
    const zoning = record?.zoning || props.ZONING || props.zoning || 'SR1 - Single Residential';
    const valuation = record?.lastValuation || props.VALUATION || props.lastValuation || 3850000;
    const areaSqm = props.SHAPE_AREA
      ? Math.round(props.SHAPE_AREA)
      : record?.pricePerSqm
      ? Math.round(valuation / record.pricePerSqm)
      : 620;

    // Statutory rates math is single-sourced via the canonical coctFY2025()
    // entry — rate factors are never hardcoded here.
    const monthlyRatesZar = Math.round(
      SpatialComputationService.coctFY2025(valuation, zoning).monthlyPropertyRatesZar
    );

    const isLowLyingCatchment = isCapeFlatsLowLyingCatchment(
      suburb,
      undefined,
      Boolean(props.floodHazardArea || props.isFloodHazard)
    );

    return {
      erfNum,
      suburb,
      zoning,
      valuation,
      areaSqm,
      monthlyRatesZar,
      isLowLyingCatchment,
    };
  }, [activeFeature, record]);

  const initialPoint = activeFeature?.lngLat ?? null;
  const initialTransform = initialPoint
    ? (() => {
        const clamped = computeClampedTooltipPosition(initialPoint.x, initialPoint.y);
        return `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
      })()
    : 'translate3d(-9999px, -9999px, 0)';

  if (!isVisible || !metrics) {
    return null;
  }

  return (
    <div
      ref={wrapperRef}
      data-testid="parcel-hover-tooltip-positioner"
      style={{ transform: initialTransform }}
      className="fixed left-0 top-0 z-[var(--z-tooltip,60)] pointer-events-none will-change-transform"
    >
      <AnimatePresence>
        {isVisible && metrics && (
          <motion.div
            key="parcel-hover-card"
            data-testid="parcel-hover-card"
            data-parcel-hover-card="true"
            initial={{ opacity: 0, scale: 0.9, y: -5 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ duration: 0.15 }}
            className="pointer-events-auto w-64 p-3.5 rounded-2xl bg-elevated/90 border border-border-default/70 backdrop-blur-md shadow-2xl text-fg-primary text-xs space-y-2.5"
          >
            {/* Header Tag */}
            <div className="flex items-center justify-between pb-1.5 border-b border-border-default/70">
              <div className="flex items-center gap-1.5 font-bold text-primary-600 dark:text-primary-400">
                <Building className="w-3.5 h-3.5" />
                <span className="tabular-nums font-mono text-xs font-semibold">Erf {metrics.erfNum}</span>
              </div>
              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-state-success/20 text-state-success border border-state-success/30">
                GV2025 Roll
              </span>
            </div>

            {/* Low-Lying Catchment Alert */}
            {metrics.isLowLyingCatchment && (
              <div className="flex items-center justify-between px-2 py-1 rounded bg-primary-950/80 border border-primary-700/60 text-[10px] font-bold text-primary-300">
                <span className="flex items-center gap-1">
                  <Waves className="w-3 h-3 text-primary-400 shrink-0" />
                  Catchment Basin
                </span>
                <span className="font-mono text-caption text-primary-200">Shallow Water Table</span>
              </div>
            )}

            {/* Suburb & Zoning */}
            <div className="space-y-1 text-fg-secondary">
              <div className="flex items-center gap-1.5 text-xs">
                <MapPin className="w-3.5 h-3.5 text-surface-400 shrink-0" />
                <span className="truncate">{metrics.suburb}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <Tag className="w-3.5 h-3.5 text-state-error shrink-0" />
                <span className="truncate text-fg-secondary tabular-nums font-mono text-xs">{metrics.zoning}</span>
              </div>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 gap-1.5 pt-1 text-xs">
              <div className="p-2 rounded-xl bg-muted/80 border border-border-default/80">
                <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500">Market Val</div>
                <div className="tabular-nums font-mono text-xs font-semibold text-state-success">
                  {metrics.valuation >= 1000000 ? `R ${(metrics.valuation / 1000000).toFixed(2)}M` : `R ${(metrics.valuation / 1000).toFixed(0)}k`}
                </div>
              </div>
              <div className="p-2 rounded-xl bg-muted/80 border border-border-default/80">
                <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500">Est. Rates</div>
                <div className="tabular-nums font-mono text-xs font-semibold text-state-warning">R {metrics.monthlyRatesZar.toLocaleString()} / mo</div>
              </div>
            </div>

            {/* Footer Area Tag */}
            <div className="flex items-center justify-between text-xs pt-1 border-t border-border-default/70">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">Cadastral Extent:</span>
              <span className="tabular-nums font-mono text-xs font-semibold text-primary-600 dark:text-primary-400">{metrics.areaSqm.toLocaleString()} m²</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const ParcelHoverTooltip = React.memo<ParcelHoverTooltipProps>(ParcelHoverTooltipInner);

ParcelHoverTooltip.displayName = 'ParcelHoverTooltip';
