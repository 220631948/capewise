/**
 * ============================================================
 * FILE: src/hooks/useHudExclusiveExpand.ts
 * PURPOSE:
 *   Typed custom-event bus helper and React hook for mutually exclusive
 *   map HUD panel/drawer expansion (`capewise:hud:exclusive-expand`).
 *
 * RESPONSIBILITIES:
 *   - Define the canonical DOM event name and known HUD source identifiers
 *   - Dispatch typed `CustomEvent` notifications on `window` with SSR safety
 *   - Subscribe components to exclusive-expand events with ref-backed callbacks,
 *     invalid/empty payload filtering, `enabled` gating, and unmount cleanup
 *
 * ARCHITECTURE ROLE:
 *   Shared map workspace coordination hook consumed by map HUD panels,
 *   drawers, right rail, and MapPage. Preserves the raw `window` CustomEvent
 *   contract verified by `scripts/qa/verify-hud-exclusivity.mjs`.
 *
 * KEY ELEMENTS:
 *   - HUD_EXCLUSIVE_EXPAND_EVENT
 *   - HudExclusiveExpandSource
 *   - HudExclusiveExpandDetail
 *   - dispatchHudExclusiveExpand
 *   - useHudExclusiveExpand
 *
 * DEPENDENCIES:
 *   - react (useEffect, useRef)
 *
 * DATA FLOW:
 *   Input: HudExclusiveExpandSource dispatches and browser CustomEvents
 *   Output: Invokes listener callbacks with non-empty source strings
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Extracted from duplicated listener/dispatch blocks across
 *     map HUD components and MapPage to eliminate untyped `e: any` handlers.
 *
 * AI AGENT NOTES:
 *   - Do not change HUD_EXCLUSIVE_EXPAND_EVENT or the `{ detail: { source } }`
 *     payload shape; external Playwright QA dispatches this event directly.
 * ============================================================
 */

import { useEffect, useRef } from 'react';

export const HUD_EXCLUSIVE_EXPAND_EVENT = 'capewise:hud:exclusive-expand' as const;

export type HudExclusiveExpandSource =
  | 'time-series'
  | 'map-legend'
  | 'diagnostics-overlay'
  | 'draw-toolbar'
  | 'suitability-studio'
  | 'gis-agent'
  | 'market-chat'
  | 'map-controller'
  | 'fab-menu';

export interface HudExclusiveExpandDetail {
  source?: HudExclusiveExpandSource;
}

export function dispatchHudExclusiveExpand(source: HudExclusiveExpandSource): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<HudExclusiveExpandDetail>(HUD_EXCLUSIVE_EXPAND_EVENT, {
      detail: { source },
    }),
  );
}

export function useHudExclusiveExpand(
  onSource: (source: HudExclusiveExpandSource) => void,
  enabled: boolean = true,
): void {
  const onSourceRef = useRef(onSource);

  useEffect(() => {
    onSourceRef.current = onSource;
  }, [onSource]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const handleExclusive: EventListener = (event) => {
      const detail = (event as CustomEvent<HudExclusiveExpandDetail | null | undefined>).detail;
      if (typeof detail?.source !== 'string' || detail.source.trim().length === 0) {
        return;
      }
      onSourceRef.current(detail.source as HudExclusiveExpandSource);
    };

    window.addEventListener(HUD_EXCLUSIVE_EXPAND_EVENT, handleExclusive);
    return () => {
      window.removeEventListener(HUD_EXCLUSIVE_EXPAND_EVENT, handleExclusive);
    };
  }, [enabled]);
}
