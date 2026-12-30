/**
 * ============================================================
 * FILE: src/components/map/DrawControl.tsx
 * PURPOSE:
 *   Wraps Mapbox GL Draw (plus snap and rectangle modes) as a controlled React
 *   component that exposes drawing lifecycle events to the map application.
 *
 * RESPONSIBILITIES:
 *   - Initialize and configure the MapboxDraw instance with snap/rectangle modes
 *   - Emit draw lifecycle events (create, update, delete, selection)
 *   - Sync active drawing mode with the draw toolbar
 *
 * ARCHITECTURE ROLE:
 *   Drawing engine adapter between MapboxDraw and the app's draw state layer.
 *
 * KEY ELEMENTS:
 *   - DrawControl component
 *   - MapboxDraw instance
 *   - mapbox-gl-draw-snap-mode, mapbox-gl-draw-rectangle-mode
 *   - Draw mode/lifecycle event callbacks
 *
 * DEPENDENCIES:
 *   - @mapbox/mapbox-gl-draw
 *   - mapbox-gl-draw-snap-mode, mapbox-gl-draw-rectangle-mode
 *   - MapLibre/Mapbox map instance
 *
 * DATA FLOW:
 *   Input:
 *     Draw mode and style props; map instance.
 *   Output:
 *     Draw events (feature creation/update/delete) to parent handlers.
 *
 * CHANGE NOTES:
 *   - Requires the map instance to be loaded before initialization.
 *   - Mode changes must be applied through the draw API, not directly.
 *   - 2026-12-29: Added useEffect to sync props.mode to MapboxDraw via changeMode.
 *   - 2026-09-07 perf: added onReady callback for deferred/lazy mounting lifecycle synchronization.
 *   - 2026-12-29: Exported MapboxDrawMode and syncDrawMode helper; synced props.mode
 *     to the MapboxDraw instance on mount and whenever props.mode changes.
 *
 * AI AGENT NOTES:
 *   - Clean up the draw instance on unmount to avoid listeners leaking.
 * ============================================================
 */
import { useImperativeHandle, useEffect, useRef, type Ref } from 'react';
import MapboxDraw from '@mapbox/mapbox-gl-draw';
import { useMap } from 'react-map-gl/maplibre';
import type { IControl } from 'maplibre-gl';
import DrawRectangle from 'mapbox-gl-draw-rectangle-mode';
import {
  SnapPolygonMode,
  SnapPointMode,
  SnapLineMode,
  SnapDirectSelect,
} from 'mapbox-gl-draw-snap-mode';

import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';

export type MapboxDrawMode =
  | 'simple_select'
  | 'direct_select'
  | 'draw_point'
  | 'draw_line_string'
  | 'draw_polygon'
  | 'draw_rectangle';

export interface DrawControlProps {
  onReady?: (draw: MapboxDraw) => void;
  onCreate?: (evt: any) => void;
  onUpdate?: (evt: any) => void;
  onDelete?: (evt: any) => void;
  onSelectionChange?: (evt: any) => void;
  mode?: MapboxDrawMode;
  controls?: {
    point?: boolean;
    line_string?: boolean;
    polygon?: boolean;
    trash?: boolean;
    combine_features?: boolean;
    uncombine_features?: boolean;
  };
  ref?: Ref<MapboxDraw>;
}

/**
 * Safely applies a controlled MapboxDraw mode to an active MapboxDraw instance,
 * skipping redundant transitions when the instance is already in that mode.
 */
export function syncDrawMode(
  draw: (Pick<MapboxDraw, 'changeMode'> & { getMode?: () => string }) | null | undefined,
  mode?: MapboxDrawMode,
): boolean {
  if (!draw || !mode) return false;
  try {
    if (typeof draw.getMode === 'function' && draw.getMode() === mode) {
      return false;
    }
    draw.changeMode(mode as any);
    return true;
  } catch {
    return false;
  }
}

export const DrawControl = (props: DrawControlProps) => {
  const { ref } = props;
  const { current: map } = useMap();
  const drawRef = useRef<MapboxDraw | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    if (!map || drawRef.current) return;

    const activeStyles = MapboxDraw.lib.theme.map((style: any) => {
      // Apply user-defined properties for INACTIVE features
      if (style.id.includes('inactive') && style.type === 'line') {
          return {
              ...style,
              filter: [...(style.filter || []), ['!=', 'user_isSnapGuide', 'true']],
              paint: {
                  ...style.paint,
                  'line-color': ['coalesce', ['get', 'user_stroke'], style.paint['line-color']],
                  'line-width': ['coalesce', ['get', 'user_strokeWidth'], style.paint['line-width']]
              }
          };
      }
      if (style.id.includes('inactive') && style.type === 'fill') {
          return {
              ...style,
              paint: {
                  ...style.paint,
                  'fill-color': ['coalesce', ['get', 'user_fill'], style.paint['fill-color']],
                  'fill-opacity': ['coalesce', ['get', 'user_fillOpacity'], style.paint['fill-opacity']]
              }
          };
      }
      if (style.id.includes('inactive') && style.type === 'circle') {
          return {
              ...style,
              paint: {
                  ...style.paint,
                  'circle-color': ['coalesce', ['get', 'user_fill'], style.paint['circle-color']],
                  'circle-radius': ['+', 3, ['coalesce', ['get', 'user_strokeWidth'], 4]],
                  'circle-stroke-color': ['coalesce', ['get', 'user_stroke'], style.paint['circle-stroke-color']],
                  'circle-stroke-width': 2
              }
          };
      }

      // Highlight active lines and polygon strokes
      if (style.id.includes('active') && style.type === 'line') {

          return {
              ...style,
              paint: {
                  ...style.paint,
                  'line-color': '#f59e0b', // amber-500
                  'line-width': 3,
                  'line-dasharray': [3, 3]
              }
          };
      }
      // Highlight active polygon fill
      if (style.id.includes('active') && style.type === 'fill') {
          return {
              ...style,
              paint: {
                  ...style.paint,
                  'fill-color': '#f59e0b',
                  'fill-opacity': 0.3
              }
          };
      }
      // Highlight active points
      if (style.id.includes('active') && style.type === 'circle') {
          return {
              ...style,
              paint: {
                  ...style.paint,
                  'circle-color': '#f59e0b',
                  'circle-radius': 7,
                  'circle-stroke-width': 2,
                  'circle-stroke-color': '#fff'
              }
          };
      }
      return style;
    });

    // Add a symbol layer to render the title as text on the map
    activeStyles.push({
      id: 'gl-draw-annotation',
      type: 'symbol',
      filter: ['all', ['has', 'user_title'], ['!=', 'user_title', 'New Drawing']],
      layout: {
        'text-field': ['get', 'user_title'],
        'text-anchor': 'top',
        'text-offset': [0, 1],
        'text-size': 14,
        'text-font': ['Noto Sans Bold']
      },
      paint: {
        'text-color': '#000',
        'text-halo-color': '#FFF',
        'text-halo-width': 2
      }
    });

    activeStyles.push({
      id: "guide",
      type: "line",
      filter: [
        "all",
        ["==", "$type", "LineString"],
        ["==", "user_isSnapGuide", "true"]
      ],
      layout: {
        "line-cap": "round",
        "line-join": "round"
      },
      paint: {
        "line-color": "#c00c00",
        "line-width": 1,
        "line-dasharray": [5, 5]
      }
    });

    const draw = new MapboxDraw({
      displayControlsDefault: false,
      modes: {
        ...MapboxDraw.modes,
        draw_point: SnapPointMode as any,
        draw_polygon: SnapPolygonMode as any,
        draw_line_string: SnapLineMode as any,
        direct_select: SnapDirectSelect as any,
        draw_rectangle: DrawRectangle
      },
      controls: propsRef.current.controls,
      defaultMode: 'simple_select',
      styles: activeStyles,
      userProperties: true,
      // @ts-expect-error - snapping plugin options
      snap: true,
      snapOptions: {
        snapPx: 15,
        snapToMidPoints: true,
        snapVertexPriorityDistance: 0.0025,
        snapGetFeatures: (m: any, d: any) => {
          let externalFeatures: any[] = [];
          try {
            const layers = m.getStyle().layers;
            if (!layers) return [];
            
            // Find all dynamic layers (exclude basemap features to prevent extreme lag)
            const interactiveLayers = layers
              .filter((l: any) => l.id.startsWith('layer-'))
              .map((l: any) => l.id);

            if (interactiveLayers.length > 0) {
              externalFeatures = m.queryRenderedFeatures({
                layers: interactiveLayers
              }).map((f: any) => ({
                type: 'Feature',
                geometry: f.geometry,
                properties: f.properties || {}
              }));
            }
          } catch {
            // Layers might not be visible or loaded yet
          }
          return [...externalFeatures, ...d.getAll().features];
        }
      },
      guides: true,
    });

    drawRef.current = draw as unknown as MapboxDraw;
    map.getMap().addControl(drawRef.current as unknown as IControl, 'top-left');
    syncDrawMode(drawRef.current, propsRef.current.mode);
    propsRef.current.onReady?.(drawRef.current);

    const onCreate = (e: any) => propsRef.current.onCreate?.(e);
    const onUpdate = (e: any) => propsRef.current.onUpdate?.(e);
    const onDelete = (e: any) => propsRef.current.onDelete?.(e);
    const onSelectionChange = (e: any) => propsRef.current.onSelectionChange?.(e);

    // @ts-expect-error - Mapbox Draw emits custom events (draw.create etc.) not part of MapEventType
    map.on('draw.create', onCreate);
    // @ts-expect-error - Mapbox Draw emits custom events (draw.update etc.) not part of MapEventType
    map.on('draw.update', onUpdate);
    // @ts-expect-error - Mapbox Draw emits custom events (draw.delete etc.) not part of MapEventType
    map.on('draw.delete', onDelete);
    // @ts-expect-error - Mapbox Draw emits custom events (draw.selectionchange etc.) not part of MapEventType
    map.on('draw.selectionchange', onSelectionChange);

    return () => {
      if (map && drawRef.current) {
        // @ts-expect-error - Mapbox Draw emits custom events not part of MapEventType
        map.off('draw.create', onCreate);
        // @ts-expect-error - Mapbox Draw emits custom events not part of MapEventType
        map.off('draw.update', onUpdate);
        // @ts-expect-error - Mapbox Draw emits custom events not part of MapEventType
        map.off('draw.delete', onDelete);
        // @ts-expect-error - Mapbox Draw emits custom events not part of MapEventType
        map.off('draw.selectionchange', onSelectionChange);
        
        // Remove the control from the map
        const mapboxMap = map.getMap();
        if (mapboxMap.hasControl(drawRef.current as unknown as IControl)) {
           mapboxMap.removeControl(drawRef.current as unknown as IControl);
        }
        drawRef.current = null;
      }
    };
  }, [map]);

  useEffect(() => {
    const draw = drawRef.current;
    if (!draw || !props.mode) return;
    try {
      const currentMode = typeof draw.getMode === 'function' ? draw.getMode() : undefined;
      if (currentMode !== props.mode) {
        draw.changeMode(props.mode as any);
      }
    } catch (err) {
      console.warn('DrawControl mode sync error:', err);
    }
  }, [props.mode, map]);

  useImperativeHandle(ref, () => drawRef.current as MapboxDraw, []);

  return null;
};

DrawControl.displayName = "DrawControl";

