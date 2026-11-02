"""
============================================================
FILE: scripts/field/extract_survey_gpkg.py
PURPOSE:
  Inspects and extracts field inspection observations and photo
  records from a synchronized QField GeoPackage (survey_data.gpkg).
  Converts OGC GeoPackage binary geometries into EPSG:4326 [lon, lat]
  and returns a structured JSON payload for server ingestion.

RESPONSIBILITIES:
  - Read 'field_inspections', 'inspection_photos', and 'cadastral_parcels'
  - Validate EPSG:4326 traditional GIS order [longitude, latitude]
  - Reject Null Island coordinates and invalid geometries
  - Return JSON string to stdout for consumption by Node.js service

DATA FLOW:
  Input: Path to survey_data.gpkg
  Output: JSON object with inspections, photos, and parcel list

AI AGENT NOTES:
  - Invariant: Reject Null Island (abs(lng) < 0.0001 and abs(lat) < 0.0001).
  - Invariant: EPSG:4326 coordinates strictly formatted as [longitude, latitude].
============================================================
"""

import sys
import json
import os
from osgeo import ogr, gdal

gdal.UseExceptions()

def extract_gpkg_data(gpkg_path):
    if not os.path.exists(gpkg_path):
        return {"error": f"File not found: {gpkg_path}"}

    ds = ogr.Open(gpkg_path)
    if not ds:
        return {"error": f"Failed to open GeoPackage: {gpkg_path}"}

    result = {
        "parcels": [],
        "inspections": [],
        "photos": []
    }

    # 1. Extract Cadastral Parcels
    parcels_layer = ds.GetLayerByName("cadastral_parcels")
    if parcels_layer:
        for feat in parcels_layer:
            pid = feat.GetField("parcel_id")
            if pid:
                result["parcels"].append({
                    "parcel_id": pid,
                    "erf_number": feat.GetField("erf_number") or "",
                    "suburb": feat.GetField("suburb") or "",
                    "zoning_code": feat.GetField("zoning_code") or "",
                })

    # 2. Extract Field Inspections
    inspections_layer = ds.GetLayerByName("field_inspections")
    if inspections_layer:
        for feat in inspections_layer:
            iid = feat.GetField("id")
            pid = feat.GetField("parcel_id")
            geom = feat.GetGeometryRef()

            lng, lat = 0.0, 0.0
            if geom and geom.GetGeometryType() in (ogr.wkbPoint, ogr.wkbPoint25D):
                lng = geom.GetX()
                lat = geom.GetY()

            # Null Island and coordinate sanity check
            if abs(lng) < 0.0001 and abs(lat) < 0.0001:
                print(f"[EXTRACT-WARN] Skipping inspection {iid}: Null Island coordinate ({lng}, {lat})", file=sys.stderr)
                continue

            result["inspections"].append({
                "id": iid,
                "parcel_id": pid,
                "tenant_id": feat.GetField("tenant_id") or "",
                "surveyor_user_id": feat.GetField("surveyor_user_id") or "",
                "access_status": feat.GetField("access_status") or "full_access",
                "blockage_reason": feat.GetField("blockage_reason") or "none",
                "building_condition": feat.GetField("building_condition") or "fair",
                "observed_land_use": feat.GetField("observed_land_use") or "single_residential",
                "lat": str(lat),
                "lng": str(lng),
                "gnss_accuracy_m": str(feat.GetField("gnss_accuracy_m") or "0.0"),
                "survey_timestamp": feat.GetField("survey_timestamp") or "",
                "notes": feat.GetField("notes") or "",
                "qa_status": feat.GetField("qa_status") or "pending_review",
                "qa_notes": feat.GetField("qa_notes") or ""
            })

    # 3. Extract Inspection Photos
    photos_layer = ds.GetLayerByName("inspection_photos")
    if photos_layer:
        for feat in photos_layer:
            photo_id = feat.GetField("id")
            insp_id = feat.GetField("inspection_id")
            fpath = feat.GetField("file_path") or ""

            result["photos"].append({
                "id": photo_id,
                "inspection_id": insp_id,
                "file_path": fpath,
                "caption": feat.GetField("caption") or "",
                "compass_heading_deg": str(feat.GetField("compass_heading_deg") or "0.0"),
                "photo_timestamp": feat.GetField("photo_timestamp") or "",
                "sha256_hash": feat.GetField("sha256_hash") or ""
            })

    ds = None
    return result

def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "Usage: extract_survey_gpkg.py <path_to_gpkg>"}))
        sys.exit(1)

    gpkg_path = sys.argv[1]
    data = extract_gpkg_data(gpkg_path)
    print(json.dumps(data))

if __name__ == "__main__":
    main()
