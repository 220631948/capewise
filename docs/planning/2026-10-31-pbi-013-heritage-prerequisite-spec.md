<!--
FILE: docs/planning/2026-10-31-pbi-013-heritage-prerequisite-spec.md
PURPOSE: Prerequisite clearance roadmap, data intake specification, statutory legal disclaimer framework, spatial ETL pipeline, and TypeScript contract for PBI-013 (FEAT-PLAN-002: Heritage Protection Overlay Zone & Section 34 NHRA Screener).
LAST-VERIFIED: 2026-10-31 (Prerequisite specification & research synthesis; planning mode only)
AUTHORITY: High (PBI-013 Prerequisite Roadmap & Ingestion Contract)
CHANGE NOTES:
  - 2026-10-31: Initial authoring for Feature C: PBI-013 prerequisite clearance. Incorporates QDR-083 tri-state statutory verdict model, DATA-006 CoCT Open Data intake pipeline, RES-007 HWC Section 34 RFI & legal safe-harbor framework, MapLibre layer id reconciliation, and strict TypeScript contracts.
-->

# Prerequisite Clearance & Data Intake Specification — `PBI-013`: Heritage Protection Overlay Zone (HPOZ) & Section 34 NHRA Screener (`FEAT-PLAN-002`)

> **Document Status:** PLAN_DRAFT / PREREQUISITE_SPECIFICATION  
> **Target Delivery Wave:** Wave 3 (`Town Planning & Permitting`)  
> **Master Index:** [docs/planning/00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Operational Rule:** Implementation remains in `§1.C RESEARCH FIRST` until prerequisite gates G-0.1 through G-0.6 are closed. No production code is authorized by this document.

---

## 1. Document Control & Governance

| Attribute | Specification Details |
|---|---|
| **PBI Identifier** | `PBI-013` (Heritage Protection Overlay Spatial Layer) |
| **Parent Feature** | [`FEAT-PLAN-002`](../features/planning-zoning/FEAT-PLAN-002-heritage-overlay-screener.md) (Level A/B Specification) |
| **Backlog Position** | [`05-PRODUCT-BACKLOG.md`](05-PRODUCT-BACKLOG.md) row `PBI-013`, Priority `P2`, Complexity `S`, Score `38/60` |
| **Operational Queue** | [`15-NEXT-WORK-QUEUE.md`](15-NEXT-WORK-QUEUE.md) §1.C `RESEARCH FIRST` (Blocked on `RES-007` & `DATA-006`) |
| **Governing Decision** | [`QDR-083`](../engineering/DECISION-RECORDS.md#qdr-083--pbi-013-section-34-nhra--heritage-screener-representation-2026-10-31) (Tri-State Verdict Model; Zero "Clear" Badges) |
| **Downstream Blocker** | Gates [`PBI-029`](05-PRODUCT-BACKLOG.md) (Statutory Hard Blocker Gate: <= 25/100 score cap under `DEC-015` / `ADR-0025`) |
| **Governing Statutes** | National Heritage Resources Act (Act 25 of 1999, NHRA); City of Cape Town Municipal Planning By-Law (MPBL 2015/2026) Section 162 & DMS Chapter 17 |
| **Responsible Roles** | Town Planning Lead (Statutory), Senior GIS Architect (ETL & PostGIS), Compliance Counsel (NHRA Disclaimer) |

---

## 2. Statutory Framework & The Section 34 Invariant

### 2.1 The Dual-Tier Statutory Regime
Town planning and property due diligence in Cape Town operate across two distinct, non-overlapping statutory heritage mechanisms:

```mermaid
flowchart TD
    A["Cape Town Property Due Diligence"] --> B["Municipal Scheme Layer: CoCT MPBL"]
    A --> C["National / Provincial Statute: NHRA Act 25 of 1999"]
    
    B --> B1["Section 162 / DMS Chapter 17: HPOZ Overlay"]
    B1 --> B2["Promulgated Spatial Polygons (Bo-Kaap, Wynberg Chelsea, Simon's Town, etc.)"]
    B2 --> B3["Statutory Controls: Streetscape, fenestration, height, bulk, visual impact"]
    
    C --> C1["Section 27 / 28: Declared National & Provincial Heritage Sites"]
    C --> C2["Section 34(1): General 60-Year Demolition Protection"]
    C2 --> C3["Applies PROVINCE-WIDE across all properties"]
    C3 --> C4["Demolition / Alteration Permit required from Heritage Western Cape (HWC)"]
```

1. **Municipal Overlay Zones (CoCT MPBL / DMS Chapter 17):**
   - The City of Cape Town Development Management Scheme establishes formal **Heritage Protection Overlay Zones (HPOZ)**.
   - These are legally demarcated polygon boundaries gazetted in the Western Cape Provincial Gazette.
   - Properties inside an HPOZ are subject to specific development rules under MPBL Section 162 (e.g. mandatory council consent for exterior alterations, painting, boundary walls, fenestration, and demolition).
   - Core promulgated precincts include Bo-Kaap (Grade 1 / National Heritage Site), Cape Town Central / St George's (Grade 2), Wynberg Chelsea Village (Grade 3A), Simon's Town Historic Naval Precinct (Grade 2), and Retreat Station Precinct (Grade 3A).

2. **National Heritage Resources Act (Act 25 of 1999, Section 34):**
   - Section 34(1) of the NHRA states:
     > *"No person may alter or demolish any structure or part of a structure which is older than 60 years without a permit issued by the relevant provincial heritage resources authority [Heritage Western Cape - HWC]."*
   - **Crucial Statutory Distinction:** Section 34 applies **province-wide** to **any building or structure**, regardless of whether the parcel is situated inside a promulgated HPOZ or an ordinary residential suburb.
   - Even if a parcel is completely outside any mapped municipal HPOZ, any structure on that erf erected prior to 1966 requires a formal permit from HWC prior to architectural renovation, internal structural change, or demolition.

### 2.2 The Cadastre Registration Date Trap
A widespread and dangerous misconception in automated property intelligence is to infer building construction age from the **cadastral registration date** or **deed transfer date**:
- **Cadastral Registration Date (Deeds / CSG):** Reflects when the parcel was surveyed, subdivided, or registered by the Surveyor-General. A Victorian home built in 1895 may sit on an erf subdivided or re-registered in 1982. Conversely, vacant land surveyed in 1910 might have had a contemporary structure built in 2015.
- **The Rule:** The cadastral transfer/registration date **must never be substituted or interpreted as the structure construction year**.
- Under South African law, proving building age requires building plan records, historical municipal valuation rolls, or archival aerial photography. Where reliable structure age records do not exist, structure age is **unverified**.

### 2.3 The QDR-083 Settled Statutory Verdict Model
To eliminate catastrophic conveyancing and developmental liability, `QDR-083` established a non-negotiable tri-state verdict model:

| Statutory Verdict | Spatial Condition | Regulatory Consequence | UI / Dossier Badge |
|---|---|---|---|
| `TRIGGERED` | Parcel boundary or centroid **intersects mapped HPOZ polygon** | Mandatory MPBL §162 development approval + HWC Section 34 permit required. Triggers `PBI-029` Hard Blocker (score <= 25/100). | `🏛️ HPOZ Triggered` (Amber-600 / Red-600) |
| `BUFFER_PROXIMITY` | Parcel centroid/boundary is **within 50m of mapped HPOZ boundary** | Visual impact advisory assessment applies under DMS §162; potential external architectural review. | `🏛️ HPOZ Proximity (50m Buffer)` (Yellow-600) |
| `OUTSIDE_MAPPED_HPOZ` | Parcel centroid/boundary is **beyond 50m of mapped HPOZ boundary** | Outside mapped overlay. **Mandatory Caveat:** Section 34 NHRA 60-year rule applies province-wide. Age unverified. | `Heritage: Outside Mapped HPOZ (Age Unverified)` (Surface Slate-500) |

> [!CAUTION]
> **Strict Prohibition on "Clear" or "Exempt" Heritage Badges:**  
> The system must **NEVER** issue a "Heritage Clear", "Permit Exempt", or "No Heritage Constraints" status. Because Section 34 of the NHRA applies province-wide and municipal structure ages are not universally linked to cadastral parcels, labeling an erf "Clear" provides false legal certification, exposing CapeWise to severe litigation if a developer demolishes an unverified 65-year-old structure.

---

## 3. Codebase Forensic Audit & Current Implementation Gaps

| Component | Current State in Tree | Forensic Finding & Implementation Defect | Required Remediation |
|---|---|---|---|
| `src/data/coctHeritageBoundaries.ts` | 5 synthetic polygons (`hpoz-cct-bokaap`, `central-stgeorges`, `wynberg-village`, `simonstown-naval`, `retreat-station`) | Hand-authored rectangular bounding boxes. Does not represent the true promulgated municipal cadastral perimeters. `DATA-006` is un-promulgated. | Ingest official CoCT HPOZ GIS shapefile/GeoJSON dataset (100% boundary fidelity). |
| `src/services/planning/HeritageService.ts` | `status: 'inside' \| 'buffer_50m' \| 'clear' \| 'unknown'` | Line 181 emits `status: 'clear'` when outside the 5 polygons: *"Property is beyond 50m buffer of any promulgated CoCT HPOZ precinct."* Violates QDR-083 and NHRA Section 34. | Replace `'clear'` with `OUTSIDE_MAPPED_HPOZ` and attach mandatory Section 34 statutory advisory. |
| `src/registry/mapLayerRegistry.ts` | Registered as `id: 'heritage_protection'` with aliases `['hpoz', 'heritage_protection_overlay', 'coct_hpoz']` | Canonical ID is `heritage_protection`. Layer definition wires to `COCT_HERITAGE_BOUNDARIES`. | Registry is structurally sound; MapPage and UI must align with canonical ID. |
| `src/pages/app/MapPage.tsx` | Line 5400: `activeLayers.includes('heritage_protection_overlay')` | Line 5400 checks legacy alias `heritage_protection_overlay`. Because `useMapSessionPersistence` normalizes layer IDs via `resolveCanonicalId`, activeLayers holds `heritage_protection`, causing the layer to **silently fail to render**. Furthermore, Line 1355 creates a local mock `heritageOverlayGeoJson` with 1 dummy box ("Table Mountain Heritage Overlay Zone") instead of consuming the registry or `HeritageService`. | Reconcile MapPage to check canonical `heritage_protection` and consume `COCT_HERITAGE_BOUNDARIES`. |
| `src/services/openDataCatalogService.ts` | Curated catalog of 16 datasets | Missing CoCT HPOZ dataset (`cct-heritage-overlay` not registered). | Add `cct-heritage-overlay` to `CURATED_OPEN_DATASETS` with live proxy querying. |
| `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` | `DATA-006` listed in master table | Missing granular dataset audit section (§2) defining provider, license, fields, and ETL pipeline. | Add granular audit section for `DATA-006` in Document 08. |
| `docs/planning/07-RESEARCH-VALIDATION-BACKLOG.md` | `RES-007` listed in master table | Missing granular research spike specification (§2) defining HWC data access and legal disclaimers. | Add granular spike specification for `RES-007` in Document 07. |

---

## 4. `DATA-006`: CoCT Open Data Portal Metadata & Verification Checklist

### 4.1 Dataset Identification & Custodianship
- **Statutory Custodian:** City of Cape Town Spatial Planning and Environment Directorate (Development Management & Environmental Management - Heritage Resources Section).
- **Dataset Title:** Heritage Protection Overlay Zones (HPOZ) / Heritage Inventory Layer.
- **Portal Source:** City of Cape Town Open Data Portal (`https://odp-cctegis.opendata.arcgis.com/` / `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services`).
- **FeatureServer Candidate URL:** `https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Heritage_Protection_Overlay_Zones/FeatureServer/0` (Corporate MapServer: `https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/Planning_Zoning/MapServer/3`).
- **Data Licensing Basis:** City of Cape Town Open Data Policy (Council Approved 3 December 2020). Supports commercial value-add reuse provided source attribution is maintained and no municipal warranty/endorsement is claimed.

### 4.2 Attribute Schema Verification Checklist
Prior to ingesting `DATA-006` into production, the incoming GeoJSON/FeatureServer stream must be verified against the following attribute checklist:

| Target Property | Expected Source Field(s) | Data Type | Validation Rule / Acceptable Values | Fallback if Missing |
|---|---|---|---|---|
| `zoneId` | `OBJECTID`, `HPOZ_ID`, `ZONE_ID` | `string \| number` | Unique integer or string key | Hash of geometry + name |
| `zoneName` | `NAME`, `HPOZ_NAME`, `ZONE_NAME` | `string` | Canonical name (e.g. "Bo-Kaap Historic Precinct") | "Promulgated HPOZ Precinct" |
| `grading` | `HERITAGE_GRADE`, `GRADE`, `GRADING` | `string` | Must normalize to: `Grade 1`, `Grade 2`, `Grade 3A`, `Grade 3B`, `Grade 3C`, `NCW` | "Ungraded / Pending Verification" |
| `protectionTier` | `TIER`, `PROTECTION_TIER`, `STATUS` | `string` | Derived from grade: Grade 1 -> `National`, Grade 2 -> `Provincial`, Grade 3A-C -> `Local` | `Local` |
| `proclamationGazette` | `GAZETTE_NO`, `PROCLAMATION_NOTICE`, `NOTICE` | `string` | Provincial/Government Gazette citation string | "CoCT DMS 2015 Promulgation" |
| `mpblSection` | `MPBL_REF`, `BYLAW_SECTION` | `string` | DMS Section reference (e.g. "DMS Chapter 17 / §162") | "CoCT MPBL §162" |
| `regulatoryNotice` | `RESTRICTIONS`, `NOTES` | `string` | Summary of statutory alteration/demolition restrictions | Standard Section 162 notice text |

### 4.3 Automated Verification Probe
Run the following verification probe against the live CoCT ArcGIS REST gateway to assert schema, geometry, and extent:

```bash
# Verify live FeatureServer connectivity and query 1 test record with WGS84 coordinates
curl -s "https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Heritage_Protection_Overlay_Zones/FeatureServer/0/query?where=1%3D1&outFields=*&outSR=4326&f=geojson&resultRecordCount=1" \
  | jq '{type: .type, count: (.features | length), sampleProps: .features[0].properties, geomType: .features[0].geometry.type}'
```

**Acceptance Assertion for Probe:**
1. Response returns valid GeoJSON `FeatureCollection` with at least 1 feature.
2. Coordinates fall strictly within Cape Town metropolitan bounds: Longitude `[18.3, 19.0]`, Latitude `[-34.4, -33.5]`.
3. Coordinates do not hit Null-Island `[0, 0]`.

---

## 5. `RES-007`: Heritage Western Cape (HWC) Section 34 RFI & Legal Safe-Harbor Framework

### 5.1 The HWC Section 34 Data Access Problem
- **The Gap:** Heritage Western Cape (HWC) maintains a statutory register of declared heritage sites and Section 34 permit applications, but does not provide an automated public REST API exposing the construction age of every building in the Western Cape.
- **The Risk:** Without structure-specific construction year data, automated software cannot deterministically flag whether a building outside an HPOZ was erected in 1960 (>60 years, permit required) or 1970 (<60 years, permit exempt).

### 5.2 Formal HWC & CoCT RFI Protocol
To advance `RES-007`, the Town Planning Lead must execute the following structured Request for Information (RFI):
1. **Target Authorities:**
   - Heritage Western Cape (Chief Executive Officer / Heritage Officers Committee)
   - City of Cape Town Environmental Management Department: Heritage Resources Section (HRS)
2. **Data Assets Requested:**
   - CoCT Heritage Resources Inventory Database (incorporating structure-level gradings: Grade IIIA, IIIB, IIIC, and Proposed NCW).
   - Historical Building Plan Digitization Index (date of initial erection/plan approval).
3. **Licensing & Public Sector Reuse Agreement:**
   - Formal agreement governing the ingestion of heritage survey inventories into CapeWise under the Promotion of Administrative Justice Act (PAJA) and Spatial Data Infrastructure Act (Act 54 of 2003).

### 5.3 CapeWise Statutory Legal Disclaimer & Safe-Harbor Text
Pending complete property-level structure age integration, all UI screens (PropertyOverviewCard, MapPage, RightDetailDrawer) and exported Due Diligence PDF Dossiers must render the following non-negotiable safe-harbor notices:

#### A. UI Component Advisory Badge (Outside Mapped HPOZ)
```
[🏛️ Heritage: Outside Mapped HPOZ]
Advisory Notice: Age Unverified — Section 34 NHRA (60-year rule) applies province-wide.
Any structure older than 60 years requires a formal demolition/alteration permit from
Heritage Western Cape (HWC), regardless of overlay membership. Cadastral registration
date must not be substituted for construction year.
```

#### B. Institutional PDF Due Diligence Dossier Disclaimer
```
STATUTORY HERITAGE SCREENING NOTICE (ACT 25 OF 1999 & COCT MPBL §162):
1. MAPPED OVERLAY ZONES: This assessment evaluates parcel intersection against promulgated City of Cape
   Town Heritage Protection Overlay Zones (HPOZ) established under the City of Cape Town Municipal Planning
   By-Law. Parcels situated inside an HPOZ or within 50m of its boundary are subject to heightened municipal
   heritage development controls and advisory review.
2. GENERAL 60-YEAR PROTECTION: In terms of Section 34(1) of the National Heritage Resources Act (Act 25 of
   1999, NHRA), no person may alter or demolish any structure or part of a structure older than 60 years
   without a permit issued by Heritage Western Cape (HWC). This statutory requirement applies province-wide
   across all land parcels, irrespective of municipal zoning or HPOZ overlay status.
3. STRUCTURE AGE LIMITATION: Cadastral registration dates, deeds transfer dates, and title deed records
   reflect land survey and legal tenure history, NOT the physical year of building construction. CapeWise
   does not certify building age. A professional heritage practitioner or archival building plan inspection
   must be conducted prior to any demolition or structural renovation.
```

---

## 6. Spatial ETL Pipeline Specification

The ingestion pipeline converts raw municipal GIS layers into production-grade vector assets:

```mermaid
flowchart LR
    A["Raw CoCT HPOZ Layer (ESRI FeatureServer / Shapefile)"] --> B["GDAL/OGR Ingestion & Reprojection"]
    B --> C["Topology & Hygiene Validation Gates"]
    C -->|Pass| D["PostGIS Spatial Database (EPSG:4326 + EPSG:32734)"]
    C -->|Pass| E["PMTiles Vector Tile Archive (tippecanoe)"]
    C -->|Pass| F["Static GeoJSON Seed (src/data/)"]
    C -->|Fail| Q["Quarantine Log & Alert (No fabricated data)"]
```

### 6.1 Coordinate Reference System (CRS) Invariants
1. **Interchange & Storage CRS:** Standard EPSG:4326 (WGS 84).
2. **Axis Ordering:** Strictly `[longitude, latitude]` conforming to RFC 7946.
3. **Metric Calculation Projection:** South African Hartebeesthoek94 / Lo19 (EPSG:2052) or Lo21 (EPSG:2053), or WGS 84 / UTM Zone 34S (EPSG:32734) for surveyor-grade distance/buffer computations (`QDR-071`).

### 6.2 Data Quality & Hygiene Validation Gates

| Gate ID | Quality Control Gate | Execution Method | Pass Criteria | Failure Action |
|---|---|---|---|---|
| **GATE-ETL-01** | Null-Island & Bounding Box Check | Coordinate bounds clamp | Longitude: `18.25` to `19.05`<br>Latitude: `-34.40` to `-33.45` | Drop feature; flag in quarantine log |
| **GATE-ETL-02** | Topological Validity Check | `ST_IsValid(geom)` / `turf.kinks()` | `ST_IsValid = true`, zero self-intersections | Apply `ST_MakeValid()` or quarantine |
| **GATE-ETL-03** | RFC 7946 Polygon Ring Winding | OGR winding validator | Exterior ring counter-clockwise; interior rings clockwise | Reverse ring orientation automatically |
| **GATE-ETL-04** | Precision & Simplification Tolerance | Douglas-Peucker simplification | Vertex tolerance <= `0.00001` degrees (~1.1m) to preserve cadastre alignment | Reject over-simplified geometry |
| **GATE-ETL-05** | Multipart Geometry Decoupling | `ST_Dump(geom)` | MultiPolygons decomposed into discrete Polygon features with shared `zoneId` | Convert multi-geometries to discrete records |

### 6.3 GDAL / OGR Processing Recipe

```bash
#!/usr/bin/env bash
set -euo pipefail

# 1. Download raw municipal layer via OGR from ArcGIS REST endpoint
ogr2ogr \
  -f "GeoJSON" \
  -t_srs "EPSG:4326" \
  -s_srs "EPSG:4326" \
  -lco COORDINATE_PRECISION=6 \
  -lco RFC7946=YES \
  src/data/coctHeritageBoundaries.promulgated.geojson \
  "https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Heritage_Protection_Overlay_Zones/FeatureServer/0/query?where=1%3D1&outFields=*&f=json" \
  Opendata

# 2. Compile PMTiles archive for scale-gated map rendering (Zoom 10 to 18)
tippecanoe \
  -o public/tiles/heritage_protection.pmtiles \
  -zg \
  --minimum-zoom=10 \
  --maximum-zoom=18 \
  --layer=heritage_protection \
  --drop-densest-as-needed \
  --extend-zooms-if-still-dropping \
  src/data/coctHeritageBoundaries.promulgated.geojson
```

### 6.4 Target PostGIS Relational Schema

```sql
-- Migration: Add planning_heritage_overlay_zones table
CREATE TABLE IF NOT EXISTS public.planning_heritage_overlay_zones (
    id VARCHAR(64) PRIMARY KEY,
    zone_name VARCHAR(255) NOT NULL,
    grading VARCHAR(32) NOT NULL,
    protection_tier VARCHAR(32) NOT NULL,
    proclamation_gazette VARCHAR(255) NOT NULL,
    regulatory_notice TEXT NOT NULL,
    effective_date DATE,
    source_url VARCHAR(512),
    retrieved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    geom GEOMETRY(Polygon, 4326) NOT NULL
);

-- GiST spatial index on WGS84 interchange geometry
CREATE INDEX IF NOT EXISTS idx_hpoz_geom 
ON public.planning_heritage_overlay_zones USING GIST (geom);

-- Statutory evaluation query with true metric buffer via UTM Zone 34S (EPSG:32734)
-- QDR-071 & QDR-083 compliant
CREATE OR REPLACE FUNCTION public.evaluate_parcel_heritage_status(
    p_lng DOUBLE PRECISION,
    p_lat DOUBLE PRECISION
)
RETURNS TABLE (
    status VARCHAR(32),
    zone_id VARCHAR(64),
    zone_name VARCHAR(255),
    grade VARCHAR(32),
    protection_tier VARCHAR(32),
    distance_meters DOUBLE PRECISION,
    permit_required BOOLEAN,
    advisory_review BOOLEAN,
    proclamation_gazette VARCHAR(255)
) AS $$
DECLARE
    v_eval_pt GEOMETRY;
    v_eval_pt_utm GEOMETRY;
BEGIN
    v_eval_pt := ST_SetSRID(ST_Point(p_lng, p_lat), 4326);
    v_eval_pt_utm := ST_Transform(v_eval_pt, 32734);

    -- 1. Check exact intersection inside HPOZ polygon
    RETURN QUERY
    SELECT 
        'TRIGGERED'::VARCHAR(32) AS status,
        h.id AS zone_id,
        h.zone_name,
        h.grading AS grade,
        h.protection_tier,
        0.0::DOUBLE PRECISION AS distance_meters,
        TRUE AS permit_required,
        TRUE AS advisory_review,
        h.proclamation_gazette
    FROM public.planning_heritage_overlay_zones h
    WHERE ST_Contains(h.geom, v_eval_pt)
    LIMIT 1;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 2. Check 50m statutory metric proximity buffer (EPSG:32734)
    RETURN QUERY
    SELECT 
        'BUFFER_PROXIMITY'::VARCHAR(32) AS status,
        h.id AS zone_id,
        h.zone_name,
        h.grading AS grade,
        h.protection_tier,
        ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) AS distance_meters,
        FALSE AS permit_required,
        TRUE AS advisory_review,
        h.proclamation_gazette
    FROM public.planning_heritage_overlay_zones h
    WHERE ST_DWithin(v_eval_pt_utm, ST_Transform(h.geom, 32734), 50.0)
    ORDER BY ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) ASC
    LIMIT 1;

    IF FOUND THEN
        RETURN;
    END IF;

    -- 3. Outside mapped HPOZ: QDR-083 OUTSIDE_MAPPED_HPOZ with nearest distance
    RETURN QUERY
    SELECT 
        'OUTSIDE_MAPPED_HPOZ'::VARCHAR(32) AS status,
        NULL::VARCHAR(64) AS zone_id,
        NULL::VARCHAR(255) AS zone_name,
        NULL::VARCHAR(32) AS grade,
        NULL::VARCHAR(32) AS protection_tier,
        ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) AS distance_meters,
        FALSE AS permit_required,
        FALSE AS advisory_review,
        NULL::VARCHAR(255) AS proclamation_gazette
    FROM public.planning_heritage_overlay_zones h
    ORDER BY ST_Distance(v_eval_pt_utm, ST_Transform(h.geom, 32734)) ASC
    LIMIT 1;
END;
$$ LANGUAGE plpgsql STABLE;
```

---

## 7. TypeScript Interface Contract for HeritageService

The updated contract upgrades `HeritageStatusResult` from the legacy four-state model to the QDR-083 tri-state statutory representation, maintaining backward-compatible shims for legacy callers.

```typescript
/**
 * ============================================================
 * FILE: src/types/heritage.ts
 * PURPOSE:
 *   Domain interfaces for Heritage Protection Overlay Zones (HPOZ)
 *   and Section 34 NHRA statutory screening.
 * ============================================================
 */

export type HeritageVerdict = 
  | 'TRIGGERED'              // Inside promulgated HPOZ polygon
  | 'BUFFER_PROXIMITY'       // Within 50m statutory review buffer
  | 'OUTSIDE_MAPPED_HPOZ'    // Beyond 50m; Section 34 general rule applies
  | 'UNKNOWN';               // Uninitialized [0, 0] or invalid coordinates

export type Section34RuleStatus = 
  | 'TRIGGERED_HPOZ'                     // Mapped HPOZ controls active
  | 'TRIGGERED_PROXIMITY'                // 50m buffer advisory review active
  | 'UNVERIFIED_60YR_STATUTORY_RULE';    // Province-wide 60-year structure rule applies

export type HeritageGrading = 
  | 'Grade 1'     // National Heritage Site (SAHRA approval required)
  | 'Grade 2'     // Provincial Heritage Site (HWC approval required)
  | 'Grade 3A'    // High Local Significance (CoCT / HWC approval)
  | 'Grade 3B'    // Medium Local Significance (CoCT approval)
  | 'Grade 3C'    // Contextual Local Significance
  | 'NCW'         // Not Conservation-Worthy
  | 'Ungraded';   // Pending survey

export type HeritageProtectionTier = 'National' | 'Provincial' | 'Local';

export type HeritagePermitAuthority = 'SAHRA' | 'HWC' | 'COCT' | 'JOINT_HWC_COCT';

export interface HeritageStatutoryCitation {
  statute: string;          // e.g. "National Heritage Resources Act (Act 25 of 1999)"
  section: string;          // e.g. "Section 34(1)" or "CoCT MPBL §162"
  gazetteNotice?: string;   // e.g. "Provincial Gazette 7522 (Notice 2015/112)"
  authority: HeritagePermitAuthority;
}

export interface HeritageEvaluationResult {
  /** Canonical statutory verdict under QDR-083 */
  verdict: HeritageVerdict;

  /** General Section 34 NHRA applicability classification */
  section34Status: Section34RuleStatus;

  /** Identifier of the intersecting or nearest promulgated HPOZ precinct */
  zoneId: string | null;

  /** Human-readable zone name (e.g. "Bo-Kaap Historic Precinct") */
  zoneName: string | null;

  /** Statutory heritage grading */
  grade: HeritageGrading | null;

  /** Jurisdictional tier of protection */
  protectionTier: HeritageProtectionTier | null;

  /** True if formal permit required from HWC or Council prior to alterations */
  permitRequired: boolean;

  /** True if development requires heritage advisory review or visual impact study */
  advisoryReview: boolean;

  /** Geodesic distance in meters to nearest promulgated HPOZ boundary (0 if inside) */
  distanceMeters: number;

  /** Mandatory non-negotiable statutory disclosure notice */
  statutoryAdvisory: string;

  /** Full statutory legal citations for due diligence reporting */
  citations: HeritageStatutoryCitation[];

  /** Backward-compatible legacy status mapping */
  legacyStatus: 'inside' | 'buffer_50m' | 'clear' | 'unknown';
}

/**
 * Service Contract for Heritage Evaluation
 */
export interface IHeritageService {
  /**
   * Evaluates coordinate against promulgated HPOZ polygons and Section 34 criteria.
   * Enforces EPSG:4326, guards against Null Island [0, 0], and never throws on bad inputs.
   */
  evaluateCoordinate(lngLat: [number, number] | { lat: number; lng: number } | null | undefined): HeritageEvaluationResult;

  /**
   * Evaluates an Erf parcel boundary GeoJSON feature against HPOZ polygons.
   */
  evaluateParcelGeometry(feature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>): HeritageEvaluationResult;

  /**
   * Returns complete Promulgated HPOZ GeoJSON FeatureCollection for MapLibre rendering.
   */
  getHeritageBoundariesGeoJson(): GeoJSON.FeatureCollection<GeoJSON.Polygon>;
}
```

---

## 8. Layer Registry & MapPage Reconciliation Plan

To resolve the MapLibre layer rendering disconnect, the following modifications must be executed during implementation:

1. **`src/registry/mapLayerRegistry.ts`:**
   - Confirm canonical ID `heritage_protection`.
   - Maintain alias list: `aliases: ['heritage_protection_overlay', 'hpoz', 'coct_hpoz']`.
   - Update data reference to point to promulgated dataset rather than synthetic stubs.

2. **`src/pages/app/MapPage.tsx`:**
   - **Line 5400 Fix:** Update active layers condition from:
     ```tsx
     {activeLayers.includes('heritage_protection_overlay') && (
     ```
     to:
     ```tsx
     {activeLayers.some(id => resolveCanonicalId(id) === 'heritage_protection') && (
     ```
   - **Line 1355 Fix:** Replace local dummy `heritageOverlayGeoJson` with:
     ```tsx
     const heritageOverlayGeoJson = useMemo(() => {
       return HeritageService.getHeritageBoundariesGeoJson();
     }, []);
     ```

3. **`src/components/property/PropertyOverviewCard.tsx`:**
   - Update `heritageStatus` rendering:
     * When `verdict === 'TRIGGERED'`: Render Amber-600 badge `🏛️ HPOZ: ${zoneName} (${grade})`.
     * When `verdict === 'BUFFER_PROXIMITY'`: Render Yellow-600 badge `🏛️ Near HPOZ (50m Buffer)`.
     * When `verdict === 'OUTSIDE_MAPPED_HPOZ'`: Render Surface Slate badge `🏛️ Outside Mapped HPOZ` with tooltip containing the Section 34 NHRA 60-year statutory notice.
     * **Prohibition:** Never suppress the badge or emit a green "Clear" badge.

---

## 9. Prerequisite Clearance Checklist (Definition of Ready)

Before PBI-013 can be promoted from `§1.C RESEARCH FIRST` to `§1.A NOW READY`, the following gates must be formally satisfied:

| Gate | Verification Check | Required Evidence | Target Role |
|---|---|---|---|
| **G-0.1** | `DATA-006` Dataset Acquisition | Raw CoCT HPOZ GeoJSON/Shapefile retrieved with verified coverage of all metropolitan precincts. | Senior GIS Architect |
| **G-0.2** | Spatial Licensing Verification | Written confirmation that CoCT Open Data Policy terms permit value-add derivative transformation. | Compliance Counsel |
| **G-0.3** | Coordinate & Topology Gate | Automated GDAL script passes GATE-ETL-01 through GATE-ETL-05 (EPSG:4326, valid rings, no self-intersections). | GIS Data Steward |
| **G-0.4** | `RES-007` Legal Safe-Harbor Text | Written sign-off by South African legal counsel on the Section 34 NHRA advisory text in §5.3. | Legal Counsel |
| **G-0.5** | MapLibre Layer ID Reconciliation | `resolveCanonicalId` wiring verified; MapPage confirmed rendering promulgated boundaries. | Frontend Architect |
| **G-0.6** | TDD Test Suite Authoring | Executable test suite `scripts/pbi013.heritage_screener.test.ts` authored using `node:test` covering all four verdicts. | QA Lead |

---

*End of Prerequisite Specification — PBI-013 / FEAT-PLAN-002*
