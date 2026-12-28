/**
 * ============================================================
 * FILE: src/components/map/SuburbScanLayer.tsx
 * PURPOSE:
 *   Track B Statutory Valuation Anomaly & Suburb Scan Map Overlay for MapLibre GL.
 *   Renders a choropleth and point layer highlighting properties and sub-councils
 *   across the City of Cape Town with critical valuation jumps (>30% GV2022 vs GV2025),
 *   allowing one-click launching of statutory MPRA objection packets.
 *
 * RESPONSIBILITIES:
 *   - Build GeoJSON FeatureCollection of high-discrepancy municipal valuation clusters
 *   - Mount MapLibre Source (suburb-valuation-anomaly-source) and choropleth fill/line/symbol layers
 *   - Color-code severity: Amber (30-50% jump) and Crimson (>50% jump)
 *
 * ARCHITECTURE ROLE:
 *   Map overlay component mounted inside MapPage.tsx within the react-map-gl <Map>.
 *   Interoperates with ValuationAppealStudioDrawer and ValuationAppealService.
 *
 * KEY ELEMENTS:
 *   - SuburbScanLayer component
 *   - SUBURB_ANOMALY_CLUSTERS GeoJSON dataset
 *   - Source id: suburb-valuation-anomaly-source
 *   - Layers: suburb-anomaly-fill, suburb-anomaly-line, suburb-anomaly-symbol
 *
 * DEPENDENCIES:
 *   - react, react-map-gl/maplibre (Source, Layer)
 *
 * DATA FLOW:
 *   Input:
 *     visible prop (boolean)
 *   Output:
 *     Vector choropleth on MapLibre canvas. No click handler: the
 *     'capewise:open-valuation-appeal' event is dispatched by
 *     ContextualSpatialActionBar, not here. onSelectCluster is accepted for
 *     API compatibility and currently unused.
 *
 * CHANGE NOTES:
 *   - 2026-09-06: Initial Track B implementation per /grill-me specification.
 *   - 2026-11-28 (truth pass): SUBURB_ANOMALY_CLUSTERS is labelled synthetic. The
 *     figures are illustrative — no CoCT roll produced them — and MapPage mounts
 *     this layer with showSuburbScan defaulting to true, so unlabelled values
 *     read as municipal GV2025 findings. Each on-map label now carries a [DEMO]
 *     prefix and "(illustrative)", and every feature carries
 *     provenance: 'synthetic-demo'.
 *   - All coordinates conform strictly to standard EPSG:4326 [longitude, latitude].
 *   - Minimum text size conforms to 11px accessibility threshold.
 *
 * AI AGENT NOTES:
 *   - Do not reproject coordinates offline; MapLibre maps EPSG:4326 to EPSG:3857 on-the-fly.
 *   - Adhere to design system tokens and valid color palettes.
 * ============================================================
 */

import React, { useMemo } from 'react';
import { Source, Layer } from 'react-map-gl/maplibre';
import { MAP_SLOT_IDS } from './mapLayerSlots';
import { useSlotBeforeId } from './useSlotBeforeId';

export interface SuburbAnomalyCluster {
  id: string;
  name: string;
  suburb: string;
  subCouncil: string;
  erfNumber: string;
  percentageChange: number;
  anomalyDensity: number;
  severity: 'critical' | 'high' | 'moderate';
  previousValuation: number;
  currentValuation: number;
  varianceZar: number;
  address: string;
  zoning: string;
  extentM2: number;
  coordinates: [number, number]; // [lng, lat]
  polygonCoords: number[][][]; // [lng, lat][]
}

export const SUBURB_ANOMALY_CLUSTERS: SuburbAnomalyCluster[] = [
  {
    id: 'cluster-camps-bay',
    name: 'Camps Bay Coastal Strip',
    suburb: 'Camps Bay',
    subCouncil: 'Sub-Council 16',
    erfNumber: '1420',
    percentageChange: 54.2,
    anomalyDensity: 0.88,
    severity: 'critical',
    previousValuation: 14500000,
    currentValuation: 22359000,
    varianceZar: 7859000,
    address: '42 Victoria Road, Camps Bay',
    zoning: 'SR1',
    extentM2: 1150,
    coordinates: [18.3785, -33.9515],
    polygonCoords: [[
      [18.3720, -33.9460],
      [18.3840, -33.9460],
      [18.3850, -33.9570],
      [18.3730, -33.9570],
      [18.3720, -33.9460]
    ]]
  },
  {
    id: 'cluster-woodstock',
    name: 'Woodstock Creative Corridor',
    suburb: 'Woodstock',
    subCouncil: 'Sub-Council 16',
    erfNumber: '8912',
    percentageChange: 44.8,
    anomalyDensity: 0.76,
    severity: 'high',
    previousValuation: 3800000,
    currentValuation: 5502400,
    varianceZar: 1702400,
    address: '124 Albert Road, Woodstock',
    zoning: 'MU2',
    extentM2: 680,
    coordinates: [18.4485, -33.9290],
    polygonCoords: [[
      [18.4420, -33.9240],
      [18.4550, -33.9240],
      [18.4560, -33.9340],
      [18.4430, -33.9340],
      [18.4420, -33.9240]
    ]]
  },
  {
    id: 'cluster-century-city',
    name: 'Century City Mixed Corridor',
    suburb: 'Century City',
    subCouncil: 'Sub-Council 3',
    erfNumber: '4012',
    percentageChange: 51.5,
    anomalyDensity: 0.82,
    severity: 'critical',
    previousValuation: 18000000,
    currentValuation: 27270000,
    varianceZar: 9270000,
    address: '15 Century Boulevard, Century City',
    zoning: 'GB1',
    extentM2: 3400,
    coordinates: [18.5120, -33.8920],
    polygonCoords: [[
      [18.5050, -33.8860],
      [18.5190, -33.8860],
      [18.5200, -33.8980],
      [18.5060, -33.8980],
      [18.5050, -33.8860]
    ]]
  },
  {
    id: 'cluster-rondebosch',
    name: 'Rondebosch Academic Belt',
    suburb: 'Rondebosch',
    subCouncil: 'Sub-Council 11',
    erfNumber: '2540',
    percentageChange: 38.6,
    anomalyDensity: 0.64,
    severity: 'moderate',
    previousValuation: 6200000,
    currentValuation: 8593200,
    varianceZar: 2393200,
    address: '88 Main Road, Rondebosch',
    zoning: 'GR2',
    extentM2: 890,
    coordinates: [18.4725, -33.9620],
    polygonCoords: [[
      [18.4650, -33.9560],
      [18.4800, -33.9560],
      [18.4810, -33.9680],
      [18.4660, -33.9680],
      [18.4650, -33.9560]
    ]]
  },
  {
    id: 'cluster-durbanville',
    name: 'Durbanville Hills Wine Belt',
    suburb: 'Durbanville',
    subCouncil: 'Sub-Council 7',
    erfNumber: '6120',
    percentageChange: 46.2,
    anomalyDensity: 0.72,
    severity: 'high',
    previousValuation: 7500000,
    currentValuation: 10965000,
    varianceZar: 3465000,
    address: '14 Vissershok Road, Durbanville Hills',
    zoning: 'SR1',
    extentM2: 1650,
    coordinates: [18.6320, -33.8240],
    polygonCoords: [[
      [18.6220, -33.8160],
      [18.6420, -33.8160],
      [18.6430, -33.8320],
      [18.6230, -33.8320],
      [18.6220, -33.8160]
    ]]
  }
];

interface SuburbScanLayerProps {
  visible?: boolean;
  onSelectCluster?: (cluster: SuburbAnomalyCluster) => void;
}

export const SuburbScanLayer: React.FC<SuburbScanLayerProps> = ({
  visible = true,
  onSelectCluster
}) => {
  const overlayBeforeId = useSlotBeforeId(MAP_SLOT_IDS.OVERLAY);
  const geojsonData = useMemo<GeoJSON.FeatureCollection>(() => {
    return {
      type: 'FeatureCollection',
      features: SUBURB_ANOMALY_CLUSTERS.map(cluster => ({
        type: 'Feature',
        id: cluster.id,
        geometry: {
          type: 'Polygon',
          coordinates: cluster.polygonCoords
        },
        properties: {
          id: cluster.id,
          name: cluster.name,
          suburb: cluster.suburb,
          subCouncil: cluster.subCouncil,
          erfNumber: cluster.erfNumber,
          percentageChange: cluster.percentageChange,
          anomalyDensity: cluster.anomalyDensity,
          severity: cluster.severity,
          previousValuation: cluster.previousValuation,
          currentValuation: cluster.currentValuation,
          varianceZar: cluster.varianceZar,
          address: cluster.address,
          zoning: cluster.zoning,
          extentM2: cluster.extentM2,
          // Every figure in this dataset is illustrative, not a municipal
          // valuation. It is carried into the feature properties so any
          // consumer (popups, the appeal drawer, exports) can tell.
          provenance: 'synthetic-demo',
          lng: cluster.coordinates[0],
          lat: cluster.coordinates[1]
        }
      }))
    };
  }, []);

  if (!visible) return null;

  return (
    <Source id="suburb-valuation-anomaly-source" type="geojson" data={geojsonData}>
      {/* Choropleth Fill Layer */}
      <Layer
        id="suburb-anomaly-fill"
        type="fill"
        beforeId={overlayBeforeId}
        paint={{
          'fill-color': [
            'match',
            ['get', 'severity'],
            'critical', '#e11d48', // rose-600 (Crimson >50% jump)
            'high', '#f97316',     // orange-500 (High 40-50% jump)
            '#f59e0b'              // amber-500 (Moderate 30-40% jump)
          ],
          'fill-opacity': 0.28
        }}
      />

      {/* Polygon Boundary Stroke Layer */}
      <Layer
        id="suburb-anomaly-line"
        type="line"
        beforeId={overlayBeforeId}
        paint={{
          'line-color': [
            'match',
            ['get', 'severity'],
            'critical', '#be123c', // rose-700
            'high', '#ea580c',     // orange-600
            '#d97706'              // amber-600
          ],
          'line-width': 2,
          'line-dasharray': [3, 1]
        }}
      />

      {/* Anomaly Badge Labels */}
      <Layer
        id="suburb-anomaly-symbol"
        type="symbol"
        beforeId={overlayBeforeId}
        layout={{
          // DEMO prefix: SUBURB_ANOMALY_CLUSTERS holds illustrative valuations,
          // and this layer is on by default, so every label self-identifies as
          // synthetic rather than reading as a CoCT GV2025 finding.
          'text-field': ['concat', '[DEMO] ', ['get', 'name'], '\n▲ +', ['to-string', ['get', 'percentageChange']], '% (illustrative)'],
          'text-size': 11,
          'text-font': ['Noto Sans Bold'],
          'text-anchor': 'center',
          'text-justify': 'center',
          'text-allow-overlap': false
        }}
        paint={{
          'text-color': '#ffffff',
          'text-halo-color': '#0f172a',
          'text-halo-width': 2
        }}
      />
    </Source>
  );
};

export default SuburbScanLayer;
