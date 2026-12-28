"""
============================================================
FILE: scripts/field/package_survey_pilot.py
PURPOSE:
  Extracts 10 candidate cadastral parcels from provincial seed,
  creates standard OGC GeoPackage with cadastral, inspection, and photo
  layers, generates QGIS 3.34 / QField project file with conditional
  value maps, and bundles pilot survey package with cryptographic manifest.

RESPONSIBILITIES:
  - Extract 10 candidate parcels from src/data/wcg_provincial_cadastre_seed.json
  - Create OGC GeoPackage (survey_data.gpkg) using GDAL/OGR in EPSG:4326
  - Generate QGIS 3.34 XML project (capewise_pilot.qgs) with relative paths
  - Configure QFieldSync offline editing actions and 1080p photo capture
  - Generate manifest.json with SHA-256 integrity hash and surveyor identity
  - Package distributable ZIP archive for mobile QField testing

DATA FLOW:
  Input: src/data/wcg_provincial_cadastre_seed.json
  Output: dist/field_pilot/ (survey_data.gpkg, capewise_pilot.qgs, manifest.json, DCIM/)
          dist/field_pilot_retreat.zip

AI AGENT NOTES:
  - Invariant: EPSG:4326 traditional GIS order [longitude, latitude].
  - Invariant: No hardcoded secrets or API keys in mobile package.
============================================================
"""

import os
import sys
import json
import uuid
import hashlib
import zipfile
import datetime
from osgeo import ogr, osr, gdal

# Enable exceptions in GDAL
gdal.UseExceptions()

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SEED_FILE = os.path.join(ROOT_DIR, "src", "data", "wcg_provincial_cadastre_seed.json")
OUTPUT_DIR = os.path.join(ROOT_DIR, "dist", "field_pilot")
ZIP_OUTPUT = os.path.join(ROOT_DIR, "dist", "field_pilot_retreat.zip")

TENANT_ID = "tenant_capewise_demo"
SURVEYOR_USER_ID = "user_surveyor_001"
PACKAGE_UUID = str(uuid.uuid4())

def _generate_synthetic_pilot_parcels(count=10):
    """Generate deterministic synthetic EPSG:4326 Retreat pilot parcels when no local seed is present."""
    features = []
    base_lon = 18.4620
    base_lat = -34.0600
    step = 0.0005
    for idx in range(count):
        lon0 = base_lon + (idx % 5) * step
        lat0 = base_lat - (idx // 5) * step
        lon1 = lon0 + 0.00035
        lat1 = lat0 - 0.00035
        erf_no = str(93000 + idx + 1)
        features.append({
            "type": "Feature",
            "properties": {
                "PRCL_KEY": f"SYNTHETIC_RET_{idx + 1:04d}",
                "ERF_NO": erf_no,
                "TAG_VALUE": erf_no,
                "AREA_M2": 450.0,
                "CSG_link": "",
                "PROVENANCE": "SYNTHETIC_PILOT_FALLBACK",
            },
            "geometry": {
                "type": "Polygon",
                "coordinates": [[
                    [lon0, lat0],
                    [lon1, lat0],
                    [lon1, lat1],
                    [lon0, lat1],
                    [lon0, lat0],
                ]],
            },
        })
    return features


def extract_pilot_parcels(count=10):
    """Extract first N features from WCG provincial cadastre seed, or fall back to synthetic parcels."""
    if not os.path.exists(SEED_FILE):
        print(
            f"[PACKAGE] Local seed file not found at {SEED_FILE} (DATA-028 unverified seed quarantined); "
            f"falling back to {count} synthetic pilot parcels."
        )
        return _generate_synthetic_pilot_parcels(count)
    with open(SEED_FILE, "r", encoding="utf-8") as f:
        data = json.load(f)
    features = data.get("features", [])[:count]
    print(f"[PACKAGE] Extracted {len(features)} parcels from {SEED_FILE}")
    return features

def create_geopackage(gpkg_path, features):
    """Create OGC GeoPackage with cadastre, inspections, and photo layers."""
    if os.path.exists(gpkg_path):
        os.remove(gpkg_path)

    driver = ogr.GetDriverByName("GPKG")
    ds = driver.CreateDataSource(gpkg_path)

    # Traditional GIS order [lon, lat] in EPSG:4326
    srs = osr.SpatialReference()
    srs.ImportFromEPSG(4326)
    srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)

    # -------------------------------------------------------------
    # 1. Cadastral Parcels Layer (Read-Only Polygon)
    # -------------------------------------------------------------
    parcels_layer = ds.CreateLayer("cadastral_parcels", srs, ogr.wkbPolygon)
    parcels_layer.CreateField(ogr.FieldDefn("parcel_id", ogr.OFTString))
    parcels_layer.CreateField(ogr.FieldDefn("erf_number", ogr.OFTString))
    parcels_layer.CreateField(ogr.FieldDefn("suburb", ogr.OFTString))
    parcels_layer.CreateField(ogr.FieldDefn("zoning_code", ogr.OFTString))
    parcels_layer.CreateField(ogr.FieldDefn("address", ogr.OFTString))
    parcels_layer.CreateField(ogr.FieldDefn("area_m2", ogr.OFTReal))
    parcels_layer.CreateField(ogr.FieldDefn("csg_link", ogr.OFTString))
    parcels_layer.CreateField(ogr.FieldDefn("provenance", ogr.OFTString))

    layer_defn = parcels_layer.GetLayerDefn()
    parcel_ids = []

    for feat_json in features:
        props = feat_json.get("properties", {})
        geom_json = feat_json.get("geometry", {})
        
        prcl_key = props.get("PRCL_KEY") or f"PRCL_{uuid.uuid4().hex[:12]}"
        erf_no = props.get("ERF_NO") or props.get("TAG_VALUE") or "Unknown"
        area = float(props.get("AREA_M2") or props.get("GEOM_AREA") or 0.0)
        csg = props.get("CSG_link") or ""
        prov = props.get("PROVENANCE") or "WCG_SURVEYOR_GENERAL_LIVE"
        
        parcel_ids.append(prcl_key)

        feat = ogr.Feature(layer_defn)
        feat.SetField("parcel_id", prcl_key)
        feat.SetField("erf_number", erf_no)
        feat.SetField("suburb", "Retreat / Cafda Village")
        feat.SetField("zoning_code", "SR1") # Single Residential 1
        feat.SetField("address", f"Erf {erf_no}, Retreat, Cape Town")
        feat.SetField("area_m2", area)
        feat.SetField("csg_link", csg)
        feat.SetField("provenance", prov)

        # Convert GeoJSON geometry to OGR geometry
        geom = ogr.CreateGeometryFromJson(json.dumps(geom_json))
        if geom:
            # Flatten to 2D polygon if necessary
            geom.FlattenTo2D()
            feat.SetGeometry(geom)
            parcels_layer.CreateFeature(feat)

    print(f"[PACKAGE] Written {len(parcel_ids)} cadastral features to GPKG.")

    # -------------------------------------------------------------
    # 2. Field Inspections Layer (Point, Editable in QField)
    # -------------------------------------------------------------
    inspections_layer = ds.CreateLayer("field_inspections", srs, ogr.wkbPoint)
    inspections_layer.CreateField(ogr.FieldDefn("id", ogr.OFTString)) # UUID v4 PK
    inspections_layer.CreateField(ogr.FieldDefn("parcel_id", ogr.OFTString)) # FK
    inspections_layer.CreateField(ogr.FieldDefn("tenant_id", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("surveyor_user_id", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("access_status", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("blockage_reason", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("building_condition", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("observed_land_use", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("gnss_accuracy_m", ogr.OFTReal))
    inspections_layer.CreateField(ogr.FieldDefn("survey_timestamp", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("notes", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("qa_status", ogr.OFTString))
    inspections_layer.CreateField(ogr.FieldDefn("qa_notes", ogr.OFTString))

    # -------------------------------------------------------------
    # 3. Inspection Photos Table (Child 1:N Table)
    # -------------------------------------------------------------
    photos_layer = ds.CreateLayer("inspection_photos", None, ogr.wkbNone)
    photos_layer.CreateField(ogr.FieldDefn("id", ogr.OFTString)) # UUID v4 PK
    photos_layer.CreateField(ogr.FieldDefn("inspection_id", ogr.OFTString)) # FK to inspections.id
    photos_layer.CreateField(ogr.FieldDefn("file_path", ogr.OFTString))
    photos_layer.CreateField(ogr.FieldDefn("caption", ogr.OFTString))
    photos_layer.CreateField(ogr.FieldDefn("compass_heading_deg", ogr.OFTReal))
    photos_layer.CreateField(ogr.FieldDefn("photo_timestamp", ogr.OFTString))
    photos_layer.CreateField(ogr.FieldDefn("sha256_hash", ogr.OFTString))

    # Flush to disk
    ds = None
    print(f"[PACKAGE] Successfully created GeoPackage at {gpkg_path}")
    return parcel_ids

def generate_qgis_project(project_path, gpkg_relative_name="survey_data.gpkg"):
    """Generate QGIS 3.34 XML project file configured for QField offline surveys."""
    
    qgs_content = f"""<!DOCTYPE qgis PUBLIC 'http://mrcc.com/qgis.dtd' 'SYSTEM'>
<qgis projectname="CapeWise Field Pilot (Retreat)" version="3.34.0-Prizren">
  <homePath path="."/>
  <title>CapeWise Field Survey Pilot</title>
  <autotransactors active="1"/>
  <mapcanvas name="theMapCanvas">
    <units>degrees</units>
    <extent>
      <xmin>18.35</xmin>
      <ymin>-34.12</ymin>
      <xmax>18.39</xmax>
      <ymax>-34.09</ymax>
    </extent>
    <rotation>0</rotation>
    <destinationsrs>
      <spatialrefsys>
        <wkt>GEOGCRS["WGS 84",ENSEMBLE["World Geodetic System 1984 ensemble",MEMBER["World Geodetic System 1984 (Transit)"],MEMBER["World Geodetic System 1984 (G730)"],MEMBER["World Geodetic System 1984 (G873)"],MEMBER["World Geodetic System 1984 (G1150)"],MEMBER["World Geodetic System 1984 (G1674)"],MEMBER["World Geodetic System 1984 (G1762)"],MEMBER["World Geodetic System 1984 (G2139)"],MEMBER["World Geodetic System 1984 (G2296)"],ELLIPSOID["WGS 84",6378137,298.257223563,LENGTHUNIT["metre",1]],ENSEMBLEACCURACY[2.0]],PRIMEM["Greenwich",0,ANGLEUNIT["degree",0.0174532925199433]],CS[ellipsoidal,2],AXIS["geodetic latitude (Lat)",north,ORDER[1],ANGLEUNIT["degree",0.0174532925199433]],AXIS["geodetic longitude (Lon)",east,ORDER[2],ANGLEUNIT["degree",0.0174532925199433]],USAGE[SCOPE["Horizontal component of 3D system."],AREA["World."],BBOX[-90,-180,90,180]],ID["EPSG",4326]]</wkt>
        <proj4>+proj=longlat +datum=WGS84 +no_defs</proj4>
        <srsid>3452</srsid>
        <srid>4326</srid>
        <authid>EPSG:4326</authid>
        <description>WGS 84</description>
        <projectionacronym>longlat</projectionacronym>
        <ellipsoidacronym>EPSG:7030</ellipsoidacronym>
        <geographicflag>true</geographicflag>
      </spatialrefsys>
    </destinationsrs>
  </mapcanvas>
  <layer-tree-group>
    <customproperties>
      <Option/>
    </customproperties>
    <layer-tree-layer id="field_inspections_layer" name="Field Inspections" source="./{gpkg_relative_name}|layername=field_inspections" checked="Qt::Checked" expanded="1"/>
    <layer-tree-layer id="cadastral_parcels_layer" name="Cadastral Parcels" source="./{gpkg_relative_name}|layername=cadastral_parcels" checked="Qt::Checked" expanded="1"/>
  </layer-tree-group>
  <relations>
    <relation id="rel_inspection_photos" name="Inspection Photos" referencingLayer="inspection_photos_table" referencedLayer="field_inspections_layer" strength="Composition">
      <fieldRef referencingField="inspection_id" referencedField="id"/>
    </relation>
  </relations>
  <projectlayers>
    <!-- Cadastral Parcels Layer -->
    <maplayer type="vector" id="cadastral_parcels_layer" name="Cadastral Parcels" geometry="Polygon" autoRefreshTime="0">
      <datasource>./{gpkg_relative_name}|layername=cadastral_parcels</datasource>
      <customproperties>
        <Option type="Map">
          <Option type="QString" name="QFieldSync/action" value="copy"/>
        </Option>
      </customproperties>
      <renderer-v2 type="singleSymbol">
        <symbols>
          <symbol type="fill" name="0" alpha="0.7">
            <layer class="SimpleFill">
              <Option type="Map">
                <Option type="QString" name="color" value="230,245,255,100"/>
                <Option type="QString" name="outline_color" value="14,165,233,255"/>
                <Option type="QString" name="outline_width" value="0.6"/>
              </Option>
            </layer>
          </symbol>
        </symbols>
      </renderer-v2>
    </maplayer>

    <!-- Field Inspections Layer -->
    <maplayer type="vector" id="field_inspections_layer" name="Field Inspections" geometry="Point" autoRefreshTime="0">
      <datasource>./{gpkg_relative_name}|layername=field_inspections</datasource>
      <customproperties>
        <Option type="Map">
          <Option type="QString" name="QFieldSync/action" value="offline"/>
          <Option type="QString" name="QFieldSync/photo_naming" value="DCIM"/>
          <Option type="QString" name="QFieldSync/camera_quality" value="1080p"/>
        </Option>
      </customproperties>
      <fieldConfiguration>
        <field name="id">
          <editWidget type="TextEdit">
            <config>
              <Option type="Map">
                <Option type="bool" name="IsMultiline" value="false"/>
                <Option type="bool" name="UseHtml" value="false"/>
              </Option>
            </config>
          </editWidget>
        </field>
        <field name="access_status">
          <editWidget type="ValueMap">
            <config>
              <Option type="Map">
                <Option type="List" name="map">
                  <Option type="Map"><Option type="QString" name="Full Access" value="full_access"/></Option>
                  <Option type="Map"><Option type="QString" name="Street / Perimeter Only" value="perimeter_street_only"/></Option>
                  <Option type="Map"><Option type="QString" name="Access Refused / Blocked" value="access_refused_blocked"/></Option>
                  <Option type="Map"><Option type="QString" name="Vacant Erf" value="vacant_erf"/></Option>
                </Option>
              </Option>
            </config>
          </editWidget>
        </field>
        <field name="blockage_reason">
          <editWidget type="ValueMap">
            <config>
              <Option type="Map">
                <Option type="List" name="map">
                  <Option type="Map"><Option type="QString" name="None" value="none"/></Option>
                  <Option type="Map"><Option type="QString" name="Locked Gate" value="locked_gate"/></Option>
                  <Option type="Map"><Option type="QString" name="Vicious Dog" value="vicious_dog"/></Option>
                  <Option type="Map"><Option type="QString" name="Resident Refusal" value="resident_refusal"/></Option>
                  <Option type="Map"><Option type="QString" name="Hostile Environment / Unsafe" value="hostile_environment"/></Option>
                  <Option type="Map"><Option type="QString" name="Physical Obstruction" value="physical_obstruction"/></Option>
                </Option>
              </Option>
            </config>
          </editWidget>
        </field>
        <field name="building_condition">
          <editWidget type="ValueMap">
            <config>
              <Option type="Map">
                <Option type="List" name="map">
                  <Option type="Map"><Option type="QString" name="Good Condition" value="good"/></Option>
                  <Option type="Map"><Option type="QString" name="Fair / Moderate Wear" value="fair"/></Option>
                  <Option type="Map"><Option type="QString" name="Poor / Deteriorated" value="poor"/></Option>
                  <Option type="Map"><Option type="QString" name="Derelict / Structural Hazard" value="derelict"/></Option>
                  <Option type="Map"><Option type="QString" name="Under Active Construction" value="under_construction"/></Option>
                  <Option type="Map"><Option type="QString" name="Not Applicable (Vacant)" value="not_applicable"/></Option>
                </Option>
              </Option>
            </config>
          </editWidget>
        </field>
        <field name="observed_land_use">
          <editWidget type="ValueMap">
            <config>
              <Option type="Map">
                <Option type="List" name="map">
                  <Option type="Map"><Option type="QString" name="Single Residential" value="single_residential"/></Option>
                  <Option type="Map"><Option type="QString" name="Multi-Family / Backyard Units" value="multi_family_backyard_dwellings"/></Option>
                  <Option type="Map"><Option type="QString" name="Commercial / Retail" value="commercial_retail"/></Option>
                  <Option type="Map"><Option type="QString" name="Light Industrial" value="light_industrial"/></Option>
                  <Option type="Map"><Option type="QString" name="Informal Settlement" value="informal_settlement"/></Option>
                  <Option type="Map"><Option type="QString" name="Vacant Land" value="vacant_land"/></Option>
                </Option>
              </Option>
            </config>
          </editWidget>
        </field>
      </fieldConfiguration>
      <defaults>
        <default field="id" expression="uuid('WithoutBraces')" applyOnUpdate="0"/>
        <default field="survey_timestamp" expression="format_date(now(), 'yyyy-MM-dd HH:mm:ss')" applyOnUpdate="0"/>
        <default field="gnss_accuracy_m" expression="@position_horizontal_accuracy" applyOnUpdate="0"/>
        <default field="tenant_id" expression="'{TENANT_ID}'" applyOnUpdate="0"/>
        <default field="surveyor_user_id" expression="'{SURVEYOR_USER_ID}'" applyOnUpdate="0"/>
        <default field="qa_status" expression="'pending_review'" applyOnUpdate="0"/>
      </defaults>
      <renderer-v2 type="singleSymbol">
        <symbols>
          <symbol type="marker" name="0" alpha="1">
            <layer class="SimpleMarker">
              <Option type="Map">
                <Option type="QString" name="color" value="239,68,68,255"/>
                <Option type="QString" name="size" value="4.0"/>
                <Option type="QString" name="outline_color" value="255,255,255,255"/>
                <Option type="QString" name="outline_width" value="0.6"/>
              </Option>
            </layer>
          </symbol>
        </symbols>
      </renderer-v2>
    </maplayer>

    <!-- Inspection Photos Table -->
    <maplayer type="vector" id="inspection_photos_table" name="Inspection Photos" geometry="No geometry" autoRefreshTime="0">
      <datasource>./{gpkg_relative_name}|layername=inspection_photos</datasource>
      <customproperties>
        <Option type="Map">
          <Option type="QString" name="QFieldSync/action" value="offline"/>
        </Option>
      </customproperties>
      <fieldConfiguration>
        <field name="file_path">
          <editWidget type="ExternalResource">
            <config>
              <Option type="Map">
                <Option type="QString" name="FileWidget" value="true"/>
                <Option type="QString" name="FileWidgetFilter" value="Images (*.jpg *.jpeg *.png)"/>
                <Option type="QString" name="RelativeStorage" value="2"/>
                <Option type="QString" name="RootPath" value="DCIM"/>
              </Option>
            </config>
          </editWidget>
        </field>
      </fieldConfiguration>
      <defaults>
        <default field="id" expression="uuid('WithoutBraces')" applyOnUpdate="0"/>
        <default field="photo_timestamp" expression="format_date(now(), 'yyyy-MM-dd HH:mm:ss')" applyOnUpdate="0"/>
      </defaults>
    </maplayer>
  </projectlayers>
</qgis>
"""
    with open(project_path, "w", encoding="utf-8") as f:
        f.write(qgs_content.strip())
    print(f"[PACKAGE] Generated QGIS 3.34 Project at {project_path}")

def generate_manifest(manifest_path, parcel_ids, gpkg_file):
    """Generate cryptographic package manifest."""
    hasher = hashlib.sha256()
    with open(gpkg_file, "rb") as f:
        while chunk := f.read(65536):
            hasher.update(chunk)
    gpkg_hash = hasher.hexdigest()

    manifest = {
        "package_uuid": PACKAGE_UUID,
        "schema_version": "1.0.0",
        "tenant_id": TENANT_ID,
        "surveyor_user_id": SURVEYOR_USER_ID,
        "created_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "target_area": "Retreat / Cafda Village, Cape Town",
        "parcels_count": len(parcel_ids),
        "target_parcels": parcel_ids,
        "checksums": {
            "survey_data.gpkg": gpkg_hash
        },
        "qfield_specs": {
            "max_photo_resolution": "1920x1080",
            "crs": "EPSG:4326",
            "coordinates_order": "[longitude, latitude]"
        }
    }

    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"[PACKAGE] Generated cryptographic manifest at {manifest_path}")
    return manifest

def create_dist_zip(source_dir, output_zip):
    """Compress the field pilot package into a single zip archive for mobile delivery."""
    if os.path.exists(output_zip):
        os.remove(output_zip)

    with zipfile.ZipFile(output_zip, "w", zipfile.ZIP_DEFLATED) as zipf:
        for root, _, files in os.walk(source_dir):
            for file in files:
                file_path = os.path.join(root, file)
                arcname = os.path.relpath(file_path, source_dir)
                zipf.write(file_path, arcname)

    print(f"[PACKAGE] Distributable zip archive created at {output_zip} ({os.path.getsize(output_zip)} bytes)")

def main():
    print("[PACKAGE] Starting CapeWise QField Pilot Packaging Pipeline...")
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    dcim_dir = os.path.join(OUTPUT_DIR, "DCIM")
    os.makedirs(dcim_dir, exist_ok=True)

    gpkg_path = os.path.join(OUTPUT_DIR, "survey_data.gpkg")
    qgs_path = os.path.join(OUTPUT_DIR, "capewise_pilot.qgs")
    manifest_path = os.path.join(OUTPUT_DIR, "manifest.json")

    # 1. Extract parcels
    features = extract_pilot_parcels(count=10)

    # 2. Build GeoPackage
    parcel_ids = create_geopackage(gpkg_path, features)

    # 3. Build QGIS Project XML
    generate_qgis_project(qgs_path)

    # 4. Build Manifest
    generate_manifest(manifest_path, parcel_ids, gpkg_path)

    # 5. Build ZIP Package
    create_dist_zip(OUTPUT_DIR, ZIP_OUTPUT)

    print("[PACKAGE] Pipeline completed successfully!")
    print(f"  Package Dir: {OUTPUT_DIR}")
    print(f"  Package Zip: {ZIP_OUTPUT}")

if __name__ == "__main__":
    main()
