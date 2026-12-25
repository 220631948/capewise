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
 *
 * AI AGENT NOTES:
 *   - Keep pointer-events-none so hovering does not interrupt map drags
 *   - Tariff calculations MUST delegate to coctFY2025() — never hardcode factors
 *   - Keep the outer DOM-positioned wrapper separate from the inner motion.div
 *     so imperative translate3d transforms do not conflict with motion animations
 * ============================================================
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Building, MapPin, Tag, Waves } from 'lucide-react';
import type { ParcelRecord } from '@/types/domain';
import { SpatialComputationService } from '@/services/SpatialComputationService';
import { isCapeFlatsLowLyingCatchment } from '@/services/riskService';
import { useHoveredParcelSelector, type HoveredParcelData } from '@/store/mapHoverStore';
import {
  computeClampedTooltipPosition,
  type HoverPoint,
  type ParcelHoverController,
} from './parcelHoverController';

export interface ParcelHoverTooltipProps {
  feature?: HoveredParcelData | null;
  controller?: ParcelHoverController | null;
  record?: ParcelRecord | null;
}

const NOOP_SUBSCRIBE = () => () => {};
const NULL_SNAPSHOT = () => null;

const applyWrapperTransform = (el: HTMLDivElement | null, point: HoverPoint | null) => {
  if (!el || !point) return;
  const clamped = computeClampedTooltipPosition(point.x, point.y);
  el.style.transform = `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
};

const ParcelHoverTooltipInner: React.FC<ParcelHoverTooltipProps> = ({
  feature,
  controller = null,
  record = null,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const storeFeature = useHoveredParcelSelector();
  const activeFeature = feature !== undefined ? feature : storeFeature;

  // Scoped subscription: only triggers a re-render when the hovered parcel ID
  // changes or clears, never on intra-parcel pointer movement.
  const subscribedParcel = useSyncExternalStore(
    controller ? controller.subscribeContent : NOOP_SUBSCRIBE,
    controller ? controller.getContentSnapshot : NULL_SNAPSHOT,
    NULL_SNAPSHOT
  );

  // Imperatively position the outer DOM wrapper on every pointer move without
  // scheduling React state updates or conflicting with inner motion transforms.
  useEffect(() => {
    if (!controller) return;
    const latest = controller.getPositionSnapshot();
    if (latest) {
      applyWrapperTransform(wrapperRef.current, latest);
    }
    return controller.subscribePosition((point) => {
      applyWrapperTransform(wrapperRef.current, point);
    });
  }, [controller]);

  const featureX = activeFeature?.lngLat?.x;
  const featureY = activeFeature?.lngLat?.y;

  // Sync position before paint when using the feature prop/store or when a
  // parcel first appears from the controller.
  useLayoutEffect(() => {
    const point = controller
      ? controller.getPositionSnapshot()
      : featureX !== undefined && featureY !== undefined
        ? { x: featureX, y: featureY }
        : null;
    if (point) {
      applyWrapperTransform(wrapperRef.current, point);
    }
  }, [controller, subscribedParcel, featureX, featureY]);

  const isVisible = controller ? subscribedParcel !== null : activeFeature !== null;

  // Compute display fields and statutory CoCT rates only when parcel content
  // or the selected record changes.
  const metrics = useMemo(() => {
    const activeProperties = controller
      ? (subscribedParcel?.properties ?? null)
      : activeFeature
        ? activeFeature.properties || {}
        : null;
    if (!activeProperties) return null;
    const props = activeProperties as Record<string, any>;
    const erfNum =
      record?.erfNumber || props.ERF_NMBR || props.PRTY_NMBR || props.erfNumber || 'Parcel';
    const suburb =
      record?.allotmentArea ||
      props.ALLOTMENT_AREA ||
      props.ADRS_SBRB ||
      props.suburb ||
      'Cape Town';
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
  }, [controller, subscribedParcel, activeFeature, record]);

  const initialPoint = controller
    ? controller.getPositionSnapshot()
    : (activeFeature?.lngLat ?? null);
  const initialTransform = initialPoint
    ? (() => {
        const clamped = computeClampedTooltipPosition(initialPoint.x, initialPoint.y);
        return `translate3d(${clamped.x}px, ${clamped.y}px, 0)`;
      })()
    : 'translate3d(-9999px, -9999px, 0)';

  if (!controller && (!isVisible || !metrics)) {
    return null;
  }

  return (
    <div
      ref={wrapperRef}
      data-testid="parcel-hover-tooltip-positioner"
      style={{ transform: initialTransform }}
      className="fixed left-0 top-0 z-[var(--z-dock,40)] pointer-events-none will-change-transform"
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
            onMouseEnter={() => controller?.setCardHovered(true)}
            onMouseLeave={() => controller?.setCardHovered(false)}
            onWheel={() => controller?.clearTooltip()}
            className="pointer-events-auto w-64 p-3.5 rounded-2xl bg-surface-50/90 dark:bg-surface-900/90 border border-surface-200/70 dark:border-surface-700/60 backdrop-blur-md shadow-2xl text-surface-900 dark:text-surface-100 text-xs space-y-2.5"
          >
            {/* Header Tag */}
            <div className="flex items-center justify-between pb-1.5 border-b border-surface-200/70 dark:border-surface-700/60">
              <div className="flex items-center gap-1.5 font-bold text-primary-600 dark:text-primary-400">
                <Building className="w-3.5 h-3.5" />
                <span className="tabular-nums font-mono text-xs font-semibold">
                  Erf {metrics.erfNum}
                </span>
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
                <span className="font-mono text-[9px] text-primary-200">Shallow Water Table</span>
              </div>
            )}

            {/* Suburb & Zoning */}
            <div className="space-y-1 text-surface-600 dark:text-surface-300">
              <div className="flex items-center gap-1.5 text-xs">
                <MapPin className="w-3.5 h-3.5 text-surface-400 shrink-0" />
                <span className="truncate">{metrics.suburb}</span>
              </div>
              <div className="flex items-center gap-1.5 text-xs">
                <Tag className="w-3.5 h-3.5 text-state-error shrink-0" />
                <span className="truncate text-surface-600 dark:text-surface-300 tabular-nums font-mono text-xs">
                  {metrics.zoning}
                </span>
              </div>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 gap-1.5 pt-1 text-xs">
              <div className="p-2 rounded-xl bg-surface-100/80 dark:bg-surface-800/80 border border-surface-200/80 dark:border-surface-700/60">
                <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                  Market Val
                </div>
                <div className="tabular-nums font-mono text-xs font-semibold text-state-success">
                  {metrics.valuation >= 1000000
                    ? `R ${(metrics.valuation / 1000000).toFixed(2)}M`
                    : `R ${(metrics.valuation / 1000).toFixed(0)}k`}
                </div>
              </div>
              <div className="p-2 rounded-xl bg-surface-100/80 dark:bg-surface-800/80 border border-surface-200/80 dark:border-surface-700/60">
                <div className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                  Est. Rates
                </div>
                <div className="tabular-nums font-mono text-xs font-semibold text-state-warning">
                  R {metrics.monthlyRatesZar.toLocaleString()} / mo
                </div>
              </div>
            </div>

            {/* Footer Area Tag */}
            <div className="flex items-center justify-between text-xs pt-1 border-t border-surface-200/70 dark:border-surface-700/60">
              <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
                Cadastral Extent:
              </span>
              <span className="tabular-nums font-mono text-xs font-semibold text-primary-600 dark:text-primary-400">
                {metrics.areaSqm.toLocaleString()} m²
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export const ParcelHoverTooltip = React.memo<ParcelHoverTooltipProps>(ParcelHoverTooltipInner);

ParcelHoverTooltip.displayName = 'ParcelHoverTooltip';
