<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/README.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CapeWise Solar & Storage Intelligence | Open-Data/OSINT Implementation Pack

**Version:** 0.1 planning + reference simulator  
**Evidence checked:** 2026-10-20 (Africa/Johannesburg)  
**Status:** DESIGN READY; not deployed, not integrated with the CapeWise repository; source licensing and technical validation remain release gates.  
**Geographic scope:** City of Cape Town first; Western Cape and South Africa next.  
**Data policy:** Open data / OSINT only, with *commercial-compatible rights confirmed per dataset*. Public availability alone is insufficient.

## What is in this package

| File | Purpose |
|---|---|
| `01_PRODUCT_AND_DELIVERY.md` | User journeys, MVP decisions, scope, enhancements and milestone backlog |
| `02_DATA_AND_LICENSING.md` | Detailed source registry, licence gate, retrieval rules, provider links |
| `03_ARCHITECTURE_AND_SCHEMA.md` | Suggested CapeWise stack, data model, endpoints, workflows, tenancy |
| `04_MODELS_AND_ACCEPTANCE.md` | Rooftop/shadow/PV/TOU/storage mathematics and acceptance tests |
| `05_REGULATORY_HUB.md` | Location-aware legislation, connection approvals, tariffs/tax/land-use |
| `06_AGENT_MASTER_PROMPT.md` | Copy/paste multi-agent execution prompt with human approval gates |
| `07_BACKLOG_AND_QA.md` | Prioritized implementation tickets, tests, risks and go/no-go |
| `08_SOURCES_AND_EVIDENCE.md` | Official reference register, freshness and conflicts |
| `starter/solar_dispatch.py` | Runnable *illustrative* hourly PV + battery dispatch and billing simulator |
| `starter/test_solar_dispatch.py` | Python standard-library tests for core invariants |
| `examples/scenario.json` | Synthetic, non-official input for the reference simulator |

## User-facing product

**Property search → Suitability → Temporal shade → PV output → Battery+tariff scenarios → Permissions/evidence → Investor report.**

The pilot is an evidence-based desktop/mobile property solar-screening report rather than an automatically approved design. **No claim** of structural suitability, grid spare capacity, compliance, installed system performance or guaranteed return may be inferred from remote sensing alone.

### First commercially usable slice (MVP)

1. Select/search a location; determine supply-authority *only if verified*, else ask customer.
2. Show building outline from licence-compatible Open Buildings/OSM with confidence; allow user-drawn roof outline.
3. Capture roof usable area, orientation, slope and obstructions as **assumptions** if not directly measured.
4. Obtain PV yield from PVGIS, with API/version pinning, caching and source metadata.
5. Import a customer-provided electricity CSV or use a clearly labelled example/assumed load profile.
6. Compare no PV, PV-only, and PV+battery on compatible tariff assumptions; include charge/discharge losses, fixed fees and financing inputs.
7. Display planning, heritage, SSEG and provider-specific connection checklist with official outbound citations, not automated legal approvals.
8. Export a dated, versioned screening report with **OPEN DATA/OSINT** provenance, uncertainties and recommended professional checks.

### Important decisions already resolved

- **No SAPVIA member-only provincial series, no purchased GeoTerra Image data, no restricted City LiDAR reproduction.**
- **Open Buildings temporal height raster is NOT a detailed 3D roof mesh**: treat it as neighborhood obstacle context only until validation.
- **City service vs Eskom distribution service** must be a first-class input. The municipality boundary does not prove the electricity distributor.
- **Public vs open-licensed:** public website + REST endpoint does not establish commercial reuse rights.
- **PVGIS release notes:** 2026-10-19 changed POST parameter placement; 2026-07-23 changed JSON naming. Verify the live OpenAPI schema and responses before writing adapters.
- **No repo writes** are included here; repository listing through the connected GitHub access yielded no accessible repositories for inspection.

## Local reference simulator

Requires Python 3.10+, standard library only:

```bash
cd starter
python3 -m unittest -v test_solar_dispatch.py
python3 solar_dispatch.py ../examples/scenario.json
```

This computes interval balances and **variable-energy-only** bills for a synthetic case; it does not price tariffs, implement grid charging, calculate PV generation or prove site feasibility. Fixed/admin/AMI fees, tariff seasonality, export eligibility, degradation, VAT, TOU calendars and taxes must be supplied by validated adapters in production.

## How to use with the CapeWise repo

1. Run discovery/audit only; map real repository architecture and existing feature flags.
2. Place these Markdown documents under a governed docs path, not as competing canonical docs; add references to `PROJECT_MAP.md` and existing ADRs.
3. Complete source licence proof, tariff versioning and security design, then create small PRs for data registry, API contracts, simulator, map overlays, regulatory rule engine and reports.
4. Human approve each phase and any customer-facing or regulated claim. No direct production changes, paid services or outreach by agents.

**This is not legal, tax, electrical-engineering or investment advice.** All formal approvals and designs remain with the appropriate authorities and suitably qualified professionals.
