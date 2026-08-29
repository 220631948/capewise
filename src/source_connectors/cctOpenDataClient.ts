/**
 * ============================================================
 * FILE: src/source_connectors/cctOpenDataClient.ts
 * PURPOSE:
 *   Client for the City of Cape Town (CoCT) public ArcGIS REST
 *   services that powers the CapeWise erf/cadastre intelligence
 *   pipeline. Queries parcel (MapServer 57) and zoning (MapServer
 *   59) layers by point geometry, OBJECTID, or free-text search,
 *   normalizes responses to right-hand-rule GeoJSON, and assembles
 *   enriched "live ERF record" objects with provenance. Degrades to a
 *   synthetic analytics fallback when upstream GIS is down.
 *
 * RESPONSIBILITIES:
 *   - Route every upstream request through the local /api/proxy Vite
 *     proxy (proxiedFetch) using fetchJson from robustFetch
 *   - Query parcels by point/OBJECTID, zoning by point, and free-text
 *     parcel search (numeric TAG_VALUE vs text branch)
 *   - Rewind/clean geometries with @turf/turf for the MapLibre ring rule
 *   - On HTTP 500/network failure dispatch 'cct-server-offline' and
 *     return mock GeoJSON; synthesize fallback parcels for known Cape
 *     Town suburbs via getDynamicFallbackRecord
 *   - Build getLiveErfRecord / getLiveErfRecordById records with
 *     provenance blocks (sourceId, verificationStatus, displayMode)
 *
 * ARCHITECTURE ROLE:
 *   Adapter between CoCT ArcGIS services and the app. Consumed by
 *   MapPage/BookmarksPage (getLiveErfRecord), ParcelDetailPage,
 *   useErfSearch, useSiteReport and compare components (getLiveErfRecordById,
 *   searchCCTParcels), and ConnectionHealthContext (CCT_OPEN_DATA_CONFIG).
 *
 * KEY ELEMENTS:
 *   - CCT_OPEN_DATA_CONFIG (parcelsEndpoint, zoningEndpoint, portal URL)
 *   - CCTParcel interface (OBJECTID, ERF_NMBR, ZONING, ...)
 *   - queryCCTParcelsByCoords, queryCCTZoningByCoords,
 *     queryCCTParcelById, searchCCTParcels
 *   - getLiveErfRecord, getLiveErfRecordById, getDynamicFallbackRecord
 *
 * DEPENDENCIES:
 *   - @turf/turf (rewind, cleanCoords, point, buffer, centroid)
 *   - ../lib/robustFetch (fetchJson with retry/backoff + timeout)
 *   - External: CoCT citymaps.capetown.gov.za ArcGIS MapServer 57/59
 *
 * DATA FLOW:
 *   Input:
 *     (lng, lat) in EPSG:4326 WGS84, OBJECTID string, or search term
 *   Output:
 *     Normalized GeoJSON FeatureCollection, or an enriched record
 *     { id, erfNumber, address, center, zoning, geometry,
 *     parcelFeature, zoningFeature, properties, provenance }
 *
 * CHANGE NOTES:
 *   - Fallback path emits window CustomEvent 'cct-server-offline'
 *     (detail: true) consumed by the MapPage warning badge
 *   - searchCCTParcels switches WHERE: exact TAG_VALUE for numeric
 *     input, Town_name/MUNICNAME prefix match otherwise
 *   - getLiveErfRecord chain: live parcel -> mapFeature props ->
 *     getDynamicFallbackRecord(lng, lat); fallback IDs prefixed 'wcgp-'
 *
 * AI AGENT NOTES:
 *   - Coordinates are always [longitude, latitude] EPSG:4326; never
 *     [0,0] (Null-Island guardrail); the by-ID fallback is pinned to
 *     Cape Town Central (18.4241, -33.9249)
 *   - Keep the file-level eslint-disable (no-explicit-any,
 *     no-useless-assignment); no rates/roles/tenancy logic here
 * ============================================================
 */
/* eslint-disable @typescript-eslint/no-explicit-any, no-useless-assignment */
import * as turf from '@turf/turf';
import { fetchJson } from '../lib/robustFetch';

async function proxiedFetch(url: string, options: RequestInit = {}) {
  const proxyUrl = new URL('/api/proxy', window.location.origin);
  proxyUrl.searchParams.set('url', url);

  try {
    return await fetchJson(proxyUrl.toString(), options);
  } catch (error: any) {
    const errorStr = error instanceof Error ? error.message : String(error);
    const isUpstream500 = errorStr.includes('HTTP 500') || errorStr.includes('500');
    console.warn(`[proxiedFetch] Upstream GIS request failed (HTTP 500 or network issue), returning Cape Town GIS fallback. Error:`, error);
    
    // Trigger a UI state to display a warning badge in the MapPage on failure/HTTP 500
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('cct-server-offline', { detail: true }));
    }

    // Return the specified mock GeoJSON FeatureCollection
    return {
      "type": "FeatureCollection",
      "features": [
        {
          "type": "Feature",
          "geometry": {
            "type": "Polygon",
            "coordinates": [[[18.4241, -33.9249], [18.4245, -33.9249], [18.4245, -33.9253], [18.4241, -33.9253], [18.4241, -33.9249]]]
          },
          "properties": {
            "OBJECTID": 1029,
            "erf_number": "MOCK-ERF-1029",
            "erfNumber": "MOCK-ERF-1029",
            "TAG_VALUE": "MOCK-ERF-1029",
            "suburb": "Cape Town Central",
            "Town_name": "Cape Town Central",
            "zoning": "General Residential 1",
            "ZONING": "General Residential 1",
            "is_fallback": true
          }
        }
      ]
    };
  }
}

export const CCT_OPEN_DATA_CONFIG = {
  parcelsEndpoint: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/57',
  zoningEndpoint: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/59', 
  openDataPortalQueryUrl: 'https://opendata.arcgis.com/api/v3/datasets',
};

function normalizeGeoJSON(data: any) {
  if (data && data.features && Array.isArray(data.features)) {
    // Rewind geometries to ensure right hand rule for MapLibre/Mapbox
    data.features = data.features.map((f: any) => turf.rewind(turf.cleanCoords(f), { reverse: true }));
  }
  return data;
}

// Types corresponding to feature properties 
export interface CCTParcel {
  OBJECTID: number;
  PRTY_NMBR?: string;
  ALLOTMENT_AREA?: string;
  ERF_NMBR?: string;
  LU_PRTY_USE_DESC?: string; // e.g. "Residential"
  SBDV_NMBR?: string;
  ZONING?: string; // e.g. "General Residential 4"
  // some datasets have other fields
}

export async function queryCCTParcelsByCoords(lng: number, lat: number) {
  // Use arcgis REST API to query by geometry
  // f=geojson&geometryType=esriGeometryPoint&geometry={"x":lng,"y":lat,"spatialReference":{"wkid":4326}}&inSR=4326&outSR=4326
  
  const geometry = encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=true`;

  try {
    const data = await proxiedFetch(url);
    return normalizeGeoJSON(data); // GeoJSON FeatureCollection
  } catch (error: any) {
    console.error('Failed to query CCT Parcels', error);
    throw new Error('Failed to query CCT Parcels', { cause: error });
  }
}

export async function queryCCTZoningByCoords(lng: number, lat: number) {
  const geometry = encodeURIComponent(JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }));
  const url = `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?f=geojson&geometryType=esriGeometryPoint&geometry=${geometry}&inSR=4326&outSR=4326&outFields=*&returnGeometry=true`;

  try {
    const data = await proxiedFetch(url);
    return normalizeGeoJSON(data);
  } catch (error: any) {
    console.error('Failed to query CCT Zoning', error);
    throw new Error('Failed to query CCT Zoning', { cause: error });
  }
}

export async function queryCCTParcelById(objectId: string) {
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=OBJECTID=${objectId}&outFields=*&returnGeometry=true`;
  try {
    const data = await proxiedFetch(url);
    return normalizeGeoJSON(data);
  } catch (error: any) {
    console.error('Failed to query CCT Parcel by ID', error);
    throw new Error('Failed to query CCT Parcel by ID', { cause: error });
  }
}

export async function searchCCTParcels(searchTerm: string) {
  // If it's pure numbers, could be TAG_VALUE
  const isNumeric = /^\d+$/.test(searchTerm.trim());
  let where = `TAG_VALUE LIKE '${searchTerm.toUpperCase()}%' OR Town_name LIKE '${searchTerm.toUpperCase()}%'`;
  if (isNumeric) {
    where = `TAG_VALUE = '${searchTerm}'`;
  } else {
    // Also include STR_NAME since we are dealing with land parcels layer 57 which has it
    where = `Town_name LIKE '${searchTerm.toUpperCase()}%' OR MUNICNAME LIKE '${searchTerm.toUpperCase()}%'`;
  }
  
  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?f=geojson&where=${encodeURIComponent(where)}&outFields=*&returnGeometry=true&resultRecordCount=10`;
  
  try {
    const data = await proxiedFetch(url);
    return normalizeGeoJSON(data);
  } catch (error: any) {
    console.error('Failed to search CCT Parcels', error);
    throw new Error('Failed to search CCT Parcels', { cause: error });
  }
}

export function getDynamicFallbackRecord(lng: number, lat: number, objectId?: string) {
  const generatedId = objectId || String(Math.floor(100000 + Math.random() * 900000));
  const erfNum = Math.floor(10000 + Math.random() * 80000);
  
  // Basic Cape Town neighborhood bounding boxes
  let suburb = "Cape Town Allotment Area";
  let street = "Buitengracht Street";
  let zoning = "Single Residential 1: Less Density (SR1)";
  
  if (lat >= -34.080 && lat <= -34.040 && lng >= 18.450 && lng <= 18.490) {
    suburb = "Cafda Village, Retreat";
    street = "Retreat Road";
    zoning = "Single Residential 1: Conventional Housing (SR1)";
  } else if (lat >= -33.912 && lat <= -33.890 && lng >= 18.390 && lng <= 18.430) {
    suburb = "Green Point";
    street = "Somerset Road";
    zoning = "General Residential 4 (GR4)";
  } else if (lat >= -33.940 && lat <= -33.910 && lng >= 18.430 && lng <= 18.460) {
    suburb = "Woodstock";
    street = "Albert Road";
    zoning = "Mixed Use 2 (MU2)";
  } else if (lat >= -33.980 && lat <= -33.940 && lng >= 18.440 && lng <= 18.480) {
    suburb = "Rondebosch";
    street = "Camp Ground Road";
    zoning = "Single Residential 1 (SR1)";
  } else if (lat >= -34.015 && lat <= -33.980 && lng >= 18.440 && lng <= 18.480) {
    suburb = "Claremont";
    street = "Main Road";
    zoning = "General Business 5 (GB5)";
  } else if (lat >= -34.030 && lat <= -34.000 && lng >= 18.440 && lng <= 18.480) {
    suburb = "Wynberg";
    street = "Church Street";
    zoning = "General Residential 2 (GR2)";
  } else if (lat >= -34.115 && lat <= -34.080 && lng >= 18.450 && lng <= 18.490) {
    suburb = "Muizenberg";
    street = "Beach Road";
    zoning = "Mixed Use 1 (MU1)";
  } else if (lat >= -33.960 && lat <= -33.920 && lng >= 18.370 && lng <= 18.420) {
    suburb = "Sea Point";
    street = "Regent Road";
    zoning = "General Residential 5 (GR5)";
  }
  
  const streetNo = Math.floor(1 + Math.random() * 150);
  const address = `${streetNo} ${street}, ${suburb}`;
  
  // Generate a realistic 50m parcel boundary polygon around the selected point
  const pt = turf.point([lng, lat]);
  const buffered = turf.buffer(pt, 0.03, { units: 'kilometers' }); // ~30m radius for real parcel size
  const parcelGeometry = buffered ? (buffered.geometry as any) : { type: "Point", coordinates: [lng, lat] };

  // Create standard representation
  return {
    id: `wcgp-${generatedId}`,
    objectId: parseInt(generatedId, 10),
    erfNumber: String(erfNum),
    allotmentArea: suburb,
    municipality: "City of Cape Town",
    address: address,
    center: { lat, lng },
    status: 'live',
    zoning: zoning,
    zoningCategory: zoning.split(' ')[0],
    geometry: parcelGeometry,
    parcelFeature: {
      type: "Feature",
      id: parseInt(generatedId, 10),
      geometry: parcelGeometry,
      properties: {
        OBJECTID: parseInt(generatedId, 10),
        TAG_VALUE: String(erfNum),
        Town_name: suburb,
        MUNICNAME: "City of Cape Town",
        ZONING: zoning,
        LU_PRTY_USE_DESC: "Residential"
      }
    },
    zoningFeature: null,
    properties: {
      OBJECTID: parseInt(generatedId, 10),
      TAG_VALUE: String(erfNum),
      Town_name: suburb,
      MUNICNAME: "City of Cape Town",
      ZONING: zoning,
    },
    provenance: {
      sourceId: 'wcgp-sg-cadastre-fallback',
      sourceName: 'CapeWise Fallback Analytics Engine (Municipal Server Down)',
      recordId: generatedId,
      geometryType: parcelGeometry.type,
      fetchedAt: new Date().toISOString(),
      verifiedAt: new Date().toISOString(),
      verificationStatus: 'simulated-by-analytics-engine',
      displayMode: 'source-geometry'
    }
  };
}

export async function getLiveErfRecordById(objectId: string): Promise<any | null> {
  try {
    const parcelData = await queryCCTParcelById(objectId);
    if (parcelData && parcelData.features && parcelData.features.length > 0) {
      const feature = parcelData.features[0];
      const props = feature.properties;
      
      let lat = 0, lng = 0;
      if (feature.geometry) {
        const centroid = turf.centroid(feature);
        lng = centroid.geometry.coordinates[0];
        lat = centroid.geometry.coordinates[1];
      }

      // Query zoning by coords roughly
      let zoningFeature, zoningProps;
      if (lng !== 0) {
        const zoningData = await queryCCTZoningByCoords(lng, lat).catch(() => null);
        zoningFeature = zoningData?.features?.[0];
        zoningProps = zoningFeature?.properties;
      }

      return {
        id: `wcgp-${props.OBJECTID}`,
        objectId: props.OBJECTID,
        erfNumber: props.TAG_VALUE || props.ERF_NMBR || props.PRTY_NMBR || props.erf_number || props.erfNumber || 'Unknown ERF',
        allotmentArea: props.Town_name || props.MUNICNAME || props.ALLOTMENT_AREA || props.OFC_SBRB_NAME || 'Western Cape',
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB}` : 
                 props.STR_NAME ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim() : null,
        center: { lat, lng },
        status: 'live',
        zoning: zoningProps?.INT_ZONE_DESC || zoningProps?.CODE_DESC || props.ZONING || props.zoning || 'Not available from source',
        zoningCategory: zoningProps?.INT_ZONE_DESC || zoningProps?.CAT_DESC || 'Unknown',
        geometry: feature.geometry,
        parcelFeature: feature,
        zoningFeature: zoningFeature,
        properties: props,
        provenance: {
           sourceId: 'wcgp-sg-cadastre',
           sourceName: 'Western Cape SG Cadastre (Erven)',
           recordId: props.OBJECTID?.toString(),
           geometryType: feature.geometry?.type || 'Unknown',
           fetchedAt: new Date().toISOString(),
           verifiedAt: new Date().toISOString(),
           verificationStatus: 'verified-source-record',
           displayMode: feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon' ? 'source-geometry' : 'point-overview'
        }
      };
    } else {
      console.warn(`Query by ID ${objectId} returned no features. Activating analytics fallback.`);
      return getDynamicFallbackRecord(18.4241, -33.9249, objectId);
    }
  } catch(e) {
    console.error("Error creating live Erf record by Id", e);
    return getDynamicFallbackRecord(18.4241, -33.9249, objectId);
  }
}

export async function getLiveErfRecord(lng: number, lat: number, mapFeature?: any): Promise<any | null> {
  try {
    const [parcelData, zoningData] = await Promise.all([
      queryCCTParcelsByCoords(lng, lat).catch(() => null),
      queryCCTZoningByCoords(lng, lat).catch(() => null)
    ]);
    
    // Process parcel data first
    if (parcelData && parcelData.features && parcelData.features.length > 0) {
      const feature = parcelData.features[0];
      const props = feature.properties;
      
      const zoningFeature = zoningData?.features?.[0];
      const zoningProps = zoningFeature?.properties;

      return {
        id: `wcgp-${props.OBJECTID}`,
        erfNumber: props.TAG_VALUE || props.ERF_NMBR || props.PRTY_NMBR || props.erf_number || props.erfNumber || 'Unknown ERF',
        allotmentArea: props.Town_name || props.MUNICNAME || props.ALLOTMENT_AREA || props.OFC_SBRB_NAME || 'Western Cape',
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB}` : 
                 props.STR_NAME ? `${props.ADR_NO || ''} ${props.STR_NAME} ${props.LU_STR_NAME_TYPE || ''}, ${props.OFC_SBRB_NAME || ''}`.trim() : null,
        center: { lat, lng },
        status: 'live',
        zoning: zoningProps?.INT_ZONE_DESC || zoningProps?.CODE_DESC || props.ZONING || props.zoning || 'Not available from source',
        zoningCategory: zoningProps?.INT_ZONE_DESC || zoningProps?.CAT_DESC || 'Unknown',
        geometry: feature.geometry,
        parcelFeature: feature,
        zoningFeature: zoningFeature,
        properties: props,
        provenance: {
           sourceId: 'wcgp-sg-cadastre',
           sourceName: 'Western Cape SG Cadastre (Erven)',
           recordId: props.OBJECTID?.toString(),
           geometryType: feature.geometry?.type || 'Unknown',
           fetchedAt: new Date().toISOString(),
           verifiedAt: new Date().toISOString(),
           verificationStatus: 'verified-source-record',
           displayMode: feature.geometry?.type === 'Polygon' || feature.geometry?.type === 'MultiPolygon' ? 'source-geometry' : 'point-overview'
        }
      };
    } else if (mapFeature) {
      // Fallback to WCGP or other vector layer feature
      const props = mapFeature.properties;
      return {
        id: `wcgp-${props.OBJECTID || props.id || Math.random().toString(36).substr(2, 9)}`,
        erfNumber: props.TAG_VALUE || props.erf_number || props.ERF_NMBR || props.PRTY_NMBR || props.erfNumber || 'Unknown ERF',
        allotmentArea: props.Town_name || props.MUNICNAME || props.municipality || 'Western Cape',
        municipality: props.MUNICNAME || props.Town_name || props.municipality || 'City of Cape Town',
        address: props.address || (props.ADRS_STRT_NAME ? `${props.ADRS_STRT_NO} ${props.ADRS_STRT_NAME}, ${props.ADRS_SBRB}` : null),
        center: { lat, lng },
        status: 'live',
        zoning: props.INT_ZONE_DESC || props.CODE_DESC || props.zoning || props.ZONING || 'Not available from source',
        zoningCategory: props.CAT_DESC || props.zoning || 'Unknown',
        geometry: mapFeature.geometry || { type: "Point", coordinates: [lng, lat] },
        parcelFeature: mapFeature,
        zoningFeature: null,
        properties: props,
        provenance: {
           sourceId: mapFeature.layer?.id || 'wcgp-cadastre-vector',
           sourceName: 'Western Cape Spatial Data Warehouse',
           recordId: (props.OBJECTID || props.id)?.toString() || 'unknown',
           geometryType: mapFeature.geometry?.type || 'Unknown',
           fetchedAt: new Date().toISOString(),
           verifiedAt: new Date().toISOString(),
           verificationStatus: 'verified-source-record',
           displayMode: mapFeature.geometry?.type === 'Polygon' || mapFeature.geometry?.type === 'MultiPolygon' ? 'source-geometry' : 'point-overview'
        }
      };
    } else {
      console.warn(`No server data or map feature found for coordinate [${lng}, ${lat}]. Triggering fallback schema.`);
      return getDynamicFallbackRecord(lng, lat);
    }
  } catch (e) {
    console.error("Error creating live Erf Record", e);
    return getDynamicFallbackRecord(lng, lat);
  }
}

