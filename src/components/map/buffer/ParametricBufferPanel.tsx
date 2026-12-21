/**
 * ============================================================
 * FILE: src/components/map/buffer/ParametricBufferPanel.tsx
 * PURPOSE:
 *   Parametric buffer workflow panel for CapeWise — lets the analyst
 *   choose a feature/location (selected parcel or click), specify a
 *   distance via input + slider, pick a unit (meters/kilometers/feet/
 *   miles), and generate a Turf.js buffer (steps 64) with EPSG:4326
 *   guards and <50000m validation. Buffer can be cleared/replaced and
 *   immediately drives intersection queries.
 *
 * RESPONSIBILITIES:
 *   - Distance numeric input + range slider (0.. max for unit) synced
 *   - Unit selector (meters, kilometers, feet, miles) with toMeters conversion
 *   - Center source indicator (Selected parcel centroid | Clicked point | None)
 *   - Generate / Clear actions with validation messages (radius >0 && <50000m)
 *   - Null-Island + range error surfacing via state-error tokens
 *   - Announce EPSG:4326 storage and MapLibre EPSG:3857 reprojection
 *   - Hook into useParametricBuffer for lifecycle
 *
 * ARCHITECTURE ROLE:
 *   Controlled panel mounted in MapPage's floating analysis stack, above
 *   the intersection results. Receives center from selected parcel or
 *   map click and delegates buffer construction to spatialAnalysisBus
 *   (Turf buffer, steps 64, validated).
 *
 * KEY ELEMENTS:
 *   - ParametricBufferPanel component
 *   - Props: bufferHook (from useParametricBuffer), onUseSelection,
 *     onPickOnMap, centerLabel?
 *
 * DEPENDENCIES:
 *   - lucide-react (Ruler, CircleDashed, MapPin, X, AlertTriangle, Check)
 *   - @/services/spatialAnalysisBus helpers (toMeters, BUFFER_UNIT_TO_METERS)
 *   - @/lib/utils cn
 *
 * DATA FLOW:
 *   Input:
 *     bufferHook.state (center/distance/unit/error/isValid), optional
 *     selectedCount for hint text, external center setter.
 *   Output:
 *     Calls bufferHook.generate({ center, distance, unit, allFeatures })
 *     and bufferHook.clear() — MapPage then renders buffer Source/Layers.
 *
 * CHANGE NOTES:
 *   - Radius hard-capped at 50,000 m (50 km) — inclusive guard rejects >=50000
 *   - Units: meters (1), kilometers (1000), feet (0.3048), miles (1609.344)
 *   - Buffer storage is EPSG:4326 — MapLibre viewport is EPSG:3857
 *   - 2026-10-26: Dropped dark:bg-surface-950 override on distance input to prevent dark-mode white inversion.
 *   - 2026-11-07 (Workstream 3): Applied Refined Spatial Studio aesthetic (adaptive glassmorphism shell bg-surface-50/90 dark:bg-surface-900/90, text-[10px] uppercase micro-labels, tabular-nums font-mono text-xs font-semibold spatial metrics, min-44px touch targets with focus-ring, full token safety eliminating raw text-white).
 *
 * AI AGENT NOTES:
 *   - Do NOT draw a visual circle — use Turf buffer with steps 64
 *   - Keep design tokens surface-*, primary-*, state-* only, shades 50-950
 *   - Provide a17y: labelled inputs, aria-describedby for errors, focus ring
 * ============================================================
 */

import React, { useCallback, useMemo } from 'react';
import { Ruler, CircleDashed, MapPin, X, AlertTriangle, Check, Crosshair } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { LngLatTuple } from '@/types/domain';
import type { BufferUnit } from '@/services/spatialAnalysisBus';
import type { useParametricBuffer } from '@/hooks/useParametricBuffer';

type HookReturn = ReturnType<typeof useParametricBuffer>;

interface ParametricBufferPanelProps {
  hook: HookReturn;
  selectedCenter?: LngLatTuple | null;
  onUseSelectedCenter?: () => void;
  onPickOnMap?: () => void;
  isPicking?: boolean;
  onGenerateWithFeatures?: (allFeatures: unknown[]) => void;
  className?: string;
  onClose?: () => void;
}

const UNIT_OPTIONS: Array<{ value: BufferUnit; label: string; sliderMax: number }> = [
  { value: 'meters', label: 'Meters', sliderMax: 50000 },
  { value: 'kilometers', label: 'Kilometers', sliderMax: 50 },
  { value: 'feet', label: 'Feet', sliderMax: 164042 },
  { value: 'miles', label: 'Miles', sliderMax: 31 },
];

export const ParametricBufferPanel: React.FC<ParametricBufferPanelProps> = ({
  hook,
  selectedCenter,
  onUseSelectedCenter,
  onPickOnMap,
  isPicking,
  onGenerateWithFeatures,
  className,
  onClose,
}) => {
  const {
    center,
    distance,
    unit,
    radiusMeters,
    bufferFeature,
    error,
    canGenerate,
    setDistance,
    setUnit,
    clear,
  } = hook;

  const unitMeta = useMemo(
    () => UNIT_OPTIONS.find((o) => o.value === unit) ?? UNIT_OPTIONS[0],
    [unit]
  );
  const sliderMax = unitMeta.sliderMax;

  const metersLabel = useMemo(() => {
    if (!Number.isFinite(radiusMeters)) return '—';
    if (radiusMeters >= 1000)
      return `${(radiusMeters / 1000).toFixed(radiusMeters >= 10000 ? 1 : 2)} km (${Math.round(radiusMeters).toLocaleString()} m)`;
    return `${Math.round(radiusMeters).toLocaleString()} m`;
  }, [radiusMeters]);

  const radiusTooLarge = radiusMeters >= 50000;
  const radiusTooSmall = radiusMeters <= 0;

  const centerLabel = useMemo(() => {
    if (!center) return 'No center — select a parcel or click Pick on map';
    const [lng, lat] = center;
    return `${lng.toFixed(5)}, ${lat.toFixed(5)} • EPSG:4326`;
  }, [center]);

  const handleGenerate = useCallback(() => {
    if (onGenerateWithFeatures) {
      try {
        onGenerateWithFeatures([]);
      } catch {
        hook.generate({ center: center ?? undefined, distance, unit });
      }
    } else {
      hook.generate({ center: center ?? undefined, distance, unit });
    }
  }, [hook, center, distance, unit, onGenerateWithFeatures]);

  const canClear = !!bufferFeature;

  return (
    <div
      role="region"
      aria-label="Parametric buffer controls"
      className={cn(
        'flex w-[360px] max-w-[92vw] flex-col rounded-2xl border border-surface-200/70 dark:border-surface-700/60 bg-surface-50/90 dark:bg-surface-900/90 shadow-2xl backdrop-blur-md text-surface-900 dark:text-surface-100',
        className
      )}
    >
      <div className="flex items-center justify-between border-b border-surface-200/70 dark:border-surface-700/60 px-4 py-3">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary-500/10 text-primary-600 dark:text-primary-400">
            <Ruler className="h-4 w-4" aria-hidden />
          </span>
          <div>
            <h3 className="text-sm font-bold leading-none text-surface-900 dark:text-surface-50">
              Parametric Buffer
            </h3>
            <p className="mt-1 text-[10px] font-bold uppercase tracking-wider text-surface-500">
              Turf.js • steps 64 • EPSG:4326
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close buffer panel"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-800 hover:text-surface-700 dark:hover:text-surface-200 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="space-y-4 p-4">
        <div className="space-y-2">
          <label className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
            Center
          </label>
          <div
            className={cn(
              'flex items-center justify-between rounded-xl border px-3 py-2.5 text-xs',
              center
                ? 'border-primary-500/30 bg-primary-500/5 text-surface-700 dark:text-surface-200'
                : 'border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 text-surface-500'
            )}
          >
            <span className="flex items-center gap-1.5 tabular-nums font-mono text-xs font-semibold">
              <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span className="truncate">{centerLabel}</span>
            </span>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={onUseSelectedCenter}
              disabled={!selectedCenter}
              className={cn(
                'flex-1 min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed',
                selectedCenter
                  ? 'border-primary-500/30 bg-primary-500/10 text-primary-700 hover:bg-primary-500/15 dark:text-primary-300'
                  : 'border-surface-200 bg-surface-100 text-surface-400 dark:border-surface-700 dark:bg-surface-800',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
              )}
            >
              <span className="inline-flex items-center gap-1.5">
                <Crosshair className="h-3.5 w-3.5" aria-hidden />
                Use selected
              </span>
            </button>
            <button
              type="button"
              onClick={onPickOnMap}
              aria-pressed={!!isPicking}
              className={cn(
                'flex-1 min-h-[44px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer',
                isPicking
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-100 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
              )}
            >
              {isPicking ? 'Click map…' : 'Pick on map'}
            </button>
          </div>
          <p className="text-[10px] font-bold uppercase tracking-wider text-surface-500">
            Storage EPSG:4326 [lng, lat]; viewport is EPSG:3857 via MapLibre.
          </p>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="buffer-distance"
              className="text-[10px] font-bold uppercase tracking-wider text-surface-500"
            >
              Distance
            </label>
            <span className="rounded-full border border-surface-200 dark:border-surface-700 bg-surface-100 dark:bg-surface-800 px-2.5 py-0.5 tabular-nums font-mono text-xs font-semibold text-surface-700 dark:text-surface-300">
              {metersLabel}
            </span>
          </div>
          <div className="flex gap-2">
            <input
              id="buffer-distance"
              type="number"
              inputMode="decimal"
              min={0}
              step={
                unit === 'meters' ? 10 : unit === 'kilometers' ? 0.1 : unit === 'feet' ? 10 : 0.1
              }
              value={Number.isFinite(distance) ? distance : ''}
              onChange={(e) => {
                const v = e.target.value === '' ? 0 : Number(e.target.value);
                setDistance(Number.isFinite(v) ? v : 0);
              }}
              aria-describedby={
                error
                  ? 'buffer-error'
                  : radiusTooLarge || radiusTooSmall
                    ? 'buffer-range-hint'
                    : undefined
              }
              aria-invalid={!!error || radiusTooLarge || radiusTooSmall}
              className={cn(
                'flex-1 min-h-[44px] rounded-xl border bg-surface-50 dark:bg-surface-800 px-3 py-2.5 tabular-nums font-mono text-xs font-semibold text-surface-900 dark:text-surface-100 placeholder:text-surface-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                error || radiusTooLarge || radiusTooSmall
                  ? 'border-state-error'
                  : 'border-surface-200 dark:border-surface-700'
              )}
              placeholder="500"
            />
            <label htmlFor="buffer-unit" className="sr-only">
              Unit
            </label>
            <select
              id="buffer-unit"
              value={unit}
              onChange={(e) => setUnit(e.target.value as BufferUnit)}
              className="min-h-[44px] min-w-[132px] rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-800 px-2.5 py-2.5 text-xs font-semibold text-surface-700 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              {UNIT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
          <div className="min-h-[44px] flex items-center">
            <input
              type="range"
              aria-label="Buffer distance slider"
              min={0}
              max={sliderMax}
              step={
                unit === 'meters' ? 10 : unit === 'kilometers' ? 0.1 : unit === 'feet' ? 25 : 0.1
              }
              value={Math.min(distance, sliderMax)}
              onChange={(e) => setDistance(Number(e.target.value))}
              className="h-2 w-full cursor-pointer appearance-none rounded-full bg-surface-200 dark:bg-surface-700 accent-primary-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            />
          </div>
          <div className="flex justify-between tabular-nums font-mono text-xs font-semibold text-surface-500">
            <span>0</span>
            <span>
              {sliderMax.toLocaleString()} {unit}
            </span>
          </div>
          {radiusTooSmall && center && (
            <p
              id="buffer-range-hint"
              className="flex items-center gap-1.5 text-xs text-state-error"
              role="alert"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              Radius must be greater than 0.
            </p>
          )}
          {radiusTooLarge && (
            <p
              id="buffer-range-hint"
              className="flex items-center gap-1.5 text-xs text-state-error"
              role="alert"
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden />
              Radius must be less than 50,000 m (50 km).
            </p>
          )}
          {error && (
            <p
              id="buffer-error"
              className="flex items-center gap-1.5 rounded-lg border border-state-error/20 bg-state-error/5 px-2.5 py-2 text-xs text-state-error"
              role="alert"
            >
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>{error}</span>
            </p>
          )}
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleGenerate}
            disabled={!canGenerate}
            className={cn(
              'inline-flex flex-1 min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
              canGenerate
                ? 'bg-primary-600 text-surface-50 hover:bg-primary-500 shadow-md cursor-pointer'
                : 'bg-surface-200 text-surface-400 dark:bg-surface-800 dark:text-surface-500 cursor-not-allowed'
            )}
          >
            <CircleDashed className="h-4 w-4" aria-hidden />
            Generate buffer
          </button>
          <button
            type="button"
            onClick={clear}
            disabled={!canClear}
            className={cn(
              'inline-flex items-center justify-center rounded-xl border px-4 py-2.5 text-xs font-semibold transition-colors',
              canClear
                ? 'border-surface-200 bg-surface-50 text-surface-700 hover:bg-surface-100 dark:border-surface-700 dark:bg-surface-800 dark:text-surface-200 cursor-pointer'
                : 'border-transparent bg-surface-100 text-surface-400 dark:bg-surface-800 cursor-not-allowed',
              'min-h-[44px] min-w-[88px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring'
            )}
          >
            Clear
          </button>
        </div>

        {bufferFeature && !error && (
          <div
            className="flex items-center gap-2 rounded-xl border border-state-success/20 bg-state-success/5 px-3 py-2 text-xs text-state-success"
            role="status"
          >
            <Check className="h-4 w-4 shrink-0" aria-hidden />
            <span className="font-medium tabular-nums font-mono text-xs font-semibold">
              Buffer generated — {metersLabel} around center. Stored EPSG:4326, rendered EPSG:3857.
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
