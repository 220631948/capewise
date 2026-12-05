<!--
FILE: docs/research/2026-11-28-cct-odp-spec-reconciliation.md
PURPOSE: Reconciles verified CCT ODP dataset findings (2026-11-28-cct-odp-dataset-verification.md) against existing CapeWise feature specifications and the cctOpenDataClient implementation. Identifies what is implemented, what is verifiable, and what requires separate document integration.
LAST-VERIFIED: 2026-11-28
CHANGE NOTES:
  - 2026-11-28: Initial reconciliation. Maps verified address-point availability and zoning regulation-text gap to FEAT-PERM-001/002/003 and cctOpenDataClient Tier 3.
-->

# CCT ODP Dataset Verification — Feature Spec Reconciliation

## Purpose

Maps verified CCT Open Data Portal findings to existing CapeWise feature specifications and the `cctOpenDataClient.ts` implementation. Distinguishes:
- **Implemented** — working code exists in the repository
- **Verifiable** — data confirmed available from CCT ODP, can be wired to live FeatureServers
- **Gap** — data not available from CCT ODP GIS attributes; requires separate document integration
- **Not available** — dataset not found in ODP catalog

## Verified Findings → Specification Mapping

### Finding 1: Street Address Numbers — Verified Available

**Evidence:** `RES-ODP-001` — `esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1`
- Point geometry, 12 fields including `ADR_NO`, `STR_NAME`, `FULL_ADR`, `OFC_SBRB_NAME`, `LU_ADR_STS_KEY`
- Sample query returned 5 live records (e.g., "2 SURF Way KOMMETJIE", "1 DIEMAR Road KOMMETJIE")
- Service health: HTTP 200 OK (ODP_SPLIT_6)

**Specification mapping:**

| Spec | Section | Requirement | Verified Data Available? | Gap |
|---|---|---|---|---|
| FEAT-PERM-001 | FR-PERM-001.1 | Resolve erf boundary polygon in EPSG:4326 | Partial — Land Parcels available; address points now verified | Address points not yet wired to live service (Tier 2 is DEMO_FIXTURE_CADASTRE) |
| FEAT-PERM-001 | FR-PERM-001.2 | Spatial point-in-polygon against CoCT Zoning Layer | Verified — Zoning FeatureServer live | None for zone code; FAR/height/setback missing (see Finding 2) |
| FEAT-PERM-001 | FR-PERM-001.3 | Display human-readable zone title | Verified — `INT_ZONE_DESC` available | None |
| FEAT-PERM-002 | — | Departure risk / delta calculation | Partial — zone codes available | Zoning regulation text (FAR/height/setback) not in GIS attributes |
| cctOpenDataClient.ts | Tier 3 | Live CoCT ODP FeatureServer queries | Partial — parcels/zoning wired; address points NOT wired | Address points (ODP_SPLIT_6/layer 1) not yet implemented as Tier 3 query |

**Implementation opportunity:** Extend `cctOpenDataClient.ts` Tier 3 to query Street Address Numbers from ODP_SPLIT_6/layer 1, reusing the existing `getLiveErfRecord` / `queryCCTParcelsByCoords` patterns. This replaces the `DEMO_FIXTURE_CADASTRE` address fallback with live verified addresses.

### Finding 2: Zoning Regulation Text — Confirmed Gap

**Evidence:** `RES-ODP-002` — `services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0`
- 10 fields: `OBJECTID`, `SL_LAND_PRCL_KEY`, `SG26_CODE`, `LU_IZNG_CD_KEY`, `INT_ZONE_VALUE`, `INT_ZONE_CODE`, `INT_ZONE_DESC`, `LU_LGL_STS_KEY`, `Shape__Area`, `Shape__Length`
- **NONE** contain FAR, height restrictions, or setback values
- Sample records: `GR1` / `General Residential 1 : Group Housing`, `R2` / `Residential 2 : Incremental Housing`

**Specification mapping:**

| Spec | Section | Requirement | Verified Data Available? | Gap |
|---|---|---|---|---|
| FEAT-PERM-001 | FR-PERM-001.4 | Primary rights / consent uses matrix | Partial — zone codes available, but regulation text not in attributes | FAR, height, setbacks not derivable from Zoning FeatureServer |
| FEAT-PERM-002 | — | Departure delta / hard blocker | Partial — zone codes available | FAR/height/setback gaps prevent complete departure evaluation |
| FEAT-PERM-003 | — | Development opportunity matrix | Partial — zone codes available | Development capacity (FAR × area) cannot be calculated without regulation text |

**Implementation gap:** Development capacity analysis (FAR × parcel area, height envelope per parcel) requires zoning regulation text that is NOT available as GIS attributes. Separate zoning regulation document integration is required. This is a confirmed gap, not an implementation blocker for zone-code display.

### Finding 3: ODP_SPLIT Service Health — Mostly Healthy

**Evidence:** `RES-ODP-003` — 12/13 ODP_SPLIT services return HTTP 200 OK; ODP_SPLIT_1 returns ConnectionResetError

**Specification mapping:** No direct spec impact. Confirms Tier 3 live queries to `services6.arcgis.com` (Land Parcels, Zoning) and ODP_SPLIT_6 (Street Address Numbers) are viable.

### Finding 4: CCT Terms of Use — Reviewed

**Evidence:** `RES-ODP-004` — `https://www.capetown.gov.za/general/city-of-cape-town-open-data-terms-of-use/`
- Data available "without any remuneration" (free of charge)
- City "explicitly disclaims any representations and warranties"
- Full terms not extracted (JS-dependent rendering)

**Specification mapping:** No direct spec impact. Commercial-use permissions should be confirmed before product launch.

## cctOpenDataClient.ts Current State → Required Changes

### Current (verified from source inspection):

| Tier | Implementation | Data Source | Provenance |
|---|---|---|---|
| Tier 1 | LRU cache (`erfRecordCache`, `geoJsonQueryCache`) | In-memory | N/A (cache) |
| Tier 2 | `CADASTRE_PARCELS_STORE` (7 synthetic parcels) | Deterministic fixture | `DEMO_FIXTURE_CADASTRE` |
| Tier 3 | `queryCCTParcelsByCoords`, `queryCCTZoningByCoords`, `getLiveErfRecord` | `services6.arcgis.com` FeatureServers (parcels, zoning) | Live CoCT ODP |

### Missing (identified from verified research):

| Gap | Required Change | Evidence ID |
|---|---|---|
| Address points not queried from live service | Add Tier 3 query for ODP_SPLIT_6/layer 1 (Street Address Numbers) | RES-ODP-001 |
| Address fields not in `CadastreParcelRecord` interface | Consider extending interface with verified address fields | RES-ODP-001 |
| Zoning regulation text not available | Document as gap; plan separate regulation document integration | RES-ODP-002 |

## Traceability

| Evidence ID | Feature | Gap/Impact | Recommended Action |
|---|---|---|---|
| RES-ODP-001 | FEAT-PERM-001 FR-PERM-001.1 | Address points available but not wired to live service | Extend cctOpenDataClient.ts Tier 3 to query ODP_SPLIT_6/layer 1 |
| RES-ODP-002 | FEAT-PERM-001 FR-PERM-001.4 | Zoning regulation text not in GIS attributes | Separate zoning regulation document integration required |
| RES-ODP-003 | cctOpenDataClient.ts Tier 3 | Service health confirmed (12/13) | No action needed; ODP_SPLIT_6 healthy |
| RES-ODP-004 | Commercial launch | Terms of Use reviewed; commercial-use not fully confirmed | Review full Terms of Use before product launch |

## Related Existing Documents

- `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md` — FR-PERM-001.1 through FR-PERM-001.4
- `docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md` — Departure risk calculations
- `docs/features/permitwise/FEAT-PERM-003-development-opportunity-matrix.md` — Development opportunity matrix
- `docs/research/2026-11-28-cct-odp-dataset-verification.md` — Primary verification evidence
- `src/source_connectors/cctOpenDataClient.ts` — Existing CCT ODP client (Tier 1-3 architecture)
- `docs/research/RES-028-cadastral-municipal-reuse-rights.md` — CSG / CoCT Policy 27781 data rights

## Evidence Register Cross-References

| Evidence ID | Source URL | Access Date | Confidence |
|---|---|---|---|
| RES-ODP-001 | `esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1` | 2026-11-28 | Verified |
| RES-ODP-002 | `services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0` | 2026-11-28 | Verified |
| RES-ODP-003 | ODP_SPLIT_1 through ODP_SPLIT_13 health check | 2026-11-28 | Verified |
| RES-ODP-004 | CCT Terms of Use page | 2026-11-28 | Partial |
