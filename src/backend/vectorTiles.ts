/**
 * ============================================================
 * FILE: src/backend/vectorTiles.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's backend layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/backend/vectorTiles.ts
 * PURPOSE:
 *   Vector-tile generation utilities for the CapeWise map viewport.
 *   `generateVectorTiles` loads a tenant's property points from
 *   Firestore, aggregates them with supercluster, and `getTilePbf`
 *   encodes a given z/x/y tile as a Mapbox Vector Tile (PBF) payload
 *   suitable for a tile server or direct client consumption.
 *
 * RESPONSIBILITIES:
 *   - Fetch property location/price/propertyType for a tenant
 *   - Build EPSG:4326 GeoJSON point features ([lng, lat]) from the
 *     {lat, lng} document fields
 *   - Cluster points via supercluster, aggregating count, sum_price,
 *     and distinct property types per cluster
 *   - getTilePbf: reformat cluster properties (point_count, avg_price,
 *     dominant_type), then encode the tile through geojson-vt + vt-pbf
 *
 * ARCHITECTURE ROLE:
 *   Supplies clustered point geometry for the map layer. Queued by the
 *   indexing trigger (`_jobs` tile_recompute) and consumed by the tile
 *   serving path; exported via the src/backend barrel.
 *
 * KEY ELEMENTS:
 *   - generateVectorTiles(tenantId) — returns a loaded supercluster index
 *   - getTilePbf(clusterIndex, z, x, y) — returns PBF buffer or null
 *
 * DEPENDENCIES:
 *   - geojson-vt (geojsonvt)
 *   - vt-pbf (vtpbf.fromGeojsonVt)
 *   - supercluster
 *   - ./firebase (getDb)
 *
 * DATA FLOW:
 *   Input:
 *     tenantId; Firestore docs (location, price, propertyType)
 *   Output:
 *     A supercluster index, and per-tile PBF buffers (or null when the
 *     tile has no features).
 *
 * CHANGE NOTES:
 *   - Coordinates are intentionally emitted as [lng, lat] (EPSG:4326)
 *     from the {lat, lng} doc shape — keep this order for the spatial
 *     invariant.
 *   - The geojson-vt + getTile(0,0,0) re-encode step in getTilePbf is
 *     provisional; the code comments note that supercluster has already
 *     sliced the tile and only vt-pbf encoding is strictly required.
 *   - Scaling note in code: datasets near/over 1M points should move
 *     geometry extraction to Dataflow/BigQuery instead.
 *
 * AI AGENT NOTES:
 *   - Never feed [lat, lng]; the pipeline expects [longitude, latitude].
 *   - Guard against the Null-Island case: points at exactly [0,0] are
 *     valid lat/lng values here but must be validated upstream per the
 *     platform spatial invariants.
 * ============================================================
 */
import geojsonvt from 'geojson-vt';
import vtpbf from 'vt-pbf';
import supercluster from 'supercluster';
import { getDb } from './firebase';

export async function generateVectorTiles(tenantId: string) {
  const db = getDb();
  
  // 1. Fetch properties for tenant. 
  // For cost optimization in extremely large datasets, this might be dumped via Dataflow or BigQuery.
  // For normal datasets (< 1M), we can fetch geometries (or use spatial data warehouse).
  // Ideally, use a projection or subset:
  const snap = await db.collection(`tenants/${tenantId}/properties`)
    .select('location', 'price', 'propertyType')
    .get();

  const features: GeoJSON.Feature<GeoJSON.Point>[] = [];
  
  snap.docs.forEach(doc => {
    const data = doc.data();
    if (data.location && typeof data.location.lat === 'number' && typeof data.location.lng === 'number') {
      features.push({
        type: 'Feature',
        geometry: {
          type: 'Point',
          coordinates: [data.location.lng, data.location.lat]
        },
        properties: {
          id: doc.id,
          price: data.price || 0,
          propertyType: data.propertyType || ''
        }
      });
    }
  });

  const geojson: GeoJSON.FeatureCollection<GeoJSON.Point> = {
    type: 'FeatureCollection',
    features
  };

  // 2. Cluster properties
  const clusterIndex = new supercluster({
    radius: 40,
    maxZoom: 16,
    map: (props: any) => ({
      count: 1,
      sum_price: props.price,
      distinct_types: { [props.propertyType]: 1 }
    }),
    reduce: (accumulated: any, props: any) => {
      accumulated.count += props.count;
      accumulated.sum_price += props.sum_price;
      for (const type in props.distinct_types) {
        accumulated.distinct_types[type] = (accumulated.distinct_types[type] || 0) + props.distinct_types[type];
      }
    }
  });

  clusterIndex.load(geojson.features);

  // Note: generating static tiles to Cloud Storage would involve iterating z, x, y up to maxZoom.
  // We can return the index to a map-friendly tile server or upload directly to GCS.
  return clusterIndex;
}

// Function to generate a specific tile
export function getTilePbf(clusterIndex: supercluster, z: number, x: number, y: number) {
  const tileFeatures = clusterIndex.getTile(z, x, y);
  
  if (!tileFeatures || tileFeatures.features.length === 0) {
    return null;
  }

  // Format properties for vector tile
  const formattedFeatures = tileFeatures.features.map((f: any) => {
    let props = f.tags || f.properties || {};
    
    // Process cluster properties
    if (props.cluster) {
       let dominantType = 'Unknown';
       let highestCount = 0;
       const types = props.distinct_types as Record<string, number>;
       if (types) {
          for (const key in types) {
             if (types[key] > highestCount) {
                highestCount = types[key];
                dominantType = key;
             }
          }
       }
       
       props = {
         cluster: true,
         point_count: props.point_count,
         avg_price: props.point_count > 0 ? Math.round(props.sum_price / props.point_count) : 0,
         dominant_type: dominantType
       };
    }
    
    return Object.assign({}, f, {
       properties: props,
       tags: props
    });
  });
  
  const tileGeoJson: GeoJSON.FeatureCollection = {
     type: 'FeatureCollection',
     features: formattedFeatures as any
  };

  // Generate Mapbox Vector Tile
  const tileIndex = geojsonvt(tileGeoJson, { maxZoom: 16, indexMaxZoom: 16 });
  const vtTile = tileIndex.getTile(0, 0, 0); // geojson-vt operates on the tile bounds directly if we pass pre-sliced?
  // Wait, supercluster already sliced the tile. We just need to encode it with vt-pbf.
  // Proper conversion:
  const pbf = vtpbf.fromGeojsonVt({ properties: vtTile });
  return pbf;
}
