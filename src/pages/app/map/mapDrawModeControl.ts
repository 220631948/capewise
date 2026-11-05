/**
 * ============================================================
 * FILE: src/pages/app/map/mapDrawModeControl.ts
 * PURPOSE:
 *   Bridges MapPage draw-toolbar state to MapboxDraw control modes,
 *   and provides default spatial constants for initial viewport,
 *   drawing styling, and Cape Town utility infrastructure POIs.
 *
 * RESPONSIBILITIES:
 *   - applyDrawModeToControl: map toolbar mode to MapboxDraw instance method
 *   - INITIAL_VIEW_STATE: default City Bowl Cape Town viewport
 *   - DEFAULT_STYLE: initial rose stroke/fill style for drawings
 *   - CRITICAL_UTILITY_POIS: Cape Town grid, pipeline, and substation coordinates
 *
 * ARCHITECTURE ROLE:
 *   Extracted from MapPage.tsx to decouple MapboxDraw mode transitions
 *   and static spatial constants from the primary React page component.
 *
 * KEY ELEMENTS:
 *   - applyDrawModeToControl()
 *   - INITIAL_VIEW_STATE
 *   - DEFAULT_STYLE
 *   - CRITICAL_UTILITY_POIS
 *
 * DEPENDENCIES:
 *   - @mapbox/mapbox-gl-draw (MapboxDraw type)
 *   - @/components/map/DrawToolbar (DrawMode type)
 *   - @/hooks/useDrawings (DrawingStyle type)
 *
 * DATA FLOW:
 *   Input: DrawMode string, MapboxDraw instance, buffer panel trigger callback
 *   Output: Mode transition side-effects on the MapboxDraw instance
 *
 * CHANGE NOTES:
 *   - Behavior-preserving extraction from MapPage.tsx (L651-L716).
 *   - Module scope prevents stale closure risk when DrawControl mounts lazily.
 *
 * AI AGENT NOTES:
 *   - Invariant: Coordinates in CRITICAL_UTILITY_POIS are EPSG:4326 [lng, lat].
 * ============================================================
 */

import type MapboxDraw from '@mapbox/mapbox-gl-draw';
import type {DrawMode} from '@/components/map/DrawToolbar';
import type {DrawingStyle} from '@/hooks/useDrawings';

/**
 * Map a toolbar DrawMode onto a MapboxDraw instance.
 * DrawControl mounts lazily on first draw-tool activation,
 * i.e. AFTER the click that requested the mode — so both the click
 * handler and the post-mount flush share this one mapping.
 */
export function applyDrawModeToControl(
    draw: MapboxDraw | null,
    mode: DrawMode,
    openBufferPanel: () => void,
): void {
    if (!draw) return;
    switch (mode) {
        case 'select':
            draw.changeMode('simple_select');
            break;
        case 'point':
            draw.changeMode('draw_point');
            break;
        case 'line':
            draw.changeMode('draw_line_string');
            break;
        case 'polygon':
            draw.changeMode('draw_polygon');
            break;
        case 'square':
            draw.changeMode('draw_rectangle');
            break;
        case 'radius':
            draw.changeMode('simple_select');
            openBufferPanel();
            break;
        default:
            break; // 'edit' has no direct MapboxDraw mode
    }
}

export const INITIAL_VIEW_STATE = {
    longitude: 18.4241, // City of Cape Town center (City Bowl / Table Bay)
    latitude: -33.9249,
    zoom: 14,
    pitch: 0,
    bearing: 0,
};

export const DEFAULT_STYLE: DrawingStyle = {
    strokeColor: '#e11d48', // rose-600
    strokeWidth: 2,
    fillColor: '#fb7185', // rose-400
    fillOpacity: 0.1,
};

export const CRITICAL_UTILITY_POIS = [
    {name: 'Roggebaai Gas Turbine Power Station', type: 'power_station', coordinates: [18.4285, -33.9175]},
    {name: 'Athlone Power Station (Substation Hub)', type: 'substation', coordinates: [18.5083, -33.9515]},
    {name: 'Mitchells Plain Water Treatment Works', type: 'water_treatment', coordinates: [18.5910, -34.0531]},
    {name: 'Voëlvlei Pipeline Water Treatment', type: 'pipeline', coordinates: [18.4412, -33.9458]},
    {name: 'Newlands Reservoir Pump Station', type: 'reservoir', coordinates: [18.4423, -33.9740]},
    {name: 'Constantia Substation', type: 'substation', coordinates: [18.4485, -34.0150]},
    {name: 'Epping Main Grid Substation', type: 'substation', coordinates: [18.5422, -33.9318]},
    {name: 'Koeberg Nuclear Power Station Grid Tie', type: 'substation', coordinates: [18.4320, -33.6820]},
    {name: 'Zonnebloem Grid Interceptor', type: 'power_station', coordinates: [18.4354, -33.9324]},
    {name: 'Bellville South Waste Management & Solar Array', type: 'waste_energy', coordinates: [18.6312, -33.9215]},
];
