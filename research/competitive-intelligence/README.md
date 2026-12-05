<!--
FILE: research/competitive-intelligence/README.md
PURPOSE: Index and provenance for the CapeWise competitive-intelligence + clean-room research bundle.
LAST-VERIFIED: 2026-11-27
-->

# CapeWise Competitive Intelligence & Clean-Room Research

Read-only research bundle. **No application code, MCP config, or production system was changed.** Nothing here is committed to trunk; artifacts live untracked under `research/` pending owner review.

Research date: **2026-11-27**. Method: three parallel read-only subagents (repo baseline via REA + read-only shell; public-web competitor + open-source observation; live CoCT ArcGIS REST + licence research). Tool availability verified in-session: REA and Craft Anything CLI present; `curl/jq/go/docker` present; **Parallel Search NOT available** (so competitor claims were not cross-verified — marked ADVERTISED).

## Contents

| File | What it is |
|---|---|
| `competitor-landscape.md` | SA + international competitors, OBSERVED/ADVERTISED tagged, with source URLs |
| `competitor-feature-matrix.csv` | 23-product feature matrix with evidence + confidence + open questions |
| `open-source-project-review.md` | 9 open-source repos: licence, activity, transferable pattern |
| `dataset-inventory.csv` | CoCT datasets actually queried via live REST (counts, CRS, join keys) |
| `source-rights-register.csv` | Rights status per source. **All CoCT ODP = unverified** |
| `research-query-log.md` | Every curl/URL run, verbatim, incl. failures |
| `benchmark-observations.md` | Tier 1/2 benchmark notes + capture limitations |
| `decisions/architecture-implications.md` | Verified CapeWise baseline (routes, providers, layers, auth, debt) |
| `decisions/product-opportunity-map.md` | Ranked opportunities grounded in evidence |
| `decisions/clean-room-product-spec.md` | Original product spec (no copied assets) |
| `decisions/phased-roadmap.md` | Dependency-ordered, reviewable implementation slices |

## Headline findings

1. **P0 truth gap:** the paid R200 funnel (`server.ts:6680`) reads `DEMO_FIXTURE_CADASTRE`, not live cadastre. Fix before selling.
2. **Rights gate:** CoCT ODP carries **no licence grant** (only a link; Policy 467 has zero licence terms); the Zoning Viewer is explicitly "all rights reserved". Every ODP dataset is **unverified** for paid derived products.
3. **Positioning:** CapeWise already *is* the parcel-to-decision platform; win on **provenance** and an **instant indicative** zoning screen beneath MyZoning-style certificates — never claiming "approved".
4. **Data is live and joinable:** Zoning 847,140 polys (EPSG:2047, lastEdit 2026-11-23), Parcels 852,215 (EPSG:3857); but overlays have no join key (spatial-join only) and 2026 Population Estimates cover only 190 of 659 suburbs.

## How to read the evidence

- **OBSERVED / ADVERTISED / INFERRED / UNVERIFIED** tags are used throughout. ADVERTISED = competitor's own claim (WebSearch was unavailable to cross-check). UNVERIFIED = rights/coverage not confirmed.
- Every dataset count is a live `returnCountOnly` REST result; licence text is quoted verbatim in the rights register.
- Capture limitations are stated in `benchmark-observations.md` (JS-only sites, bot/terms walls) — blanks were left blank, not guessed.