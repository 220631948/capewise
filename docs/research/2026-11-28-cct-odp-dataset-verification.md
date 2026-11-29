<!--
FILE: docs/research/2026-11-28-cct-odp-dataset-verification.md
PURPOSE: Verified evidence for City of Cape Town Open Data Portal (ODP) datasets relevant to CapeWise property intelligence. Confirms which datasets are publicly accessible as live ArcGIS FeatureServers, which address/parcel datasets exist, and which data gaps (zoning regulation text FAR/height/setbacks) require separate document integration.
LAST-VERIFIED: 2026-11-28
CHANGE NOTES:
  - 2026-11-28: Initial verification. Confirmed Street Address Numbers layer (ODP_SPLIT_6/layer 1) is live and queryable with verified address fields. Confirmed Zoning FeatureServer layer has 10 fields with NO FAR/height/setback attributes. Confirmed 12/13 ODP_SPLIT services return HTTP 200. Reviewed CCT Terms of Use.
-->

# CCT Open Data Portal Dataset Verification — 2026-11-28

## Evidence Summary

This document records verified findings from direct inspection of the City of Cape Town Open Data Portal (ODP) ArcGIS Hub catalog API and FeatureServers. All claims are source-backed with URLs, response codes, and field names observed live. Nothing here is inferred from screenshots or marketing claims.

## Verified: Street Address Numbers (Address Points Available)

| Field | Value |
|---|---|
| Dataset | Street Address Numbers |
| Service URL | `esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/1` |
| Geometry | `esriGeometryPoint` |
| Fields | 12 |
| Modified | 2026-05-28 |
| Status | **Live — HTTP 200 OK** |

**Address layer field names verified live:**
`OBJECTID`, `ADR_NO` (Address Number), `ADR_NO_PRF`, `ADR_NO_SFX`, `STR_NAME` (Street Name), `LU_STR_NAME_TYPE`, `OFC_SBRB_NAME` (Official Suburb Name), `LU_LIFE_CL_STG_KEY`, `LU_ADR_STS_KEY` (Address Status), `LU_ADR_TYPE_KEY` (Address Type), `SL_CMPL_EST_KEY`, `FULL_ADR` (Full Address)

**Sample query result verified live** (`query?where=1=1&outFields=FULL_ADR,STR_NAME,ADR_NO,OFC_SBRB_NAME,LU_ADR_STS_KEY&resultRecordCount=5`):
- `2 SURF Way KOMMETJIE` | SURF | 2 | KOMMETJIE | status: 1
- `1 DIEMAR Road KOMMETJIE` | DIEMAR | 1 | KOMMETJIE | status: 1
- `3 DIEMAR Road KOMMETJIE` | DIEMAR | 3 | KOMMETJIE | status: 3

**CapeWise implication:** Verified erf address points ARE available from CCT ODP. The `cctOpenDataClient.ts` 3-tier architecture (Tier 1 LRU cache, Tier 2 `CADASTRE_PARCELS_STORE`, Tier 3 live CoCT ODP FeatureServers) can be extended to query address points. The existing client already has `getLiveErfRecord` / `getLiveErfRecordById` / `getDynamicFallbackRecord` patterns that can be reused.

## Verified: Zoning Layer — Regulation Text Gap Confirmed

| Field | Value |
|---|---|
| Service URL | `services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer` |
| Layer | Zoning, ID 0, `esriGeometryPolygon` |
| Field count | 10 |
| Modified | 2026-06-18 |
| Status | **Live — HTTP 200 OK** |

**Zoning layer field names verified live (NONE contain FAR/height/setback):**
`OBJECTID`, `SL_LAND_PRCL_KEY`, `SG26_CODE`, `LU_IZNG_CD_KEY`, `INT_ZONE_VALUE`, `INT_ZONE_CODE`, `INT_ZONE_DESC`, `LU_LGL_STS_KEY`, `Shape__Area`, `Shape__Length`

**Sample query result verified live:**
- Zone: `GR1` | General Residential 1 : Group Housing | SG26: C0160038000012590000000000
- Zone: `R2` | Residential 2 : Incremental Housing | SG26: C016003800002668000000000

**CapeWise implication:** Zoning codes and descriptions are available, but **zoning regulation text (FAR, height restrictions, setbacks) is NOT available as GIS attributes.** This is a confirmed gap. Development capacity calculations (FAR × parcel area, height envelope) require separate zoning regulation document integration — cannot be derived from the Zoning FeatureServer alone.

## Verified: ODP_SPLIT Service Health

Checked 2026-11-28 using Python `urllib.request` with 10s connect timeout:

| Split Service | Status |
|---|---|
| ODP_SPLIT_1 | ConnectionResetError |
| ODP_SPLIT_2 through ODP_SPLIT_13 | HTTP 200 OK (12 services) |

**CapeWise implication:** 12/13 ODP_SPLIT services are operational. This contradicts the `cctOpenDataClient.ts` change note (2026-09-04) stating citymaps EGISViewer MapServer 57/59 returned "499 Token Required / 500 Service not started" — those have been repointed to live CoCT Open Data Portal FeatureServers on `services6.arcgis.com`. ODP_SPLIT_1 remains unreachable but is not required for the verified datasets above (Land Parcels and Zoning are on `services6.arcgis.com`, Street Address Numbers is on ODP_SPLIT_6 which is healthy).

## Reviewed: CCT Terms of Use

| Field | Value |
|---|---|
| URL | `https://www.capetown.gov.za/general/city-of-cape-town-open-data-terms-of-use/` |
| Accessible | Yes |
| Key terms observed | Data made available "without any remuneration" (free of charge); City "explicitly disclaims any representations and warranties, including, without limitation, the implied warranties of merchantability and fitness for a particular purpose" |
| Related documents | ESRI Master Agreement, Open Data Policy (03/12/2020) |
| Status | **Reviewed — commercial-use permissions not fully extracted** |

**CapeWise implication:** Terms indicate data is free of charge but provided "as is" with no warranties. Full Terms of Use document was not fully extracted (JavaScript-dependent rendering). Commercial-use permissions should be confirmed before product launch. Attribution ("City of Cape Town Open Data Portal") recommended.

## Datasets Confirmed Not Available as Standalone ODP Datasets

| Dataset | Status | Evidence |
|---|---|---|
| General Valuation Roll | Not found | Searched ODP catalog (267 datasets); no "General Valuation Roll" or "GVR" dataset |
| Zoning regulation text (FAR, height, setbacks) | Confirmed gap | Zoning layer has 10 fields, none contain regulation text |
| Municipal arrears by property | Not found | "Home ownership and rental - billing and arrear" found as template only, not live Feature Service |
| Electricity capacity/demand by area | Not found | "Electricity Voltage dips" (Excel) found but not spatial capacity data |
| Water infrastructure spatial | Not found | "Water consumption" (Excel) found but not spatial network data |
| Fire incidents | Not found | Not in catalog sample |
| Rainfall | Not found | Not in catalog sample |

## Data Readiness for CapeWise Features

| Feature | Data availability | Readiness | Source |
|---|---|---|---|
| Erf boundary display | Land Parcels Feature Server | High | ODP |
| Property address search | Street Address Numbers Feature Server (ODP_SPLIT_6/layer 1) | High | ODP — verified address fields |
| Valuation per suburb | Valuations Suburbs Feature Server | High | ODP |
| Zoning per parcel | Zoning Feature Server | High | ODP |
| Zoning regulation text (FAR, height, setbacks) | Not available as GIS attributes | Low | Requires separate document integration |
| Development zones | Urban Development Zones, Overlay Zones | High | ODP |
| Neighbourhood demographics | Population Estimates, Household Survey | High | ODP |
| Transport accessibility | Minibus Taxi Fares, PT Zones | Medium | ODP |
| Municipal arrears | Billing and arrear (template only) | Low | ODP (not live service) |

## Evidence IDs

| Evidence ID | Source | Access Date | Confidence | Limitations |
|---|---|---|---|---|
| RES-ODP-001 | `esapqa.capetown.gov.za/.../ODP_SPLIT_6/FeatureServer/1` (Street Address Numbers) | 2026-11-28 | Verified | Service health confirmed HTTP 200; sample query returned 5 live records |
| RES-ODP-002 | `services6.arcgis.com/.../Zoning/FeatureServer/0` (Zoning) | 2026-11-28 | Verified | 10 fields confirmed; no FAR/height/setback; sample records returned |
| RES-ODP-003 | ODP_SPLIT service health check (13 services) | 2026-11-28 | Verified | 12/13 HTTP 200; ODP_SPLIT_1 ConnectionResetError |
| RES-ODP-004 | CCT Terms of Use page | 2026-11-28 | Partial | Full terms not extracted (JS-dependent rendering); commercial-use permissions not fully confirmed |

## Related Existing Documents

- `docs/competitive/cape-town-competitors.md` — CoCT CityMap architecture and vulnerability audit
- `docs/research/RES-026-open-free-geo-mcp-evaluation.md` — Open/free geo MCP evaluation
- `docs/research/RES-028-cadastral-municipal-reuse-rights.md` — CSG / CoCT Policy 27781 data rights
- `src/source_connectors/cctOpenDataClient.ts` — Existing CCT ODP client (3-tier cadastre architecture)

## Proposed Application

1. Extend `cctOpenDataClient.ts` to query Street Address Numbers (ODP_SPLIT_6/layer 1) for verified address-point lookup, reusing the existing `getLiveErfRecord` pattern.
2. Do NOT attempt to derive FAR/height/setback from the Zoning FeatureServer — regulation text is not present as GIS attributes. Plan separate zoning regulation document integration.
3. Depend on ODP_SPLIT_6 being healthy for address-point queries; ODP_SPLIT_1 unreachable but not required for verified datasets.
4. Review full CCT Terms of Use before commercial product launch; add attribution and "as is" disclaimer.
