<!--
FILE: docs/archive/seed-materials/solar-storage-intelligence/pack/07_BACKLOG_AND_QA.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# 07 | Dependency-ordered backlog and QA dossier

The order prioritizes **shipping a truthful, useful MVP with zero paid datasets**. Estimates are relative effort only and not delivery promises.

| ID | Phase | Priority | Engineering task | Acceptance evidence |
|---|---|---|---|---|
| SOL-001 | 0 | P0 | Audit actual CapeWise repo and canonical docs/ADRs | Repo tree, feature map, architecture conflicts, no unsupported guesses |
| SOL-002 | 0 | P0 | Research/verify source licences | Per-layer licence proofs; dataset `ALLOW/BLOCK/REVIEW` decision |
| SOL-003 | 0 | P0 | Resolve CoCT/SAPVIA restrictions | No restricted commercial source in sample output; clear exclusion test |
| SOL-004 | 1 | P0 | Provenance registry, immutable sources | Unlicensed data cannot enter public API/report; unit tests |
| SOL-005 | 1 | P0 | Site geometry + manual roof polygon | Geometry valid, per-tenant storage, m² accurate in local projected CRS |
| SOL-006 | 1 | P0 | Electricity supplier and owner confirmation | UNKNOWN not auto-resolved; explicit City vs Eskom routing |
| SOL-007 | 2 | P0 | PVGIS v6 adapter | v6 schema pinned, GET/POST behavior contract-tested, 429/failure controlled |
| SOL-008 | 2 | P1 | Weather and solar context map | Licence-compliant raster layers, dated source attribution, graceful fallback |
| SOL-009 | 2 | P0 | PV generation scenario service | Benchmark comparison; repeatable monthly/annual PV production |
| SOL-010 | 3 | P0 | Customer hourly/half-hour load import | CSV validation, SAST, gap/duplicate detection, encrypted private storage |
| SOL-011 | 3 | P0 | Battery energy-balance engine | Conservation, SOC, rate/charge limits, deterministic test suite |
| SOL-012 | 3 | P0 | Versioned City/Eskom tariff engine | Time windows, tariff class, VAT, fixed fees, export credits, effective dates |
| SOL-013 | 3 | P0 | Export eligibility policy | Unknown permits zero export value, distinct from approved feed-in |
| SOL-014 | 3 | P1 | Scenario comparison and investment sensitivity | PV-only vs PV+battery delta, CAPEX/OPEX, ranges, NPV optional |
| SOL-015 | 4 | P1 | Solar path UI and coarse shading | Date/time slider + uncertainty/geometry warnings, no precise 3D claims |
| SOL-016 | 4 | P2 | Survey/DSM-based 3D shading | Requires suitable licensed input, benchmarked geometry |
| SOL-017 | 5 | P0 | Regulation/versioned rules storage | Human approved, immutable, source URL and effective date, review expiry |
| SOL-018 | 5 | P1 | Location-aware regulations + heritage warning | City/Eskom resolution and official links, unknowns explicit |
| SOL-019 | 5 | P0 | Report provenance and version history | Complete evidence manifest and correction history |
| SOL-020 | 5 | P1 | Source/tariff change monitor | Alert to human reviewer; downstream impacted reports tagged |
| SOL-021 | 6 | P0 | End-to-end user test and security gate | Consent, privilege, licence, scientific, legal, performance sign-off |
| SOL-022 | 6 | P1 | Cape Town pilot and user feedback | At least 1 consented test case, known gaps, no regulated promises |
| SOL-023 | post | P2 | Dispatch optimizer, advanced demand charges | LP/MILP validation versus deterministic dispatch, avoid perfect foresight bias |
| SOL-024 | post | P2 | Portfolio and utility-scale reconnaissance | Grid *proximity* distinguished from connection capacity and land rights |

## Release blocker register (initial)

| Risk | Severity | Guardrail and required exit |
|---|---|---|
| City 2023 LiDAR-derived roofs noncommercial restrictions | P0 | Exclude ingestion/redistribution unless written permission |
| Public REST footprint older service licence blank | P0 | Not an implied open licence; keep blocked |
| City 2026/27 tariff annexure vs webpage VAT-inclusive mismatch | P0 for precise billing | Independent approved annexure check, document conflict, manual approval |
| PVGIS v6 breaking changes 2026-10-19 / 2026-07-23 | P0 | Pin spec, integration tests and smoke client |
| 2.5D estimated height mistaken for survey-grade mesh | P0 | Coarse shading label + prohibit detailed results |
| Utility/provider unresolved | P0 | No binding connection/tariff recommendation until confirmed |
| Unverified environmental/heritage/land rights | P0 for claiming feasibility | Advisory screening only; official/manual clearance path |
| User load profile data breach | P0 | Access controls, encryption, retention policy, secure logs |
| Battery export revenue counted without approval | P0 | Default `export=0`; gating tests |
| 2026 planning amendment approved vs commencement | P0 for legal interpretation | Cite gazette and commencement date before active rule publication |
| Historical rooftop tax relief implied current | P0 | `HISTORICAL_EXPIRED` for 2023/24 personal credit |

## Regression matrices

### Scenario combinations

- **Distributor:** CoCT / Eskom / unknown.
- **Customer:** residential prepaid/lifeline, standard residential, AMI TOU, small business, C&I.
- **System:** no PV, PV only, PV+battery, export approved, non-export, export unknown.
- **Intervals:** 15min, 30min, 60min; weekday/weekend; high/low season; leap day; bad timezone; missing and repeated intervals.
- **Site:** verified/manual roof, Open Buildings outline, false-positive/no building, possible HPO, unsupported grid area.
- **Dataset:** current approved commercial licence, expired review, noncommercial, no licence, restriction changed, source API failure.
- **Evidence:** primary current official source, stale publication, conflicting official pages, ambiguous effective date, missing citation.

### Security and UX

- Tenant A cannot retrieve Tenant B bills/sites/assessments even by guessing UUID.
- Public vector tiles carry no meter IDs, private address notes, purchase invoices or survey photos.
- Import rejects oversized/malicious files and formula injections; exports escape spreadsheet cells.
- Keyboard-accessible drawing controls plus non-map form; clear numeric units and SAST timestamp labels.
- Offline/unavailable PVGIS still allows editing without fabricating a result.

## Exit/go-no-go scorecard

**Go for pilot** if SOL-001 through SOL-007, SOL-009 through SOL-013, SOL-017, SOL-019 and SOL-021 pass; nonblocking shadow features may remain advisory. **No-go** for any known licence violation, unresolved material tariff conflict on displayed prices, simulated energy creation, report lacking provenance, tenant leakage or unsupported legal/engineering guarantee.

## Next agent commands

1. `DISCOVER: audit repo and return feature-to-file map for SOL-001..024; read-only; no edits.`
2. `PLAN: prepare licence/provenance schema, API contracts and independent tests; enumerate ADR conflicts; no edits.`
3. `IMPLEMENT PHASE 1: only after explicit approval; isolated feature branch and PR; no production deploy.`
4. `QA: verify data licences, SOC energy conservation, synthetic tariff scenario and zero-export default; attach actual test results.`
