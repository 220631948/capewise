/**
 * ============================================================
 * FILE: src/components/map/AddressPointLayer.tsx
 * PURPOSE:
 *   Renders City of Cape Town street address numbers (ODP_SPLIT_6/layer 1,
 *   866,457 points) as a clustered MapLibre point layer. Points are queried
 *   server-side from the CCT ODP FeatureServer and clustered client-side with
 *   a 60px radius, breaking out into individual points at zoom 14. Clicking
 *   an address point shows its full address in a popup/tooltip.
 *
 * RESPONSIBILITIES:
 *   - Fetch address points from ODP_SPLIT_6/layer 1 via queryCctStreetAddressNumbers
 *   - Build a GeoJSON FeatureCollection of address point features
 *   - Mount a clustered GeoJSON source (clusterRadius=60, clusterMaxZoom=14)
 *   - Render cluster circles (sized by point_count) + unclustered point circles
 *   - Click on unclustered point: show address popup
 *   - Scope-aware: only renders points within the active geographic scope
 *
 * ARCHITECTURE ROLE:
 *   Map overlay mounted from MapPage inside the MapWorkspaceProvider. Tier 3
 *   ODP client query with client-side clustering for performant rendering of
 *   866k+ address points. Interoperates with useGeographicScope for
 *   geographic filtering.
 *
 * KEY ELEMENTS:
 *   - AddressPointLayer component
 *   - ADDRESS_POINT_LAYER_IDS (source + cluster/cluster-count/unclustered layer ids)
 *   - CLUSTER_RADIUS = 60px, CLUSTER_MAX_ZOOM = 14
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (useMap, Source, Layer, type MapMouseEvent)
 *   - ../source_connectors/cctOpenDataClient (queryCctStreetAddressNumbers, type CctAddressRecord)
 *   - ../hooks/useGeographicScope (activeSuburbs, isInScope)
 *
 * DATA FLOW:
 *   Input:
 *     visible, center [lng, lat], radiusM, onAddressClick
 *   Output:
 *     Clustered address points on MapLibre canvas
 *   Events:
 *     map click on unclustered point -> onAddressClick(CctAddressRecord)
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { useMap } from 'react-map-gl/maplibre';
import type { MapMouseEvent } from 'react-map-gl/maplibre';
import { Source, Layer, type LayerProps } from 'react-map-gl/maplibre';
import type { FeatureCollection } from 'geojson';
import { queryCctStreetAddressNumbers, type CctAddressRecord } from '@/source_connectors/cctOpenDataClient';
import { useGeographicScope } from '@/hooks/useGeographicScope';
import { MAP_SLOT_IDS } from './mapLayerSlots';
import { useSlotBeforeId } from './useSlotBeforeId';

export const ADDRESS_POINT_LAYER_IDS = {
  source: 'address-points-source',
  clusters: 'address-points-clusters',
  clusterCount: 'address-points-cluster-count',
  unclustered: 'address-points-unclustered',
} as const;

const CLUSTER_RADIUS = 60; // px
const CLUSTER_MAX_ZOOM = 14;
/** Wait for the viewport to settle before querying (useVectorLayer precedent). */
const QUERY_DEBOUNCE_MS = 500;

export interface AddressPointLayerProps {
  visible: boolean;
  /** Center [lng, lat] for the spatial query. */
  center: [number, number];
  /** Search radius in meters around the center. Default 2000m. */
  radiusM?: number;
  /** Callback when an unclustered address point is clicked. */
  onAddressClick?: (record: CctAddressRecord) => void;
}

const EMPTY_COLLECTION: FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

function addressRecordToFeature(record: CctAddressRecord): GeoJSON.Feature<GeoJSON.Point, Partial<CctAddressRecord>> {
  return {
    type: 'Feature',
    id: String(record.objectId),
    geometry: {
      type: 'Point',
      coordinates: [record.center.lng, record.center.lat],
    },
    properties: {
      objectId: record.objectId,
      adrNo: record.adrNo,
      adrNoPrf: record.adrNoPrf,
      adrNoSfx: record.adrNoSfx,
      strName: record.strName,
      fullAdr: record.fullAdr,
      ofcSbrbName: record.ofcSbrbName,
      luAdrStsKey: record.luAdrStsKey,
      luAdrTypeKey: record.luAdrTypeKey,
      source: record.source,
      retrievedAt: record.retrievedAt,
    },
  };
}

export default function AddressPointLayer({
  visible,
  center,
  radiusM = 2000,
  onAddressClick,
}: AddressPointLayerProps) {
  const mapRef = useMap();
  const overlayBeforeId = useSlotBeforeId(MAP_SLOT_IDS.OVERLAY);
  const [features, setFeatures] = useState<GeoJSON.Feature[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    activeSuburbs,
    isInScope,
  } = useGeographicScope();

  // Fetch address points around the center when visible/center/radius changes.
  // Depend on the two primitives, not the `center` array: MapPage passes a new
  // array literal every render, which re-fired this effect per frame and caused
  // the /api/proxy 429 storm. Settle for QUERY_DEBOUNCE_MS and abort the
  // in-flight query when the viewport moves again.
  const [centerLng, centerLat] = center;
  useEffect(() => {
    if (!visible) {
      setFeatures([]);
      setIsLoading(false);
      setError(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setIsLoading(true);
      setError(null);

      queryCctStreetAddressNumbers(centerLng, centerLat, radiusM, controller.signal)
        .then((records) => {
          if (cancelled) return;
          // Scope filter: only include addresses in the active geographic scope
          // (if scope is empty = citywide, include all)
          const scoped = activeSuburbs.size === 0
            ? records
            : records.filter((r) => r.ofcSbrbName && isInScope(r.ofcSbrbName));
          const fs = scoped.map(addressRecordToFeature);
          setFeatures(fs);
          setIsLoading(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : 'Address point query failed');
          setIsLoading(false);
        });
    }, QUERY_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [visible, centerLng, centerLat, radiusM, activeSuburbs, isInScope]);

  // Hooks must run unconditionally: the early return below would otherwise
  // skip these and change the hook count between renders (React error #310).
  const geojson: FeatureCollection = useMemo(
    () => ({ type: 'FeatureCollection', features }),
    [features]
  );

  // --- Interaction handlers ---
  useEffect(() => {
    const mapInstance = mapRef.current?.getMap();
    if (!mapInstance) return;

    const handleClick = (e: MapMouseEvent) => {
      const features = mapInstance.queryRenderedFeatures(e.point, {
        layers: [ADDRESS_POINT_LAYER_IDS.unclustered],
      });
      if (features.length === 0) return;
      const props = features[0].properties as Partial<CctAddressRecord> & { objectId?: number };
      const objectId = props.objectId;
      if (objectId == null) return;
      const record = features[0].properties as CctAddressRecord;
      onAddressClick?.(record as CctAddressRecord);
    };

    mapInstance.on('click', ADDRESS_POINT_LAYER_IDS.unclustered, handleClick);

    return () => {
      mapInstance.off('click', ADDRESS_POINT_LAYER_IDS.unclustered, handleClick);
    };
  }, [mapRef, onAddressClick]);

  if (!visible || features.length === 0) return null;

  const fillLayer: LayerProps = {
    id: ADDRESS_POINT_LAYER_IDS.clusters,
    type: 'circle',
    source: ADDRESS_POINT_LAYER_IDS.source,
    filter: ['has', 'point_count'],
    paint: {
      'circle-color': [
        'step',
        ['get', 'point_count'],
        '#0e98d9', // primary-500 for small clusters
        100, '#0369a1', // primary-700 for medium
        750, '#014a66', // primary-900 for large
      ],
      'circle-radius': [
        'step',
        ['get', 'point_count'],
        20,
        100, 28,
        750, 36,
      ],
      'circle-stroke-width': 2,
      'circle-stroke-color': '#ffffff',
      'circle-opacity': 0.85,
    },
  };

  const clusterCountLayer: LayerProps = {
    id: ADDRESS_POINT_LAYER_IDS.clusterCount,
    type: 'symbol',
    source: ADDRESS_POINT_LAYER_IDS.source,
    filter: ['has', 'point_count'],
    layout: {
      'text-field': '{point_count_abbreviated}',
      'text-font': ['Noto Sans Bold'],
      'text-size': 12,
      'text-allow-overlap': false,
    },
    paint: {
      'text-color': '#ffffff',
    },
  };

  const unclusteredLayer: LayerProps = {
    id: ADDRESS_POINT_LAYER_IDS.unclustered,
    type: 'circle',
    source: ADDRESS_POINT_LAYER_IDS.source,
    filter: ['!', ['has', 'point_count']],
    paint: {
      'circle-color': '#0e98d9', // primary-500
      'circle-radius': 6,
      'circle-stroke-width': 1,
      'circle-stroke-color': '#ffffff',
      'circle-opacity': 0.9,
    },
  };

  return (
    <Source
      id={ADDRESS_POINT_LAYER_IDS.source}
      type="geojson"
      data={geojson}
      cluster={true}
      clusterRadius={CLUSTER_RADIUS}
      clusterMaxZoom={CLUSTER_MAX_ZOOM}
    >
      <Layer {...fillLayer} beforeId={overlayBeforeId} />
      <Layer {...clusterCountLayer} beforeId={overlayBeforeId} />
      <Layer {...unclusteredLayer} beforeId={overlayBeforeId} />
    </Source>
  );
}
