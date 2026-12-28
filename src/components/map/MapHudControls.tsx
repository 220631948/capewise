/**
 * ============================================================
 * FILE: src/components/map/MapHudControls.tsx
 * PURPOSE:
 *   Reusable MapLibre-connected React HUD components replacing native
 *   MapLibre DOM controls (AttributionControl, ScaleControl,
 *   NavigationControl, GeolocateControl, FullscreenControl). Styled
 *   exclusively with CapeWise semantic role tokens so light and dark
 *   themes maintain >=4.5:1 text contrast and >=44px touch targets
 *   inside ViewportHudShell slots.
 *
 * RESPONSIBILITIES:
 *   - Extract dynamic tile/source attributions from live MapLibre styles
 *   - Parse HTML attribution links safely without dangerouslySetInnerHTML
 *   - Compute geodesic metric scale widths matching MapLibre ScaleControl
 *   - Provide accessible React HUD controls for attribution, scale, and
 *     navigation/compass/geolocate/fullscreen with pan auto-fade support
 *
 * ARCHITECTURE ROLE:
 *   Map-connected HUD adapters mounted inside ViewportHudSlot zones by
 *   MapViewportModule, MapCanvas, CoreMapViewer, and Map3DPage. Keeps
 *   ViewportHudShell free of MapLibre/react-map-gl imports.
 *
 * KEY ELEMENTS:
 *   - extractStyleAttributions, parseAttributionHtml, computeGeodesicScale
 *   - MapAttributionHud, MapScaleBarHud, MapNavigationHud
 *
 * DEPENDENCIES:
 *   - react, react-map-gl/maplibre (useMap), lucide-react, @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: live MapLibre instance (via useMap or mapRef), optional fallback
 *     attributions, isMapMoving state, and control visibility flags.
 *   Output: semantic-token React HUD overlays inside ViewportHudShell slots.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation replacing native MapLibre DOM chrome
 *     across 2D and 3D map viewports.
 *   - 2026-12-28: Replaced multi-pass HTML entity decoding and regex tag
 *     stripping with single-pass entity lookup and character-level scanning
 *     to resolve CodeQL js/double-escaping and
 *     js/incomplete-multi-character-sanitization alerts.
 *
 * AI AGENT NOTES:
 *   - Never use dangerouslySetInnerHTML for attribution rendering.
 *   - Keep all interactive buttons >=44x44px with --focus-ring outlines.
 * ============================================================
 */

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import {
  Compass,
  Crosshair,
  Info,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';

// WGS84 equatorial circumference in meters (2 * PI * 6378137)
const EARTH_CIRCUMFERENCE_METERS = 40075016.68557849;
const MAX_MERCATOR_LAT = 85.051129;

export interface AttributionSegment {
  type: 'text' | 'link';
  text: string;
  href?: string;
}

export interface GeodesicScaleResult {
  distanceMeters: number;
  label: string;
  widthPx: number;
}

type MapLike = {
  getMap?: () => MapLike | null;
  getStyle?: () => { sources?: Record<string, { attribution?: string }> } | null | undefined;
  style?: {
    sourceCaches?: Record<string, { _source?: { attribution?: string } }>;
  };
  getZoom?: () => number;
  getCenter?: () => { lat: number; lng: number };
  getBearing?: () => number;
  getPitch?: () => number;
  easeTo?: (options: Record<string, unknown>) => void;
  flyTo?: (options: Record<string, unknown>) => void;
  on?: (event: string, listener: () => void) => void;
  off?: (event: string, listener: () => void) => void;
};

function resolveMapInstance(
  explicitRef?: React.RefObject<unknown> | null,
  contextMap?: unknown,
): MapLike | null {
  const candidate = (explicitRef?.current ?? contextMap ?? null) as MapLike | null;
  if (!candidate || typeof candidate !== 'object') return null;
  if (typeof candidate.getMap === 'function') {
    const inner = candidate.getMap();
    if (inner && typeof inner === 'object') return inner;
  }
  return candidate;
}

function extractPlainText(input: string, tagReplacement = ''): string {
  let out = '';
  let inTag = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '<') {
      inTag = true;
      continue;
    }
    if (ch === '>') {
      if (inTag) {
        inTag = false;
        if (tagReplacement) {
          out += tagReplacement;
        }
      }
      continue;
    }
    if (!inTag) {
      out += ch;
    }
  }
  return out;
}

function normalizeAttributionKey(raw: string): string {
  return extractPlainText(raw, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Extracts deduplicated attribution strings from active MapLibre style sources
 * and TileJSON-populated sourceCaches. Falls back to supplied strings when no
 * style sources have loaded yet.
 */
export function extractStyleAttributions(
  map: unknown,
  fallbackAttributions: readonly string[] = [],
): string[] {
  const resolved = resolveMapInstance(null, map);
  const results: string[] = [];
  const seen = new Set<string>();

  const add = (value: unknown) => {
    if (typeof value !== 'string') return;
    const trimmed = value.trim();
    if (!trimmed) return;
    const key = normalizeAttributionKey(trimmed);
    if (!key || seen.has(key)) return;
    seen.add(key);
    results.push(trimmed);
  };

  try {
    const style = resolved?.getStyle?.();
    if (style?.sources && typeof style.sources === 'object') {
      for (const source of Object.values(style.sources)) {
        add(source?.attribution);
      }
    }
  } catch {
    // Style may not be initialized yet during initial mount
  }

  try {
    const sourceCaches = resolved?.style?.sourceCaches;
    if (sourceCaches && typeof sourceCaches === 'object') {
      for (const cache of Object.values(sourceCaches)) {
        add(cache?._source?.attribution);
      }
    }
  } catch {
    // Internal sourceCaches may not be present on mock maps
  }

  if (results.length === 0) {
    for (const fallback of fallbackAttributions) {
      add(fallback);
    }
  }

  return results;
}

function isSafeHttpUrl(rawHref: string): boolean {
  try {
    const parsed = new URL(rawHref);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const HTML_ENTITY_MAP: Record<string, string> = {
  '&copy;': '©',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
};

function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(?:copy|amp|lt|gt|quot|#39);/gi,
    (entity) => HTML_ENTITY_MAP[entity.toLowerCase()] ?? entity,
  );
}

/**
 * Safely parses HTML attribution snippets (such as MapLibre TileJSON credits
 * containing <a> tags) into plain text and validated http(s) link segments.
 */
export function parseAttributionHtml(raw: string): AttributionSegment[] {
  const segments: AttributionSegment[] = [];
  const anchorRegex = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = anchorRegex.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      const textBefore = decodeHtmlEntities(
        extractPlainText(raw.slice(lastIndex, match.index)),
      );
      if (textBefore) {
        segments.push({ type: 'text', text: textBefore });
      }
    }

    const href = (match[1] ?? match[2] ?? '').trim();
    const label = decodeHtmlEntities(extractPlainText(match[3])).trim();
    if (label) {
      if (href && isSafeHttpUrl(href)) {
        segments.push({ type: 'link', text: label, href });
      } else {
        segments.push({ type: 'text', text: label });
      }
    }

    lastIndex = anchorRegex.lastIndex;
  }

  if (lastIndex < raw.length) {
    const trailing = decodeHtmlEntities(extractPlainText(raw.slice(lastIndex)));
    if (trailing) {
      segments.push({ type: 'text', text: trailing });
    }
  }

  return segments;
}

function getRoundScaleNumber(maxMeters: number): number {
  if (!Number.isFinite(maxMeters) || maxMeters <= 0) return 1;
  const pow10 = Math.pow(10, Math.floor(Math.log10(maxMeters)));
  let d = maxMeters / pow10;
  d = d >= 10 ? 10 : d >= 5 ? 5 : d >= 3 ? 3 : d >= 2 ? 2 : 1;
  return pow10 * d;
}

/**
 * Computes geodesic metric scale bar width and label matching MapLibre GL
 * ScaleControl (512px world tile size at zoom 0).
 */
export function computeGeodesicScale(
  zoom: number,
  latitude: number,
  maxWidthPx = 180,
): GeodesicScaleResult {
  const safeZoom = Number.isFinite(zoom) ? Math.max(0, Math.min(24, zoom)) : 12;
  const clampedLat = Number.isFinite(latitude)
    ? Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, latitude))
    : -33.9249;
  const safeMaxWidth = Number.isFinite(maxWidthPx) && maxWidthPx > 20 ? maxWidthPx : 180;

  const latRad = (clampedLat * Math.PI) / 180;
  const metersPerPixel =
    (EARTH_CIRCUMFERENCE_METERS * Math.cos(latRad)) / (512 * Math.pow(2, safeZoom));
  const maxMeters = Math.max(1, metersPerPixel * safeMaxWidth);
  const distanceMeters = getRoundScaleNumber(maxMeters);
  const ratio = distanceMeters / maxMeters;
  const widthPx = Math.max(24, Math.min(safeMaxWidth, Math.round(safeMaxWidth * ratio)));

  const label =
    distanceMeters >= 1000
      ? `${Number((distanceMeters / 1000).toFixed(2))} km`
      : `${Math.round(distanceMeters)} m`;

  return { distanceMeters, label, widthPx };
}

function useResolvedMap(mapRef?: React.RefObject<unknown> | null): MapLike | null {
  const maps = useMap();
  return resolveMapInstance(mapRef, maps?.current);
}

// ============================================================
// MapAttributionHud — Semantic-token React attribution pill
// ============================================================
export interface MapAttributionHudProps {
  compact?: boolean;
  defaultExpanded?: boolean;
  fallbackAttributions?: readonly string[];
  isMapMoving?: boolean;
  mapRef?: React.RefObject<unknown> | null;
  /** Optional key that forces re-reading style sources when changed (e.g. basemap mode). */
  styleVersion?: string | number;
  className?: string;
}

export const MapAttributionHud = React.memo<MapAttributionHudProps>(
  ({
    compact = false,
    defaultExpanded = false,
    fallbackAttributions = [],
    isMapMoving = false,
    mapRef,
    styleVersion,
    className,
  }) => {
    const mapInstance = useResolvedMap(mapRef);
    const [expanded, setExpanded] = useState(!compact || defaultExpanded);
    const [attributions, setAttributions] = useState<string[]>(() =>
      extractStyleAttributions(mapInstance, fallbackAttributions),
    );
    const contentId = useId();
    const triggerRef = useRef<HTMLButtonElement | null>(null);

    const refreshAttributions = useCallback(() => {
      const currentMap = resolveMapInstance(mapRef, mapInstance);
      const next = extractStyleAttributions(currentMap, fallbackAttributions);
      setAttributions((prev) => {
        if (prev.length === next.length && prev.every((item, idx) => item === next[idx])) {
          return prev;
        }
        return next;
      });
    }, [mapRef, mapInstance, fallbackAttributions]);

    useEffect(() => {
      refreshAttributions();
      const currentMap = resolveMapInstance(mapRef, mapInstance);
      if (!currentMap || typeof currentMap.on !== 'function') return;

      const events = ['load', 'styledata', 'sourcedata', 'style.load'];
      for (const evt of events) {
        currentMap.on(evt, refreshAttributions);
      }
      return () => {
        if (typeof currentMap.off !== 'function') return;
        for (const evt of events) {
          currentMap.off(evt, refreshAttributions);
        }
      };
    }, [mapRef, mapInstance, styleVersion, refreshAttributions]);

    useEffect(() => {
      if (!compact || !expanded) return;
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          setExpanded(false);
          triggerRef.current?.focus();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [compact, expanded]);

    const parsedItems = useMemo(
      () => attributions.map((raw) => ({ raw, segments: parseAttributionHtml(raw) })),
      [attributions],
    );

    const isVisibleContent = !compact || expanded;
    const fadeClasses = isMapMoving ? 'opacity-30 scale-95 pointer-events-none' : 'opacity-100 scale-100';

    return (
      <div
        data-overlay-id="map-attribution-hud"
        data-hud-auto-fade="true"
        role="region"
        aria-label="Map attribution"
        className={cn(
          'inline-flex items-center rounded-full border border-border-control bg-elevated/95 text-fg-secondary shadow-lg backdrop-blur-md transition-[opacity,transform,background-color,border-color] duration-200',
          compact ? 'min-h-[44px]' : 'min-h-[44px] px-3 py-1.5',
          fadeClasses,
          className,
        )}
      >
        {isVisibleContent && (
          <div
            id={contentId}
            className={cn(
              'flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-snug text-fg-secondary',
              compact ? 'pl-3 pr-1 py-1 max-w-[min(72vw,340px)]' : 'max-w-[min(78vw,460px)]',
            )}
          >
            {parsedItems.length > 0 ? (
              parsedItems.map((item, idx) => (
                <span key={item.raw} className="inline-flex items-center gap-1">
                  {idx > 0 && (
                    <span className="text-fg-secondary/70 select-none" aria-hidden="true">
                      ·
                    </span>
                  )}
                  <span>
                    {item.segments.map((seg, segIdx) =>
                      seg.type === 'link' && seg.href ? (
                        <a
                          key={`${idx}-${segIdx}`}
                          href={seg.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline decoration-border-control underline-offset-2 text-fg-primary hover:text-primary-600 dark:hover:text-primary-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] rounded-sm"
                        >
                          {seg.text}
                        </a>
                      ) : (
                        <React.Fragment key={`${idx}-${segIdx}`}>{seg.text}</React.Fragment>
                      ),
                    )}
                  </span>
                </span>
              ))
            ) : (
              <span>© MapLibre</span>
            )}
          </div>
        )}

        {compact && (
          <button
            ref={triggerRef}
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            aria-controls={contentId}
            aria-label={expanded ? 'Hide map attribution' : 'Show map attribution'}
            title={expanded ? 'Hide map attribution' : 'Map attribution'}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {expanded ? (
              <X className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Info className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    );
  },
);

MapAttributionHud.displayName = 'MapAttributionHud';

// ============================================================
// MapScaleBarHud — Geodesic metric scale bar in semantic tokens
// ============================================================
export interface MapScaleBarHudProps {
  maxWidth?: number;
  initialZoom?: number;
  initialLatitude?: number;
  isMapMoving?: boolean;
  mapRef?: React.RefObject<unknown> | null;
  className?: string;
}

export const MapScaleBarHud = React.memo<MapScaleBarHudProps>(
  ({
    maxWidth = 180,
    initialZoom = 14,
    initialLatitude = -33.9249,
    isMapMoving = false,
    mapRef,
    className,
  }) => {
    const mapInstance = useResolvedMap(mapRef);
    const [scale, setScale] = useState<GeodesicScaleResult>(() =>
      computeGeodesicScale(initialZoom, initialLatitude, maxWidth),
    );

    const updateScale = useCallback(() => {
      const currentMap = resolveMapInstance(mapRef, mapInstance);
      const zoom = currentMap?.getZoom?.() ?? initialZoom;
      const center = currentMap?.getCenter?.();
      const lat = typeof center?.lat === 'number' ? center.lat : initialLatitude;
      const next = computeGeodesicScale(zoom, lat, maxWidth);
      setScale((prev) =>
        prev.widthPx === next.widthPx && prev.label === next.label ? prev : next,
      );
    }, [mapRef, mapInstance, initialZoom, initialLatitude, maxWidth]);

    useEffect(() => {
      updateScale();
      const currentMap = resolveMapInstance(mapRef, mapInstance);
      if (!currentMap || typeof currentMap.on !== 'function') return;

      const events = ['move', 'zoom', 'pitch', 'load'];
      for (const evt of events) {
        currentMap.on(evt, updateScale);
      }
      return () => {
        if (typeof currentMap.off !== 'function') return;
        for (const evt of events) {
          currentMap.off(evt, updateScale);
        }
      };
    }, [mapRef, mapInstance, updateScale]);

    const fadeClasses = isMapMoving ? 'opacity-30 scale-95 pointer-events-none' : 'opacity-100 scale-100';

    return (
      <div
        data-overlay-id="map-scale-hud"
        data-hud-auto-fade="true"
        role="status"
        aria-label={`Map scale: ${scale.label}`}
        className={cn(
          'inline-flex flex-col items-start rounded-lg border border-border-control bg-elevated/95 px-2.5 py-1.5 text-fg-primary shadow-md backdrop-blur-md transition-[opacity,transform] duration-200 select-none',
          fadeClasses,
          className,
        )}
      >
        <div
          style={{ width: `${scale.widthPx}px` }}
          className="border-b-2 border-x-2 border-fg-primary px-1.5 pb-0.5 text-[11px] font-mono tabular-nums font-semibold leading-tight text-fg-primary"
        >
          {scale.label}
        </div>
      </div>
    );
  },
);

MapScaleBarHud.displayName = 'MapScaleBarHud';

// ============================================================
// MapNavigationHud — Semantic-token zoom/compass/locate/fullscreen
// ============================================================
export interface MapNavigationHudProps {
  showZoom?: boolean;
  showCompass?: boolean;
  showGeolocate?: boolean;
  showFullscreen?: boolean;
  onLocate?: () => void;
  onToggleFullscreen?: () => void;
  isFullscreen?: boolean;
  isMapMoving?: boolean;
  mapRef?: React.RefObject<unknown> | null;
  className?: string;
}

export const MapNavigationHud = React.memo<MapNavigationHudProps>(
  ({
    showZoom = true,
    showCompass = true,
    showGeolocate = false,
    showFullscreen = false,
    onLocate,
    onToggleFullscreen,
    isFullscreen = false,
    isMapMoving = false,
    mapRef,
    className,
  }) => {
    const mapInstance = useResolvedMap(mapRef);
    const [bearing, setBearing] = useState(0);
    const [pitch, setPitch] = useState(0);
    const [localFullscreen, setLocalFullscreen] = useState(false);

    useEffect(() => {
      const currentMap = resolveMapInstance(mapRef, mapInstance);
      if (!currentMap) return;

      const syncOrientation = () => {
        const nextBearing = currentMap.getBearing?.() ?? 0;
        const nextPitch = currentMap.getPitch?.() ?? 0;
        setBearing((prev) => (Math.abs(prev - nextBearing) < 0.25 ? prev : nextBearing));
        setPitch((prev) => (Math.abs(prev - nextPitch) < 0.25 ? prev : nextPitch));
      };

      syncOrientation();
      if (typeof currentMap.on !== 'function') return;
      const events = ['rotate', 'pitch', 'move', 'load'];
      for (const evt of events) {
        currentMap.on(evt, syncOrientation);
      }
      return () => {
        if (typeof currentMap.off !== 'function') return;
        for (const evt of events) {
          currentMap.off(evt, syncOrientation);
        }
      };
    }, [mapRef, mapInstance]);

    const handleZoom = useCallback(
      (delta: number) => {
        const currentMap = resolveMapInstance(mapRef, mapInstance);
        if (!currentMap) return;
        const z = currentMap.getZoom?.() ?? 12;
        currentMap.easeTo?.({ zoom: Math.max(0, Math.min(22, z + delta)), duration: 260 });
      },
      [mapRef, mapInstance],
    );

    const handleResetNorth = useCallback(() => {
      const currentMap = resolveMapInstance(mapRef, mapInstance);
      if (!currentMap) return;
      currentMap.easeTo?.({ bearing: 0, pitch: 0, duration: 300 });
    }, [mapRef, mapInstance]);

    const handleLocate = useCallback(() => {
      if (onLocate) {
        onLocate();
        return;
      }
      if (typeof navigator === 'undefined' || !navigator.geolocation) return;
      navigator.geolocation.getCurrentPosition((pos) => {
        const currentMap = resolveMapInstance(mapRef, mapInstance);
        currentMap?.flyTo?.({
          center: [pos.coords.longitude, pos.coords.latitude],
          zoom: 16,
          duration: 800,
        });
      });
    }, [onLocate, mapRef, mapInstance]);

    const handleToggleFullscreen = useCallback(() => {
      if (onToggleFullscreen) {
        onToggleFullscreen();
        return;
      }
      if (typeof document === 'undefined') return;
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen?.().then(() => setLocalFullscreen(true)).catch(() => {});
      } else {
        document.exitFullscreen?.().then(() => setLocalFullscreen(false)).catch(() => {});
      }
    }, [onToggleFullscreen]);

    const activeFullscreen = onToggleFullscreen ? isFullscreen : localFullscreen;
    const isTilted = Math.abs(bearing) > 0.5 || pitch > 0.5;
    const normalizedBearing = Math.round(((bearing % 360) + 360) % 360);
    const fadeClasses = isMapMoving ? 'opacity-30 scale-95 pointer-events-none' : 'opacity-100 scale-100';

    if (!showZoom && !showCompass && !showGeolocate && !showFullscreen) {
      return null;
    }

    return (
      <div
        data-overlay-id="map-navigation-hud"
        data-hud-auto-fade="true"
        role="group"
        aria-label="Map navigation controls"
        className={cn(
          'flex flex-col gap-1 rounded-2xl border border-border-control bg-elevated/95 p-1.5 shadow-xl backdrop-blur-md transition-[opacity,transform] duration-200',
          fadeClasses,
          className,
        )}
      >
        {showZoom && (
          <>
            <button
              type="button"
              onClick={() => handleZoom(1)}
              aria-label="Zoom in"
              title="Zoom in"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-default bg-elevated text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => handleZoom(-1)}
              aria-label="Zoom out"
              title="Zoom out"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-default bg-elevated text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Minus className="h-4 w-4" aria-hidden="true" />
            </button>
          </>
        )}

        {showCompass && (
          <button
            type="button"
            onClick={handleResetNorth}
            aria-label={isTilted ? `Reset north, current ${normalizedBearing} degrees` : 'Reset bearing to north'}
            title={isTilted ? `Reset north (${normalizedBearing}°)` : 'North is up'}
            className={cn(
              'inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
              isTilted
                ? 'border-primary-500/40 bg-primary-500/15 text-primary-600 dark:text-primary-400 hover:bg-primary-500/20'
                : 'border-border-default bg-elevated text-fg-primary hover:bg-muted',
            )}
          >
            <Compass
              className="h-4 w-4 transition-transform duration-150"
              style={{ transform: `rotate(${-bearing}deg)` }}
              aria-hidden="true"
            />
          </button>
        )}

        {showGeolocate && (
          <button
            type="button"
            onClick={handleLocate}
            aria-label="Locate my position"
            title="Locate my position"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-default bg-elevated text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Crosshair className="h-4 w-4" aria-hidden="true" />
          </button>
        )}

        {showFullscreen && (
          <button
            type="button"
            onClick={handleToggleFullscreen}
            aria-label={activeFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            title={activeFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-border-default bg-elevated text-fg-primary hover:bg-muted transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            {activeFullscreen ? (
              <Minimize2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Maximize2 className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        )}
      </div>
    );
  },
);

MapNavigationHud.displayName = 'MapNavigationHud';
