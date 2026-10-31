<!--
FILE: docs/planning/2026-10-31-pbi-016-flood-coastal-prerequisite-spec.md
PURPOSE: Prerequisite clearance roadmap, data intake specification, statutory legal disclaimer framework, spatial ETL pipeline, PostGIS relational schema, and TypeScript contract for PBI-016 (FEAT-SPAT-002: Environmental Flood & Coastal Setback Screener).
LAST-VERIFIED: 2026-10-31 (Prerequisite specification & research synthesis; planning mode only)
AUTHORITY: High (Product & Engineering Prerequisite & Plan Specification)
CHANGE NOTES:
  - 2026-10-31: Initial authoring for Feature C: PBI-016 prerequisite clearance. Incorporates QDR-088 tri-state environmental hazard verdict model, DATA-007 CoCT Open Data / WCG Catchment intake pipeline, NWA Act 36 of 1998 §144 floodline statutory demarcation, NEM:ICMA Act 24 of 2008 §15 coastal setback framework, CoCT Coastal Management By-Law 2020 (25-year and 100-year risk lines), strict prohibition on "clear" badges, GDAL/tippecanoe pipeline, and PostGIS UTM Zone 34S metric spatial evaluation function.
-->

# Prerequisite Clearance & Data Intake Specification — `PBI-016`: Environmental Floodlines & Coastal Setback Screener (`FEAT-SPAT-002`)

> **Document Status:** PLAN_DRAFT / PREREQUISITE_SPECIFICATION  
> **Target Delivery Wave:** Wave 3 (`Town Planning & Permitting / Spatial Analysis`)  
> **Master Index:** [docs/planning/00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Operational Rule:** Implementation remains in `§1.D BLOCKED` on `DATA-007` until prerequisite gates G-0.1 through G-0.6 are formally closed. Zero product code is authorized by this document.

---

## 1. Document Control & Governance

| Attribute | Specification Details |
|---|---|
| **PBI Identifier** | `PBI-016` (Environmental Flood & Coastal Setback Screener) |
| **Parent Feature** | [`FEAT-SPAT-002`](../features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md) (Level B Feature Brief; `PROPOSED`) |
| **Backlog Position** | [`05-PRODUCT-BACKLOG.md`](05-PRODUCT-BACKLOG.md) row `PBI-016`, Priority `P2`, Complexity `M`, Score `37/60` |
| **Operational Queue** | [`15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md) §1.D `BLOCKED` on `DATA-007` (WCG & CoCT Flood & Coastal Vectors) |
| **Governing Decision** | [`QDR-088`](../engineering/DECISION-RECORDS.md#qdr-088) (Settled Tri-State Environmental Hazard Verdict Model; Zero "Flood-Clear" / "Climate Safe" Badges) |
| **Downstream Blocker** | Gates [`PBI-029`](05-PRODUCT-BACKLOG.md) (Statutory Hard Blocker Gate: <= 25/100 score cap under `DEC-015` / `ADR-0025`) |
| **Governing Statutes** | National Water Act (Act 36 of 1998, NWA) §144; CoCT Management of Urban Stormwater Impacts Policy (Policy 21142); National Environmental Management: Integrated Coastal Management Act (Act 24 of 2008, NEM:ICMA) §15; City of Cape Town Coastal Management By-Law 2020 (Provincial Gazette 8339) |
| **Responsible Roles** | Senior GIS Architect (ETL, PostGIS, MapLibre), Environmental Risk Analyst (Catchment & Coastal Models), Compliance Counsel (NWA & NEM:ICMA Safe-Harbor Disclaimers) |

---

## 2. Statutory & Regulatory Framework

### 2.1 The Dual-Hazard Regulatory Architecture
Environmental and climate hazard underwriting in the Western Cape operates across two distinct, non-overlapping statutory regimes: riverine catchment floodplains and coastal marine setbacks.

```mermaid
flowchart TD
    A["Cape Town Environmental Hazard Screening"] --> B["Riverine & Catchment Regime: Inland Hydrology"]
    A --> C["Coastal & Marine Regime: Oceanic Inundation & Erosion"]
    
    B --> B1["National Water Act 36 of 1998 §144"]
    B1 --> B2["Mandatory 1:100 Year Floodline on Township Plans"]
    B --> B3["CoCT Management of Urban Stormwater Impacts Policy"]
    B3 --> B4["1:50 Year Floodline Municipal Planning Control Line"]
    B3 --> B5["Catchment Stormwater Runoff Attenuation Controls"]
    
    C --> C1["NEM:ICMA Act 24 of 2008 §15"]
    C1 --> C2["High-Water Mark (HWM) + 100m Coastal Buffer"]
    C --> C3["CoCT Coastal Management By-Law 2020"]
    C3 --> C4["25-Year Coastal Risk Line: Erosion & Immediate Wave Action"]
    C3 --> C5["100-Year Coastal Risk Line: Long-Term Sea-Level Rise Projection"]
```

#### A. Riverine & Catchment Floodlines (Inland Hydrology)
1. **National Water Act (Act 36 of 1998, Section 144):**
   - Section 144 mandates that:
     > *"For the purposes of ensuring that all persons who might be affected have access to information regarding flood-hazards, no person may establish a township unless the layout plan shows, in lines representing the maximum level likely to be reached by floodwaters on average once in every 100 years, the line of the 1:100 year flood."*
   - Demarcation of 1:100 year floodlines must be performed by a professional engineer registered under the Engineering Profession Act (Act 46 of 2000).
   - Servitudes and municipal building restrictions apply strictly within these delineated zones to safeguard human life and watercourse ecological integrity.

2. **City of Cape Town Management of Urban Stormwater Impacts Policy:**
   - Establishes municipal planning control lines based on both the **1:50 year** (development planning control) and **1:100 year** (regional catchment) flood recurrence intervals.
   - Enforces minimum finished floor levels (FFL) for habitable structures: minimum 500 mm freeboard above the 1:50 year or 1:100 year flood level.
   - Governed operationally by the Catchment, Stormwater & River Management Branch of the Water and Sanitation Directorate across major Cape Town river corridors (Diep River, Salt River/Liesbeek, Kuils River, Eerste River, Lourens River, and Silvermine River).

#### B. Coastal High-Water Mark & Setback Lines (Marine Dynamics)
1. **NEM: Integrated Coastal Management Act (Act 24 of 2008, Section 15):**
   - Regulates the coastal protection zone, defined by default as 100 meters inland of the High-Water Mark (HWM) in urban areas, and 1,000 meters in rural/undeveloped areas.
   - Prohibits coastal erosion acceleration, dune field destabilization, or structural interference with natural coastal sediment transport dynamics.

2. **City of Cape Town Coastal Management By-Law 2020 (Provincial Gazette 8339):**
   - Formally demarcates two statutory Coastal Management Lines (CML / Coastal Setback Lines):
     * **25-Year Coastal Risk Line:** Demarcates property subject to acute episodic wave run-up, physical storm surge overwash, and short-term coastal dune erosion. Habitable structures within this boundary face severe municipal structural and permitting prohibitions.
     * **100-Year Coastal Risk Line:** Demarcates property vulnerable to medium-to-long-term sea-level rise combined with 1:100 year extreme storm surge events. Accounts for projected global eustatic sea-level rise (+0.5m to +1.0m) along high-risk reaches (e.g. False Bay, Atlantic Seaboard, Table Bay, Hout Bay, Gordon's Bay).
     * **High-Water Mark (HWM) 100m Buffer:** Mandatory environmental notification strip requiring Section 24 NEMA Environmental Authorisation from the Western Cape DEA&DP before commencing civil or construction works.

---

### 2.2 The "Unmapped Micro-Catchment & Climate Variance" Trap
A catastrophic failure mode in commercial property portals is inferring that the absence of a mapped floodline polygon certifies that a parcel is "Flood-Safe":
- **The Micro-Catchment Fallacy:** Official 1:50 and 1:100 year floodline studies have historically been conducted primarily along major river corridors and proclaimed drainage channels. Thousands of urban erven in Cape Town sit within unmapped overland flow paths, localized micro-catchments, seasonal wetlands, perched seasonal groundwater zones (e.g. Cape Flats aquifer), or low-lying road depressions subject to stormwater retention ponding.
- **Climate Sea-Level Rise Non-Linearity:** Mapped coastal setback lines reflect specific hydraulic model baselines. Episodic winter cold fronts, spring high tides, and shifting wave run-up trajectories can flood parcels situated outside the mapped 100-year line.
- **The Legal Rule:** Absence of a mapped polygon in a municipal GIS dataset **is NOT evidence of absence of flood or inundation risk**. It merely proves that no floodline has been formally surveyed or promulgated in that dataset.

---

### 2.3 The QDR-088 Settled Statutory Verdict Model
Governed by `QDR-088` and PRAR-X Shared Corrections Pattern 2 (`docs/planning/2026-10-31-prar-x-shared-corrections-registry.md`), CapeWise enforces a strict tri-state statutory environmental verdict:

| Statutory Verdict | Spatial Condition | Regulatory & Underwriting Consequence | UI & Dossier Badge |
|---|---|---|---|
| `HAZARD_INTERSECTS` | Parcel cadastral boundary intersects mapped 1:50 / 1:100 yr floodline polygon or Coastal Setback Line | Mandatory NWA §144 / NEM:ICMA §15 restrictions active. Heightened insurance premiums or underwriting refusal. Triggers `PBI-029` Hard Blocker (score capped at <= 25/100 under `DEC-015` / `ADR-0025`). | `🌊 Hazard Intersects` (Red-600) |
| `BUFFER_PROXIMITY` | Parcel boundary is **within 100m metric buffer** of mapped floodline or Coastal Setback Line | Heightened stormwater attenuation review under CoCT Stormwater Policy; minimum 500mm floor freeboard advisory; coastal erosion proximity warning. | `⚠️ Hazard Proximity (100m Buffer)` (Amber-600) |
| `NO_MAPPED_INTERSECTION` | Parcel boundary is **beyond 100m** of any mapped hazard zone | Outside mapped municipal layers. **Mandatory Caveat:** No mapped hazard in City/WCG dataset. Unmapped micro-catchments, stormwater ponding, and local storm surge variance may apply. | `Environmental: No Mapped Hazard (Caveat Applies)` (Surface Slate-500) |
| `UNKNOWN` | Invalid coordinates, Null-Island `[0,0]`, or outside metropolitan spatial extent | Dataset coverage unavailable. Requires manual hydraulic/civil assessment. | `Environmental: Data Unavailable` (Surface Slate-400) |

> [!CAUTION]
> **Strict Prohibition on "Certified Flood-Clear" or "Climate Safe" Badges:**  
> CapeWise must **NEVER** emit a "Certified Flood-Clear", "Flood-Proof", "Permit Exempt", or "Climate Safe" badge. Doing so misleads institutional buyers and mortgage lenders, exposing CapeWise to severe civil liability if an unmapped micro-catchment or extreme storm surge event causes property damage.

---

## 3. Codebase Forensic Audit & Current Implementation Gaps

| Component | Current State in Tree | Forensic Finding & Implementation Defect | Required Remediation |
|---|---|---|---|
| `src/registry/mapLayerRegistry.ts` | 28 active layer definitions | Missing canonical `environmental_hazards` layer. No floodline or coastal setback vectors are registered in `MAP_LAYER_REGISTRY`. | Register `environmental_hazards` with category `'risk'`, vector/PMTiles source, and multi-hazard styling. |
| `src/services/spatial/` | `SpatialComputationService.ts`, `SpatialAnalysisBus.ts` | Lacks an `EnvironmentalHazardService`. No server-side spatial query evaluates flood or coastal intersection. | Implement `EnvironmentalHazardService.ts` with Turf.js geodesic evaluation and metric buffer calculations. |
| `server.ts` | Express routing table (~7,700 lines) | Missing endpoint `/api/spatial/parcels/:sg26/environmental-hazard`. | Implement authenticated, rate-limited Express route with `requireAuth()` and tenant logging. |
| `src/pages/app/MapPage.tsx` | MapLibre rendering engine | No layer toggle, legend, or vector tile source for floodlines or coastal setbacks. | Wire `environmental_hazards` vector tile source (`/tiles/environmental_hazards.pmtiles`) into MapLibre layer stack. |
| `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` | Table row 31 (`DATA-007`) | Row 31 lists dataset in table, but lacks a dedicated granular audit subsection (§2) defining source endpoints, schema, and license. | Author granular audit subsection for `DATA-007` in Document 08. |
| `docs/features/spatial-analysis/FEAT-SPAT-002-environmental-hazard-screening.md` | Level B Feature Brief (`PROPOSED`) | Spec mentions client-side Turf heuristic and lacks settled QDR-088 tri-state verdict and safe-harbor notices. | Reconcile Feature Brief to reference QDR-088, PostGIS schema, and strict disclaimer framework. |
| `docs/plans/2026-10-19-pbi-029-statutory-hard-blocker-gate.md` | Statutory hard blocker specification | `PBI-029` lists flood and coastal lines as hard blocker inputs, but is blocked because `PBI-016` has no implementation plan. | Author canonical TDD plan for `PBI-016` to establish prerequisite clearance for `PBI-029`. |

---

## 4. `DATA-007`: CoCT & WCG Metadata & Verification Checklist

### 4.1 Dataset Identification & Custodianship
- **Primary Statutory Custodians:**
  1. *City of Cape Town Water and Sanitation Directorate:* Catchment, Stormwater & River Management Branch.
  2. *Western Cape Government (WCG) DEA&DP:* Coastal Management Directorate.
  3. *National Department of Water and Sanitation (DWS):* Chief Directorate: Water Ecosystems.
- **Dataset Titles:**
  1. CoCT Riverine Floodlines (1:50 Year and 1:100 Year Inundation Zones).
  2. CoCT Coastal Management Lines (25-Year and 100-Year Coastal Setback Lines).
  3. WCG Provincial Coastal High-Water Mark and Coastal Protection Zone Buffer.
- **Candidate FeatureServer & REST Endpoints:**
  * CoCT Catchment Floodlines (ArcGIS REST): `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Flood_Lines_and_Risk_Areas/FeatureServer/0`
  * CoCT Corporate MapServer: `https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/Catchment_Stormwater/MapServer/1`
  * CoCT Coastal Setback Lines: `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Coastal_Setback_Lines/FeatureServer/0`
  * WCG Coastal Management Lines: `https://spatial.westerncape.gov.za/server/rest/services/Environmental/Coastal_Management_Lines/MapServer/0`
- **Licensing & Re-use Basis:**
  * City of Cape Town Open Data Policy (Council approved 3 December 2020). Supports commercial derivative use and value-add analytics, provided municipal endorsement is not claimed and appropriate attribution is displayed.
  * Western Cape Provincial Spatial Data Infrastructure (SDI) re-use framework.

### 4.2 Attribute Schema Verification Checklist
Prior to ingesting `DATA-007` into production, incoming GeoJSON/FeatureServer streams must satisfy the following schema contract:

| Target Property | Expected Source Field(s) | Data Type | Validation Rule / Acceptable Values | Fallback if Missing |
|---|---|---|---|---|
| `hazardId` | `OBJECTID`, `HAZARD_ID`, `FID` | `string \| number` | Unique identifier per feature polygon | Hash of geometry + hazardType |
| `hazardType` | `HAZARD_TYPE`, `TYPE`, `RISK_CLASS` | `string` | Must map to: `flood_1_50`, `flood_1_100`, `coastal_setback_25yr`, `coastal_setback_100yr`, `hwm_buffer_100m` | Throw ingestion error (unmapped hazard) |
| `recurrenceInterval` | `RETURN_PERIOD`, `INTERVAL_YR`, `ARI` | `number \| null` | `50` or `100` for floodlines; `25` or `100` for coastal; `null` for HWM buffer | Inferred from `hazardType` |
| `watercourseOrReach` | `RIVER_NAME`, `CATCHMENT`, `COASTAL_REACH` | `string` | Canonical name (e.g. "Diep River", "Liesbeek River", "False Bay Coast") | "Metropolitan Watercourse / Coast" |
| `sourceAuthority` | `AUTHORITY`, `CUSTODIAN`, `SOURCE` | `string` | Must normalize to: `City of Cape Town`, `Western Cape Government`, or `DWS` | "City of Cape Town" |
| `gazetteRef` | `GAZETTE_NO`, `NOTICE_REF`, `LEGAL_REF` | `string` | Provincial Gazette or municipal policy citation string | "CoCT Stormwater / Coastal By-law 2020" |
| `modelEffectiveDate`| `MODEL_DATE`, `SURVEY_DATE`, `EFFECTIVE` | `string` | ISO date or year string (e.g. "2022-06-15" or "2020") | "2020-01-01" |

### 4.3 Automated Verification Probe
Execute the following verification probe against live municipal/provincial ArcGIS endpoints to validate connectivity, WGS84 coordinates, and attribute structure:

```bash
#!/usr/bin/env bash
# Verify live FeatureServer connectivity and query 1 test record with WGS84 coordinates
curl -s "https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Flood_Lines_and_Risk_Areas/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=1" \
  | jq '{
      type: .type, 
      count: (.features | length), 
      sampleProps: .features[0].properties, 
      geomType: .features[0].geometry.type, 
      sampleCoords: .features[0].geometry.coordinates[0][0]
    }'
```

**Acceptance Assertions for Ingestion Probe:**
1. Response returns valid GeoJSON `FeatureCollection` with at least 1 feature.
2. Coordinates strictly adhere to WGS84 EPSG:4326 `[longitude, latitude]` order.
3. Coordinates fall strictly within Cape Town bounds: Longitude `[18.25, 19.05]`, Latitude `[-34.40, -33.45]`.
4. Coordinates do not hit Null-Island `[0, 0]`.

---

## 5. Statutory Legal Disclaimer & Safe-Harbor Framework

### 5.1 The Liability Profile of Environmental Hazard Declarations
Providing environmental hazard declarations in property intelligence involves significant financial and legal risk. If a platform mistakenly declares a property "Flood-Free" or "Clear of Hazards", and the property subsequently experiences severe flood damage:
1. Mortgage lenders who underwrote loans based on that declaration face unhedged collateral loss.
2. Property purchasers may initiate litigation under South African common law (negligent misrepresentation) and the Consumer Protection Act (Act 68 of 2008).
3. Under the National Water Act §144, municipal floodline demarcations do not warrant absolute immunity against unmodeled storm events exceeding design capacity.

### 5.2 Mandatory UI Component Advisory Badge
On all property overview cards, map inspect panels, and detail drawers, the following badge structure and disclosure must be rendered:

```
[🌊 Environmental: Outside Mapped Hazard (Caveat Applies)]
Statutory Notice: No mapped 1:50/1:100 year floodline or Coastal Setback Line intersection 
in named City of Cape Town / WCG datasets. Mapped lines do not cover all minor watercourses, 
unmodeled micro-catchments, localized stormwater ponding, or extreme storm surges. 
This screening does not replace an on-site professional civil engineering floodline certification.
```

### 5.3 Institutional PDF Due Diligence Dossier Disclaimer
In all exported Due Diligence Dossiers (`FEAT-REP-001`, `PBI-007`, `PBI-032`), the following statutory disclosure must be printed verbatim:

```
STATUTORY ENVIRONMENTAL FLOOD & COASTAL HAZARD SCREENING NOTICE
(NATIONAL WATER ACT 36 OF 1998 §144 & NEM: INTEGRATED COASTAL MANAGEMENT ACT 24 OF 2008 §15):
1. MAPPED RIVERINE FLOODLINES: This assessment evaluates parcel spatial intersection against promulgated
   1:50 year municipal planning control floodlines and 1:100 year regional catchment floodlines published
   by the City of Cape Town and the Department of Water and Sanitation (DWS). Parcels intersecting these
   lines are subject to statutory building development restrictions and minimum finished floor elevations.
2. COASTAL SETBACK & HIGH-WATER MARK: Coastal screening evaluates parcels against the City of Cape Town
   Coastal Management By-Law 2020 Coastal Setback Lines (25-year risk line and 100-year sea-level rise risk
   line) and the 100-meter statutory High-Water Mark coastal protection buffer under NEM:ICMA §15.
3. DATASET EXTENT & UNMAPPED MICRO-CATCHMENTS: The designation "No Mapped Hazard" reflects solely the absence
   of mapped floodline or setback polygons in named municipal GIS layers. Official floodline studies do not
   extend to all minor streams, seasonal stormwater channels, unmodeled micro-catchments, or perched water
   tables. Localized overland stormwater ponding may occur.
4. PROFESSIONAL CERTIFICATION DISCLAIMER: CapeWise is an automated spatial intelligence tool and does NOT
   provide certified hydraulic engineering or statutory floodline certificates. Prior to building plan
   submission, township establishment, or significant capital improvement, a site-specific floodline
   determination must be executed by a registered Professional Engineer (Pr.Eng) under Act 46 of 2000.
```

---

## 6. Spatial ETL Pipeline Specification

The ingestion pipeline converts raw municipal and provincial hazard layers into production-grade vector assets:

```mermaid
flowchart LR
    A["Raw Hazard Layers (CoCT / WCG FeatureServers)"] --> B["GDAL / OGR Ingestion & Reprojection"]
    B --> C["Topology & Hygiene Validation Gates"]
    C -->|Pass| D["PostGIS Relational DB (EPSG:4326 + EPSG:32734)"]
    C -->|Pass| E["PMTiles Vector Tile Archive (tippecanoe)"]
    C -->|Pass| F["Static GeoJSON Seed (src/data/)"]
    C -->|Fail| Q["Quarantine Log & Alert (Drop invalid geometries)"]
```

### 6.1 Coordinate Reference System (CRS) Invariants
1. **Interchange & Storage CRS:** Standard EPSG:4326 (WGS 84).
2. **Axis Ordering:** Strictly `[longitude, latitude]` conforming to RFC 7946 GeoJSON.
3. **Metric Spatial Buffer Calculations:** Must be transformed to South African UTM Zone 34S (EPSG:32734) for surveyor-grade metric buffer distance measurements (`QDR-071`), avoiding the severe longitudinal distortion (~18%) of naive WGS84 geodesic calculations at 34°S latitude.
4. **Null-Island Guard:** Strictly reject any coordinate matching `[0, 0]` with a structured error (`Pattern 3`).

### 6.2 Data Quality & Hygiene Validation Gates

| Gate ID | Quality Control Gate | Execution Method | Pass Criteria | Failure Action |
|---|---|---|---|---|
| **GATE-ETL-01** | Null-Island & Bounding Box Check | Coordinate extent clamp | Longitude: `18.25` to `19.05`<br>Latitude: `-34.40` to `-33.45` | Drop feature; flag in quarantine log |
| **GATE-ETL-02** | Topological Validity Check | `ST_IsValid(geom)` / `turf.kinks()` | `ST_IsValid = true`, zero self-intersections | Apply `ST_MakeValid()` or quarantine |
| **GATE-ETL-03** | RFC 7946 Polygon Ring Winding | OGR winding validator | Exterior ring counter-clockwise; interior rings clockwise | Reverse ring orientation automatically |
| **GATE-ETL-04** | Precision & Simplification Tolerance | Douglas-Peucker simplification | Vertex tolerance <= `0.00001` degrees (~1.1m) to preserve cadastre alignment | Reject over-simplified geometry |
| **GATE-ETL-05** | Multipart Geometry Decoupling | `ST_Dump(geom)` | MultiPolygons decomposed into discrete Polygon features with shared `hazardId` | Convert multi-geometries to discrete records |

### 6.3 GDAL / OGR Processing Recipe

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. Ingest raw CoCT Floodlines into RFC 7946 WGS84 GeoJSON
ogr2ogr \
  -f "GeoJSON" \
  -t_srs "EPSG:4326" \
  -s_srs "EPSG:4326" \
  -lco COORDINATE_PRECISION=6 \
  -lco RFC7946=YES \
  src/data/coctFloodlines.promulgated.geojson \
  "https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Flood_Lines_and_Risk_Areas/FeatureServer/0/query?where=1%3D1&outFields=*&f=json" \
  Opendata

# 2. Ingest raw CoCT Coastal Setback Lines into RFC 7946 WGS84 GeoJSON
ogr2ogr \
  -f "GeoJSON" \
  -t_srs "EPSG:4326" \
  -s_srs "EPSG:4326" \
  -lco COORDINATE_PRECISION=6 \
  -lco RFC7946=YES \
  src/data/coctCoastalSetbacks.promulgated.geojson \
  "https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Coastal_Setback_Lines/FeatureServer/0/query?where=1%3D1&outFields=*&f=json" \
  Opendata

# 3. Merge both hazard datasets into a unified environmental hazard GeoJSON
ogrmerge.py \
  -o src/data/coctEnvironmentalHazards.promulgated.geojson \
  -f "GeoJSON" \
  -single \
  src/data/coctFloodlines.promulgated.geojson \
  src/data/coctCoastalSetbacks.promulgated.geojson

# 4. Compile PMTiles archive for scale-gated map rendering (Zoom 10 to 18)
tippecanoe \
  -o public/tiles/environmental_hazards.pmtiles \
  -zg \
  --minimum-zoom=10 \
  --maximum-zoom=18 \
  --layer=environmental_hazards \
  --drop-densest-as-needed \
  --extend-zooms-if-still-dropping \
  src/data/coctEnvironmentalHazards.promulgated.geojson
```

---

### 6.4 Target PostGIS Relational Schema

```sql
-- Migration: Add planning_environmental_hazard_zones table
CREATE TABLE IF NOT EXISTS public.planning_environmental_hazard_zones (
    id VARCHAR(64) PRIMARY KEY,
    hazard_type VARCHAR(32) NOT NULL,            -- 'flood_1_50', 'flood_1_100', 'coastal_setback_25yr', 'coastal_setback_100yr', 'hwm_buffer_100m'
    recurrence_interval INTEGER,                 -- 50, 100, 25, or NULL
    watercourse_or_reach VARCHAR(255) NOT NULL,  -- e.g. 'Diep River', 'False Bay Coastal Reach'
    source_authority VARCHAR(64) NOT NULL,       -- 'City of Cape Town', 'Western Cape Government'
    gazette_ref VARCHAR(255) NOT NULL,           -- e.g. 'Provincial Gazette 8339 / CoCT Policy 21142'
    regulatory_notice TEXT NOT NULL,
    effective_date DATE,
    source_url VARCHAR(512),
    retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    geom GEOMETRY(Polygon, 4326) NOT NULL
);

-- GiST spatial index on WGS84 interchange geometry
CREATE INDEX IF NOT EXISTS idx_env_hazards_geom 
ON public.planning_environmental_hazard_zones USING GIST (geom);

-- Statutory metric spatial query via UTM Zone 34S (EPSG:32734)
-- QDR-071 & QDR-088 compliant
CREATE OR REPLACE FUNCTION public.evaluate_parcel_environmental_hazards(
    p_lng DOUBLE PRECISION,
    p_lat DOUBLE PRECISION
)
RETURNS TABLE (
    verdict VARCHAR(32),
    hazard_id VARCHAR(64),
    hazard_type VARCHAR(32),
    recurrence_interval INTEGER,
    watercourse_or_reach VARCHAR(255),
    source_authority VARCHAR(64),
    distance_meters DOUBLE PRECISION,
    development_restricted BOOLEAN,
    statutory_notice TEXT
) AS $$
DECLARE
    v_eval_pt GEOMETRY;
    v_eval_pt_utm GEOMETRY;
BEGIN
    -- Guard against Null Island [0,0]
    IF p_lng = 0.0 AND p_lat = 0.0 THEN
        RETURN QUERY SELECT 
            'UNKNOWN'::VARCHAR(32), NULL::VARCHAR(64), NULL::VARCHAR(32), 
            NULL::INTEGER, NULL::VARCHAR(255), NULL::VARCHAR(64), 
            -1.0::DOUBLE PRECISION, FALSE, 'Invalid Null Island coordinates [0,0]'::TEXT;
        RETURN;
    END IF;

    v_eval_pt := ST_SetSRID(ST_Point(p_lng, p_lat), 4326);
    v_eval_pt_utm := ST_Transform(v_eval_pt, 32734);

    -- 1. Check exact intersection inside any mapped hazard polygon
    RETURN QUERY
    SELECT 
        'HAZARD_INTERSECTS'::VARCHAR(32) AS verdict,
        h.id AS hazard_id,
        h.hazard_type,
        h.recurrence_interval,
        h.watercourse_or_reach,
        h.source_authority,
        0.0::DOUBLE PRECISION AS distance_meters,
        TRUE AS development_restricted,
        h.regulatory_notice AS statutory_notice
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_Contains(h.geom, v_eval_pt)
    LIMIT 1;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 2. Check 100m metric buffer proximity via UTM Zone 34S (EPSG:32734)
    RETURN QUERY
    SELECT 
        'BUFFER_PROXIMITY'::VARCHAR(32) AS verdict,
        h.id AS hazard_id,
        h.hazard_type,
        h.recurrence_interval,
        h.watercourse_or_reach,
        h.source_authority,
        ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) AS distance_meters,
        FALSE AS development_restricted,
        h.regulatory_notice AS statutory_notice
    FROM public.planning_environmental_hazard_zones h
    WHERE ST_DWithin(v_eval_pt_utm, ST_Transform(h.geom, 32734), 100.0)
    ORDER BY ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) ASC
    LIMIT 1;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 3. Beyond 100m: QDR-088 NO_MAPPED_INTERSECTION with nearest distance
    RETURN QUERY
    SELECT 
        'NO_MAPPED_INTERSECTION'::VARCHAR(32) AS verdict,
        NULL::VARCHAR(64) AS hazard_id,
        NULL::VARCHAR(32) AS hazard_type,
        NULL::INTEGER AS recurrence_interval,
        NULL::VARCHAR(255) AS watercourse_or_reach,
        NULL::VARCHAR(64) AS source_authority,
        COALESCE(MIN(ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734))), -1.0) AS distance_meters,
        FALSE AS development_restricted,
        'No mapped hazard intersection in named City of Cape Town / WCG dataset. Unmapped micro-catchment, stormwater ponding, or climate sea-level variance may apply.'::TEXT AS statutory_notice
    FROM public.planning_environmental_hazard_zones h;
END;
$$ LANGUAGE plpgsql STABLE;
```

---

## 7. TypeScript Domain Contract for EnvironmentalHazardService

```typescript
/**
 * ============================================================
 * FILE: src/types/environmentalHazard.ts
 * PURPOSE:
 *   Domain interfaces for Environmental Floodlines, Coastal Setback
 *   Lines, and High-Water Mark statutory screening under QDR-088.
 * ============================================================
 */

export type EnvironmentalHazardVerdict =
  | 'HAZARD_INTERSECTS'        // Intersects mapped 1:50/1:100 floodline or coastal setback
  | 'BUFFER_PROXIMITY'         // Within 100m metric buffer of mapped hazard zone
  | 'NO_MAPPED_INTERSECTION'   // Beyond 100m; caveat applies
  | 'UNKNOWN';                 // Uninitialized [0,0] or invalid coordinates

export type HazardType =
  | 'flood_1_50'               // CoCT 1:50 Year Floodline (Municipal planning line)
  | 'flood_1_100'              // NWA §144 1:100 Year Floodline (Regional catchment)
  | 'coastal_setback_25yr'     // CoCT 25-Year Coastal Risk Line (Acute wave action/erosion)
  | 'coastal_setback_100yr'    // CoCT 100-Year Coastal Risk Line (Sea-level rise projection)
  | 'hwm_buffer_100m';         // NEM:ICMA §15 100m High-Water Mark Coastal Buffer

export type HazardCategory = 'RIVERINE_FLOOD' | 'COASTAL_SETBACK' | 'HIGH_WATER_MARK';

export interface HazardCitation {
  statute: string;            // e.g. "National Water Act (Act 36 of 1998)"
  section: string;            // e.g. "Section 144" or "Coastal By-Law 2020 §5"
  gazetteNotice?: string;     // e.g. "Provincial Gazette 8339"
  authority: 'COCT' | 'WCG' | 'DWS';
}

export interface HazardIntersectionDetail {
  hazardId: string;
  hazardType: HazardType;
  category: HazardCategory;
  recurrenceIntervalYears: number | null;
  watercourseOrReach: string;
  distanceMeters: number;     // 0 if intersecting
  developmentRestricted: boolean;
  citation: HazardCitation;
}

export interface EnvironmentalHazardResult {
  /** Canonical statutory verdict under QDR-088 */
  verdict: EnvironmentalHazardVerdict;

  /** True if parcel intersects a hazard zone requiring structural restriction or hard-blocker capping */
  hazardIntersects: boolean;

  /** True if parcel is within 100m metric buffer of a mapped hazard zone */
  bufferProximity: boolean;

  /** Primary intersecting or nearest hazard details */
  primaryHazard: HazardIntersectionDetail | null;

  /** All intersecting or proximal hazard details */
  allHazards: HazardIntersectionDetail[];

  /** Distance in meters to nearest mapped hazard boundary (0 if inside) */
  nearestDistanceMeters: number;

  /** Mandatory non-negotiable statutory disclosure notice */
  statutoryNotice: string;

  /** Required citations for legal due diligence dossier */
  citations: HazardCitation[];

  /** Timestamp of evaluation */
  evaluatedAt: string;
}

/**
 * Service Contract for Environmental Hazard Evaluation
 */
export interface IEnvironmentalHazardService {
  /**
   * Evaluates coordinate against promulgated flood and coastal polygons.
   * Enforces EPSG:4326, guards against Null Island [0, 0], and never throws on bad inputs.
   */
  evaluateCoordinate(lngLat: [number, number] | { lat: number; lng: number } | null | undefined): EnvironmentalHazardResult;

  /**
   * Evaluates an Erf parcel boundary GeoJSON feature against hazard polygons.
   */
  evaluateParcelGeometry(feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>): EnvironmentalHazardResult;

  /**
   * Returns complete Environmental Hazard GeoJSON FeatureCollection for MapLibre rendering.
   */
  getHazardBoundariesGeoJson(): GeoJSON.FeatureCollection<GeoJSON.Polygon>;
}
```

---

## 8. Layer Registry & UI Integration Specifications

### 8.1 Layer Registry Entry (`src/registry/mapLayerRegistry.ts`)
Register `environmental_hazards` in `MAP_LAYER_REGISTRY`:
```typescript
{
  id: 'environmental_hazards',
  aliases: ['floodlines', 'coastal_setback', 'stormwater_flood_risk'],
  name: 'Environmental Hazard & Setback Screener',
  category: 'risk',
  sourceType: 'vector',
  geometryType: 'Polygon',
  capabilities: caps('environmental_hazards', 'Polygon', 'vector', { supportsEditing: false, supportsFiltering: true }),
  defaultOpacity: 0.4,
  opacity: 0.4,
  defaultVisible: false,
  visible: false,
  style: { color: '#0284c7', fillOpacity: 0.3, lineWidth: 1.5, outlineColor: '#0369a1', icon: 'waves' },
  attribution: 'City of Cape Town (Catchment & Coastal Management) & DWS',
  legend: {
    type: 'color',
    items: [
      { label: '1:50 / 1:100 Yr Floodline', color: '#0284c7' },
      { label: '25-Yr Coastal Setback Line', color: '#dc2626' },
      { label: '100-Yr Coastal Risk Line', color: '#ea580c' },
      { label: '100m High-Water Mark Buffer', color: '#f59e0b' },
    ],
    description: 'Promulgated City of Cape Town Floodlines & Coastal Management Setbacks'
  },
  description: 'Promulgated 1:50/1:100 year floodlines and coastal setback risk lines under NWA §144 and CoCT Coastal Management By-Law',
  sourceId: 'coct-environmental-hazards',
  metadata: {
    statute: 'National Water Act 36 of 1998 §144 & NEM:ICMA Act 24 of 2008 §15',
    authority: 'City of Cape Town / WCG / DWS',
  },
}
```

### 8.2 UI Component Presentation
1. **`PropertyOverviewCard.tsx`:**
   * When `verdict === 'HAZARD_INTERSECTS'`: Render Red-600 badge `🌊 Environmental Hazard Intersects (${primaryHazard.hazardType})`.
   * When `verdict === 'BUFFER_PROXIMITY'`: Render Amber-600 badge `⚠️ Near Hazard Zone (100m Buffer)`.
   * When `verdict === 'NO_MAPPED_INTERSECTION'`: Render Surface Slate badge `Environmental: No Mapped Hazard (Caveat Applies)` with tooltip rendering the statutory caveat.
   * **Strict Prohibition:** Never render a green "Clear" badge.
2. **`FeasibilityDossierExportModal.tsx` & PDF Dossier:**
   * Append the full statutory disclaimer from §5.3 to the Institutional PDF Dossier export.

---

## 9. Prerequisite Clearance Checklist (Definition of Ready)

Before `PBI-016` can be promoted from `§1.D BLOCKED` to `§1.A NOW READY`, the following gates must be formally satisfied:

| Gate | Verification Check | Required Evidence | Target Role |
|---|---|---|---|
| **G-0.1** | `DATA-007` Dataset Acquisition | Official CoCT/WCG floodline and coastal setback GeoJSON/Shapefiles downloaded with verified metropolitan coverage. | Senior GIS Architect |
| **G-0.2** | Spatial Licensing Verification | Written legal confirmation that CoCT Open Data Policy permits commercial derivative value-add transformation and vector tile caching. | Compliance Counsel |
| **G-0.3** | Coordinate & Topology Validation | Automated GDAL script passes GATE-ETL-01 through GATE-ETL-05 (EPSG:4326, valid rings, vertex precision <= 0.00001 deg, no Null-Island). | GIS Data Steward |
| **G-0.4** | Statutory Legal Safe-Harbor Text | Written sign-off by South African legal counsel on the NWA §144 and NEM:ICMA §15 advisory text in §5.3. | Legal Counsel |
| **G-0.5** | MapLibre Layer ID Registration | Layer definition registered in `mapLayerRegistry.ts`; vector tile archive compiled and verified on local map server. | Frontend Architect |
| **G-0.6** | TDD Test Suite Authoring | Executable test suite `scripts/pbi016.environmental_hazard.test.ts` authored using `node:test` covering all four verdicts, metric buffers, and disclaimers. | QA Lead |

---

*End of Prerequisite Specification — PBI-016 / FEAT-SPAT-002*
