/**
 * ============================================================
 * FILE: src/components/landing/LayerToggles.tsx
 * PURPOSE:
 *   Compact layer-legend overlay for the unified landing hero. It mirrors
 *   the hero canvas layer state (buildings / parcels / analysis / flows)
 *   and publishes toggle intent through the imperative HeroCanvasBridge,
 *   so this legend never touches WebGL, turf, or the map itself.
 *
 * RESPONSIBILITIES:
 *   - Render one role="switch" toggle per canvas layer from LAYER_META
 *   - Reflect bridge.layers states into aria-checked + visual knob
 *   - Publish visibility changes via bridge.setLayerVisible(id, visible)
 *   - Disable every control until bridge.ready (fallback-path safe)
 *
 * ARCHITECTURE ROLE:
 *   Consumed by HeroSection (orchestrator) over TerrainHeroMap's bridge.
 *   Stateless presenter over bridge.layers; sibling of HeroCopy. No route
 *   wiring, no maplibre-gl import, no runtime turf. (The header used to name
 *   SandboxPanel as a sibling too — that component was deleted in Batch 1.)
 *
 * KEY ELEMENTS:
 *   - LayerToggles (named + default export, React.FC<LayerTogglesProps>)
 *   - LayerTogglesProps interface (bridge: HeroCanvasBridge | null)
 *   - LAYER_META module const (stable id/label/Icon ordering)
 *
 * DEPENDENCIES:
 *   - lucide-react (Building2, LandPlot, Layers, Route + LucideIcon type)
 *   - ./heroCanvasTypes (HeroCanvasBridge, LayerToggleId types)
 *
 * DATA FLOW:
 *   Input:
 *     bridge.layers: LayerVisibility states / bridge.ready readiness flag
 *   Output:
 *     bridge.setLayerVisible(id, !visible) on each toggle click
 *
 * CHANGE NOTES:
 *   - 2026-10-17: Stale `src/index.css:377`/`:384` citations repointed to `:448` (landing-token rule)
 *     and `:457-476` (the `.public-editorial` pin) — the 2026-10-17 dark-editorial contrast fix shifted
 *     the rule block +6 lines. Pointer-only; the rule and pin behavior are unchanged.
 *   - LAYER_META order is fixed (buildings, parcels, analysis, flows) so the
 *     UI order never depends on object key iteration of the layers record
 *   - A missing bridge.layers entry defaults to false (toggle renders off)
 *   - 2026-10-11: The knob's `bg-white` became `bg-surface-50` — AGENTS.md §7 forbids raw `white` for
 *     surfaces and the landing rule at src/index.css:448 allows only the surface, primary, state and
 *     fynbos token families. Visually equivalent here: the .public-editorial pin (src/index.css:457-476) keeps
 *     surface-50 at #F8FAFC on these routes, so the knob does not flip dark.
 *   - 2026-10-10: The token guardrail cited AGENTS.md Sec.9; §9 is "Engineering
 *     Baselines". The token contract (surface-* / primary-*, no raw hex) is §7.
 *     Citation corrected, rule itself unchanged.
 *
 * AI AGENT NOTES:
 *   - Design tokens only (surface-* / primary-*); no raw hex (AGENTS.md §7)
 *   - Interactive rows min-h-[44px]; disabled rows drop to opacity-50
 *   - aria-checked stays boolean (never "mixed") for valid role="switch"
 * ============================================================
 */
import React, { useMemo } from 'react';
import { Building2, LandPlot, Layers, Route } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { HeroCanvasBridge, LayerToggleId } from './heroCanvasTypes';

interface LayerToggleMeta {
  id: LayerToggleId;
  label: string;
  Icon: LucideIcon;
}

const LAYER_META: readonly LayerToggleMeta[] = [
  { id: 'buildings', label: 'Buildings', Icon: Building2 },
  { id: 'parcels', label: 'Parcels', Icon: LandPlot },
  { id: 'analysis', label: 'Analysis', Icon: Layers },
  { id: 'flows', label: 'Flows', Icon: Route },
];

interface LayerTogglesProps {
  bridge: HeroCanvasBridge | null;
}

export const LayerToggles: React.FC<LayerTogglesProps> = ({ bridge }) => {
  const rows = useMemo(
    () =>
      LAYER_META.map(({ id, label, Icon }) => ({
        id,
        label,
        Icon,
        visible: bridge?.layers?.[id] ?? false,
      })),
    [bridge]
  );

  const ready = bridge?.ready ?? false;

  return (
    <div className="relative w-56 overflow-hidden rounded-2xl border border-surface-700/80 bg-surface-900/95 p-2.5 shadow-2xl backdrop-blur-2xl">
      <div
        className="pointer-events-none absolute right-0 top-0 h-24 w-24 rounded-full bg-primary-500/10 blur-3xl"
        aria-hidden="true"
      />
      <div className="relative z-10 flex items-center justify-between px-2 pb-2 pt-1">
        <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-surface-300">
          Layers
        </div>
        <span
          className={`h-1.5 w-1.5 rounded-full ${ready ? 'bg-state-success animate-pulse motion-reduce:animate-none' : 'bg-surface-600'}`}
          aria-hidden="true"
        />
      </div>
      <div className="relative z-10 flex flex-col gap-1">
        {rows.map(({ id, label, Icon, visible }) => (
          <button
            key={id}
            type="button"
            role="switch"
            aria-checked={visible}
            disabled={!ready}
            onClick={() => bridge.setLayerVisible(id, !visible)}
            className="flex min-h-[44px] w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-1.5 text-left transition-all hover:bg-surface-800/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span className="flex items-center gap-2.5 text-xs font-semibold text-surface-100">
              <Icon className="h-4 w-4 shrink-0 text-primary-400" aria-hidden="true" />
              {label}
            </span>
            <span
              aria-hidden="true"
              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full transition-colors duration-200 ${visible ? 'bg-primary-500' : 'bg-surface-700'}`}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-surface-50 shadow-sm transition-transform duration-200 ${visible ? 'translate-x-4' : ''}`}
              />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
};

export default LayerToggles;
