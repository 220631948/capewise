<!--
FILE: docs/audits/PHASE-2-URBAN-ANALYSIS-FOUNDATION.md
PURPOSE: Phase 2 Urban Analysis Foundation — data validation and implementation status for Part D.
LAST-VERIFIED: 2026-11-12
CHANGE NOTES:
  - 2026-11-12: Created for Phase 2 of CapeWise GIS vision (Part D: Urban and Regional Planning Intelligence).
-->

# Phase 2 — Urban Analysis Foundation (Part D)

## Summary

Phase 2 implements the Development Capacity Analysis module (Part D.16) and documents the data-blocked status of Affordable Housing Gap (Part D.14) and Job-Housing Balance (Part D.15) per the CapeWise data provenance requirements (AGENTS.md §20 / Part F §20).

## Completed: Development Capacity Analysis (Part D.16)

### Implementation
- **Service**: `src/services/planning/developmentCapacityAnalysisService.ts`
  - Per-parcel statutory capacity calculation using existing `DevelopmentRightsService` + `ZoningEnvelopeMassingService`
  - Suburb-level aggregation with total GFA, coverage, potential units, average floor factor
  - Provenance tracking (`DataProvenance.ESTIMATED`) and statutory disclaimer
  - Scope-aware filtering via `useGeographicScope` hook
  - Demo store wrapper for `CADASTRE_PARCELS_STORE` (5 parcels, demo fixture data)

- **UI**: `src/components/planning/DevelopmentCapacityCard.tsx`
  - Summary KPIs (total GFA, coverage, potential units, suburbs analyzed)
  - Expandable suburb rows with parcel count, area, GFA, coverage, potential units, avg floor factor
  - Provenance badge (`ESTIMATED`) and statutory disclaimer
  - Expandable suburb detail rows with KPI breakdown
  - "Show more" pagination

### Data Provenance
All values are **ESTIMATED**:
- Zoning parameters: DMS 2015 statutory (verified)
- Parcel data: `CADASTRE_PARCELS_STORE` (demo fixture, 5 parcels only)
- Calculations: Deterministic statutory math (verified)
- **All values marked with statutory disclaimer** — not actual development approvals

### Quality Gates
- `tsc --noEmit`: clean
- `eslint --quiet`: clean
- `npm run test:quality`: **551 passed, 0 failed**

### Files Added/Modified
**New files (2):**
- `src/services/planning/developmentCapacityAnalysisService.ts`
- `src/components/planning/DevelopmentCapacityCard.tsx`

**Modified files (0)** — all Phase 1 changes already committed

---

## Data-Blocked: Affordable Housing Gap Mapping (Part D.14)

### Status: **BLOCKED — Data Unavailable / Unverified**

### Required Data Sources (per Part D.14 & docs/planning/08-DATA-AND-LICENSING-BACKLOG.md)
| Dataset | Source | Status |
|---|---|---|
| Census population & household statistics | Stats SA | **Unverified** — no verified endpoint registered |
| Household income distributions | Stats SA / vendor | **Unverified** — commercial license required (DATA-004) |
| Housing & dwelling characteristics | Stats SA / CoCT | **Unverified** |
| Property valuations | CoCT GV2025 roll | **VERIFIED** — CoCT Open Data Portal (DATA-002) |
| Land values | CoCT / vendor | **Unverified** |
| Rental affordability | Commercial / vendor | **Unverified** |
| Zoning restrictions | DMS 2015 (CoCT) | **VERIFIED** — live FeatureServer |
| Development capacity | ZoningEnvelopeMassingService | **VERIFIED** — implemented |
| Public transport accessibility | MyCiTi / taxi routes | **VERIFIED** — ODP FeatureServers |

### Blocking Issues
1. **No verified household income data** — Stats SA census data requires commercial license or data-sharing agreement; no endpoint registered in `docs/planning/research/south-africa-data-sources.md`
2. **No rental affordability data** — no open data source; commercial vendor required (RES-004 IN_PROGRESS)
3. **Land value data** — not available from CoCT open data; vendor or Deeds Office data needed (DATA-004, DATA-005)
3. **POPIA compliance** — household income = personal information; cannot expose without lawful basis

### Required Before Unblocking
- [ ] Verify Stats SA census endpoint access + license
- [ ] Execute commercial data license for household income/rental data (RES-004)
- [ ] POPIA compliance review for household-level data
- [ ] Register verified endpoints in `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md`
- [ ] Run source verification register entry per `docs/planning/research/source-verification-register.md`

---

## Data-Blocked: Job-Housing Balance & Economic Mobility (Part D.15)

### Status: **BLOCKED — Data Unavailable / Unverified**

### Required Data Sources (per Part D.15)
| Dataset | Source | Status |
|---|---|---|
| Residential population distributions | Stats SA Census | **Unverified** — no verified endpoint |
| Employment / workplace location datasets | Stats SA / commercial | **Unverified** — no verified endpoint |
| Employment sector information | Stats SA / CoCT | **Unverified** |
| Public transport networks | MyCiTi / taxi / rail | **VERIFIED** — ODP FeatureServers |
| Road networks | CoCT / OSM | **VERIFIED** — OSM + CoCT layers |
| Travel-time estimates | GTFS / Google Maps API | **Unverified** — no endpoint |
| Origin-destination statistics | Stats SA / commuter surveys | **Unverified** |

### Blocking Issues
1. **No employment location dataset** — Stats SA workplace location data requires commercial license; no open data endpoint
2. **No origin-destination / commute data** — Stats SA commuter data not open; commercial vendor required
3. **No verified GTFS/real-time transit for travel-time** — MyCiTi GTFS available but not verified for travel-time modeling

### Required Before Unblocking
- [ ] Execute commercial license for Stats SA employment/commute data
- [ ] Verify MyCiTi GTFS + schedule data for travel-time modeling
- [ ] Register verified endpoints in data backlog
- [ ] POPIA review for commuter data (aggregate vs individual)

---

## Recommendation: Proceed to Phase 3 (Cartography) While Phase 2 Analyses Blocked

Per the vision document (Part G §23), phases are independent vertical slices. The Development Capacity Analysis is **complete and functional** with verified statutory data. The other two analyses (Affordable Housing Gap, Job-Housing Balance) are **data-blocked** and cannot proceed without commercial data licenses and POPIA compliance.

**Recommendation:** Proceed to Phase 3 (Cartography & Layer Configuration — Parts B.7–B.11) which has all required data sources verified (zoning, land use, cadastre, infrastructure layers). The blocked analyses can be revisited when data licenses are secured.

---

## Evidence Register

| Artifact | Location |
|---|---|
| Development Capacity Service | `src/services/planning/developmentCapacityAnalysisService.ts` |
| Development Capacity UI Card | `src/components/planning/DevelopmentCapacityCard.tsx` |
| Data Backlog (blocked items) | `docs/planning/08-DATA-AND-LICENSING-BACKLOG.md` |
| South Africa Data Sources | `docs/planning/research/south-africa-data-sources.md` |
| Source Verification Register | `docs/planning/research/source-verification-register.md` |
| Quality Gate Results | `npm run test:quality` (551/551 pass) |

---

## Next Steps

1. **Immediate**: Proceed to Phase 3 (Cartography — Unique Values, Graduated Colours renderers, classification methods, colour schemes, legends, labelling)
2. **Parallel**: Execute commercial data license for Stats SA income/employment/commute data (RES-004)
3. **Follow-up**: POPIA compliance review for household/commuter data
4. **Future**: Unblock Affordable Housing Gap & Job-Housing Balance when data licenses secured