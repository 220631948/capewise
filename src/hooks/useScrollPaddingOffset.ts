/**
 * ============================================================
 * FILE: src/hooks/useScrollPaddingOffset.ts
 * PURPOSE:
 *   Shared ResizeObserver-backed React hook that measures sticky and fixed
 *   chrome elements and syncs CSS scroll-padding custom properties on a target
 *   scroll container or document.documentElement, preventing keyboard focus
 *   obscuration (WCAG 2.2 SC 2.4.11, Technique C43, eliminating Failure F110).
 *
 * RESPONSIBILITIES:
 *   - Observe one or more element refs per edge (top, bottom, left, right) via ResizeObserver
 *   - Write measured pixel dimensions plus a visual focus-ring buffer to CSS custom properties
 *   - Guard against layout thrashing by writing only when measured dimensions change by >= 1px
 *   - Fall back to window resize listeners when ResizeObserver is unavailable
 *   - Disconnect observers and restore prior inline CSS custom properties on cleanup/unmount
 *
 * ARCHITECTURE ROLE:
 *   Shared accessibility layout hook consumed by PublicLayout, Landing,
 *   TenantSettingsPage (targeting AppLayout's scroll container), ProjectDetailPage,
 *   DealsPage, and CadastreDataTableModal.
 *   Architectural tradeoff: dynamic ResizeObserver measurement accurately handles
 *   wrapped headers, expanded mobile menus, and 200% text zoom across breakpoints,
 *   at the cost of explicit React ref wiring, effect cleanup discipline, and
 *   cross-component scroll-container ref sharing between TenantSettingsPage and AppLayout.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_SCROLL_PADDING_BUFFER_PX (16px focus-ring clearance buffer)
 *   - ScrollPaddingEdgeConfig, UseScrollPaddingOffsetOptions (exported types)
 *   - useScrollPaddingOffset (exported hook)
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef)
 *
 * DATA FLOW:
 *   Input:  Element refs for sticky/fixed chrome, optional target scroll container ref,
 *           enabled flag, and dependency list.
 *   Output: CSS custom properties (--scroll-padding-top/bottom/left/right) written to
 *           the target element's inline style and optional onMeasure callbacks.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial implementation replacing ad-hoc ResizeObserver header tracking
 *     and extending dynamic scroll-padding sync to workspace scroll containers.
 *
 * AI AGENT NOTES:
 *   - Never move keyboard focus programmatically inside this hook; preserve
 *     useRouteFocusReset in PublicLayout and AppLayout.
 *   - Always pass conditional mount/layout state (e.g., mobileNavOpen, activeTab)
 *     in `deps` so newly mounted sticky/fixed refs are observed immediately.
 * ============================================================
 */

import { useEffect, useRef, type DependencyList, type RefObject } from 'react';

/** Default visual clearance buffer (px) added beyond chrome height/width for focus rings. */
export const DEFAULT_SCROLL_PADDING_BUFFER_PX = 16;

export type ScrollPaddingEdge = 'top' | 'bottom' | 'left' | 'right';

export interface ScrollPaddingEdgeConfig {
  /** One or more refs to sticky/fixed elements whose dimensions are summed on this edge. */
  refs: RefObject<HTMLElement | null> | ReadonlyArray<RefObject<HTMLElement | null>>;
  /** Extra clearance in pixels for focus rings and visual breathing room. Defaults to 16px. */
  bufferPx?: number;
  /** CSS custom property name to write. Defaults to `--scroll-padding-${edge}`. */
  cssVar?: string;
  /** Optional callback invoked when the raw measured pixel total changes by at least 1px. */
  onMeasure?: (rawPx: number) => void;
}

export interface UseScrollPaddingOffsetOptions {
  /**
   * Target scroll container ref. When omitted, targets `document.documentElement`.
   * When explicitly provided (including `null` from an unmounted context), the hook
   * only writes when `targetRef.current` is mounted and never falls back to `html`.
   */
  targetRef?: RefObject<HTMLElement | null> | null;
  top?: ScrollPaddingEdgeConfig;
  bottom?: ScrollPaddingEdgeConfig;
  left?: ScrollPaddingEdgeConfig;
  right?: ScrollPaddingEdgeConfig;
  /** Toggle observation on/off. Disabling immediately cleans up and restores prior CSS vars. */
  enabled?: boolean;
  /** Additional dependencies that trigger re-attaching observers (e.g., conditional mounts). */
  deps?: DependencyList;
}

const DEFAULT_CSS_VARS: Record<ScrollPaddingEdge, string> = {
  top: '--scroll-padding-top',
  bottom: '--scroll-padding-bottom',
  left: '--scroll-padding-left',
  right: '--scroll-padding-right',
};

const EDGES: ReadonlyArray<ScrollPaddingEdge> = ['top', 'bottom', 'left', 'right'];
const EMPTY_DEPS: DependencyList = [];

function normalizeRefs(
  refs: ScrollPaddingEdgeConfig['refs'],
): ReadonlyArray<RefObject<HTMLElement | null>> {
  return Array.isArray(refs) ? refs : [refs as RefObject<HTMLElement | null>];
}

function measureEdgePx(
  edge: ScrollPaddingEdge,
  refs: ReadonlyArray<RefObject<HTMLElement | null>>,
): number {
  let total = 0;
  for (const ref of refs) {
    const el = ref.current;
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    const size = edge === 'top' || edge === 'bottom' ? rect.height : rect.width;
    if (Number.isFinite(size) && size > 0) {
      total += size;
    }
  }
  return Math.ceil(total);
}

/**
 * Observes sticky or fixed chrome elements with `ResizeObserver` (with a `window` resize
 * fallback) and syncs `--scroll-padding-{top,bottom,left,right}` CSS custom properties
 * on the target scroll container or `document.documentElement`.
 */
export function useScrollPaddingOffset(options: UseScrollPaddingOffsetOptions): void {
  const {
    targetRef,
    enabled = true,
    deps = EMPTY_DEPS,
  } = options;

  const hasExplicitTarget = 'targetRef' in options;

  const configRef = useRef(options);
  configRef.current = options;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const targetEl: HTMLElement | null = hasExplicitTarget
      ? (targetRef?.current ?? null)
      : document.documentElement;

    if (!targetEl) {
      return;
    }

    const activeConfigs: Array<{
      edge: ScrollPaddingEdge;
      config: ScrollPaddingEdgeConfig;
      refs: ReadonlyArray<RefObject<HTMLElement | null>>;
      cssVar: string;
      bufferPx: number;
    }> = [];

    for (const edge of EDGES) {
      const cfg = configRef.current[edge];
      if (!cfg) continue;
      activeConfigs.push({
        edge,
        config: cfg,
        refs: normalizeRefs(cfg.refs),
        cssVar: cfg.cssVar ?? DEFAULT_CSS_VARS[edge],
        bufferPx: cfg.bufferPx ?? DEFAULT_SCROLL_PADDING_BUFFER_PX,
      });
    }

    if (activeConfigs.length === 0) {
      return;
    }

    // Snapshot prior inline values so cleanup restores the target cleanly.
    const previousValues = new Map<string, string>();
    for (const entry of activeConfigs) {
      if (!previousValues.has(entry.cssVar)) {
        previousValues.set(entry.cssVar, targetEl.style.getPropertyValue(entry.cssVar));
      }
    }

    const lastMeasuredRaw = new Map<ScrollPaddingEdge, number>();

    const syncAll = () => {
      for (const entry of activeConfigs) {
        const rawPx = measureEdgePx(entry.edge, entry.refs);
        const prevRaw = lastMeasuredRaw.get(entry.edge);

        if (prevRaw !== undefined && Math.abs(rawPx - prevRaw) < 1) {
          continue;
        }

        lastMeasuredRaw.set(entry.edge, rawPx);

        if (rawPx > 0) {
          const offsetPx = rawPx + entry.bufferPx;
          targetEl.style.setProperty(entry.cssVar, `${offsetPx}px`);
        } else {
          const prior = previousValues.get(entry.cssVar) ?? '';
          if (prior) {
            targetEl.style.setProperty(entry.cssVar, prior);
          } else {
            targetEl.style.removeProperty(entry.cssVar);
          }
        }

        entry.config.onMeasure?.(rawPx);
      }
    };

    syncAll();

    const handleResize = () => {
      syncAll();
    };

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', handleResize);
      return () => {
        window.removeEventListener('resize', handleResize);
        for (const [cssVar, prior] of previousValues.entries()) {
          if (prior) {
            targetEl.style.setProperty(cssVar, prior);
          } else {
            targetEl.style.removeProperty(cssVar);
          }
        }
      };
    }

    const observer = new ResizeObserver(handleResize);
    for (const entry of activeConfigs) {
      for (const ref of entry.refs) {
        if (ref.current) {
          observer.observe(ref.current);
        }
      }
    }
    window.addEventListener('resize', handleResize);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', handleResize);
      for (const [cssVar, prior] of previousValues.entries()) {
        if (prior) {
          targetEl.style.setProperty(cssVar, prior);
        } else {
          targetEl.style.removeProperty(cssVar);
        }
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetRef, hasExplicitTarget, enabled, ...deps]);
}
