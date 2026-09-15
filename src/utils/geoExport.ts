/**
 * ============================================================
 * FILE: src/utils/geoExport.ts
 * PURPOSE:
 *   Converts nested GeoJSON features into tabular CSV and KML export strings for
 *   use in industrial CAD/GIS software or spreadsheet editors like Excel.
 *
 * RESPONSIBILITIES:
 *   - Flatten GeoJSON FeatureCollections into CSV with computed lat/lng and property columns
 *   - Serialize points, lines, polygons, and multipolygons into KML Placemarks
 *
 * ARCHITECTURE ROLE:
 *   Client-side export utility for property boundaries and drawings.
 *
 * KEY ELEMENTS:
 *   - convertGeoJsonToCsv()
 *   - convertGeoJsonToKml()
 *
 * DEPENDENCIES:
 *   - None external (pure string building)
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON object (FeatureCollection or single Feature)
 *   Output:
 *     CSV string or KML XML string
 *
 * CHANGE NOTES:
 *   - CSV lat/lng for polygons use the first ring's first coordinate (approximate).
 *   - CSV string values are double-quoted with escaped quotes.
 *
 * AI AGENT NOTES:
 *   - KML feature naming prefers properties.title / erfNumber / name, then feature id.
 * ============================================================
 */
export function convertGeoJsonToCsv(geojson: any): string {
  if (!geojson || !geojson.features || geojson.features.length === 0) {
    return 'id,latitude,longitude,properties\n';
  }
  
  const features = geojson.features;
  
  // Collect all unique property keys
  const propKeysSet = new Set<string>();
  features.forEach((f: any) => {
    if (f.properties) {
      Object.keys(f.properties).forEach(k => propKeysSet.add(k));
    }
  });
  const propKeys = Array.from(propKeysSet);
  
  // Headers: id, latitude, longitude, and then the property keys
  const headers = ['id', 'latitude', 'longitude', ...propKeys];
  
  const rows = features.map((f: any) => {
    let lat = '';
    let lng = '';
    
    if (f.geometry) {
      if (f.geometry.type === 'Point') {
        lng = String(f.geometry.coordinates[0]);
        lat = String(f.geometry.coordinates[1]);
      } else if (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') {
        // Compute approximate centroid from first ring coord boundary for CSV plotting
        try {
          const coords = f.geometry.type === 'Polygon' 
            ? f.geometry.coordinates[0][0]
            : f.geometry.coordinates[0][0][0];
          if (coords) {
            lng = String(coords[0]);
            lat = String(coords[1]);
          }
        } catch (e) {
          // ignore centroid fallback
        }
      } else if (f.geometry.type === 'LineString') {
        try {
          const coords = f.geometry.coordinates[0];
          if (coords) {
            lng = String(coords[0]);
            lat = String(coords[1]);
          }
        } catch (e) {
          // ignore
        }
      }
    }
    
    const rowValues = [
      f.id || f.properties?.id || f.properties?.OBJECTID || '',
      lat,
      lng,
      ...propKeys.map(k => {
        const val = f.properties?.[k];
        if (val === undefined || val === null) return '';
        if (typeof val === 'object') return `"${JSON.stringify(val).replace(/"/g, '""')}"`;
        return `"${String(val).replace(/"/g, '""')}"`;
      })
    ];
    
    return rowValues.join(',');
  });
  
  return [headers.join(','), ...rows].join('\n');
}

export function convertGeoJsonToKml(geojson: any): string {
  const timestamp = new Date().toISOString();
  let kml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  kml += `<kml xmlns="http://www.opengis.net/kml/2.2">\n`;
  kml += `  <Document>\n`;
  kml += `    <name>CapeWise Exported Property Boundaries</name>\n`;
  kml += `    <description>Exported boundaries, spatial intelligence, and drawings from CapeWise Urban Property Intelligence GIS (Cape Town EPSG:4326/UTM 34S) - Exported ${timestamp}</description>\n`;
  kml += `    <ExtendedData>\n`;
  kml += `      <Data name="SpatialReference"><value>EPSG:4326 (WGS84) / UTM Zone 34S</value></Data>\n`;
  kml += `      <Data name="SourcePlatform"><value>CapeWise Urban Property Intelligence</value></Data>\n`;
  kml += `      <Data name="ExportTimestamp"><value>${timestamp}</value></Data>\n`;
  kml += `    </ExtendedData>\n`;

  const features = geojson?.features || (geojson ? [geojson] : []);

  features.forEach((f: any, idx: number) => {
    const name = f.properties?.title || f.properties?.erfNumber || f.properties?.name || f.id || `Feature_${idx + 1}`;
    const desc = Object.entries(f.properties || {})
      .map(([k, v]) => `<b>${k}:</b> ${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join('<br/>');

    kml += `    <Placemark>\n`;
    kml += `      <name>${name}</name>\n`;
    kml += `      <description><![CDATA[${desc}]]></description>\n`;

    if (f.geometry) {
      const type = f.geometry.type;
      const coords = f.geometry.coordinates;

      if (type === 'Point') {
        kml += `      <Point>\n`;
        kml += `        <coordinates>${coords[0]},${coords[1]},0</coordinates>\n`;
        kml += `      </Point>\n`;
      } else if (type === 'LineString') {
        kml += `      <LineString>\n`;
        kml += `        <tessellate>1</tessellate>\n`;
        kml += `        <coordinates>\n`;
        coords.forEach((coord: number[]) => {
          kml += `          ${coord[0]},${coord[1]},0\n`;
        });
        kml += `        </coordinates>\n`;
        kml += `      </LineString>\n`;
      } else if (type === 'Polygon') {
        kml += `      <Polygon>\n`;
        kml += `        <outerBoundaryIs>\n`;
        kml += `          <LinearRing>\n`;
        kml += `            <coordinates>\n`;
        coords[0].forEach((coord: number[]) => {
          kml += `              ${coord[0]},${coord[1]},0\n`;
        });
        kml += `            </coordinates>\n`;
        kml += `          </LinearRing>\n`;
        kml += `        </outerBoundaryIs>\n`;
        kml += `      </Polygon>\n`;
      } else if (type === 'MultiPolygon') {
        kml += `      <MultiGeometry>\n`;
        coords.forEach((polygonCoords: any) => {
          kml += `        <Polygon>\n`;
          kml += `          <outerBoundaryIs>\n`;
          kml += `            <LinearRing>\n`;
          kml += `              <coordinates>\n`;
          polygonCoords[0].forEach((coord: number[]) => {
            kml += `                ${coord[0]},${coord[1]},0\n`;
          });
          kml += `              </coordinates>\n`;
          kml += `            </LinearRing>\n`;
          kml += `          </outerBoundaryIs>\n`;
          kml += `        </Polygon>\n`;
        });
        kml += `      </MultiGeometry>\n`;
      }
    }
    kml += `    </Placemark>\n`;
  });

  kml += `  </Document>\n`;
  kml += `</kml>\n`;
  return kml;
}

