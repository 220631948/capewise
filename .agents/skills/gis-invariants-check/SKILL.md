---
# SPDX-License-Identifier: CC-BY-SA-4.0
# SPDX-FileCopyrightText: CapeWise
name: gis-invariants-check
description: "Verify CapeWise GIS/spatial invariants in a diff or file set — EPSG:4326 [lon,lat] ordering, Null Island rejection, EPSG:3857 render boundary, coctFY2025 rate delegation, scrubParcelData PII scrubbing, and geometry validation before parcel writes. Use when editing src/services/Spatial*, src/agent-core/tools/**, src/components/map/**, source connectors, or anything that touches coordinates, rates, or parcel geometry."
license: "(MIT AND CC-BY-SA-4.0). See LICENSE-MIT and LICENSE-CC-BY-SA-4.0"
compatibility: "Requires bash, grep, git 2.0+."
metadata:
  author: CapeWise
  version: "1.0.0"
  repository: https://github.com/220631948/capewise
allowed-tools: Bash(git:*) Bash(grep:*) Bash(find:*) Bash(npx:*) Read Glob Grep
---

# GIS Invariants Check Skill

Audits changed spatial code against CapeWise's non-negotiable GIS contracts. Reports
violations; never edits the code under review.

## When to Use

- Any diff touching coordinates, projections, rates, parcel geometry, or ArcGIS queries
- Before merging work under `src/services/Spatial*`, `src/agent-core/tools/**`,
  `src/components/map/**`, `src/source_connectors/`
- When asked "is this spatial change safe"

## Invariant Checklist

### 1. Axis order — EPSG:4326 is `[longitude, latitude]`

Everything stored, transmitted, or computed is WGS84 `[lng, lat]`. Inverting to
`[lat, lng]` silently relocates every Cape Town parcel into the ocean and raises
nothing. GeoJSON requires the same order.

Flag: `[lat, lng]` pairs, `lat:` first in a coordinate literal, `coordinates[0]`
treated as latitude, or `getLat`/`getLng` swapped at a boundary.

```bash
git diff -U0 HEAD -- 'src/**/*.ts' 'src/**/*.tsx' | grep -nE '\[.*(lat|lng).*,.*(lat|lng).*\]'
```

### 2. Null Island rejection — `[0, 0]` is a bug, not a location

Never clamp or coerce `[0, 0]` into a valid result. Coverage is **partial and
path-specific** — `calculateBuffer` and `DatasetAdapterService.validateCoordinates`
reject it; `SpatialComputationService.calculateBuffer` raises a plain `Error`, not a
structured exception. When adding a spatial entry point, add the guard.

### 3. Range validation — and the two different latitude bounds

- Longitude: `[-180, 180]` everywhere.
- Latitude: path-dependent, **and the difference is intentional**.
  - `calculateBuffer` allows full `[-90, 90]`.
  - `toEPSG3857` rejects `[-85.0511, 85.0511]` and **throws** — it clamps nothing
    (verified `src/services/SpatialComputationService.ts:485-487`).

Do NOT widen `toEPSG3857` to `[-90, 90]` — the `Math.log(Math.tan(...))` term
diverges there.

> ⚠️ **Known doc defect (2026-11-29):** `.claude/rules/spatial-and-projections.md`
> says `toEPSG3857` "clamps validation to `[-85.0511, 85.0511]`". The source
> **throws**. `.claude/rules/gis.md` and root `AGENTS.md` are correct. Trust the
> source; the rule adapter is stale and is tracked as an open item.

### 4. EPSG:3857 is render-only

MapLibre and the base canvas are Spherical Mercator natively; reprojection happens
inside the renderer. Never store 3857, never hand 3857 coordinates to an API.

`toEPSG3857` is the sanctioned way to reach planar metres. Callers must not
re-implement the scale factor `20037508.34 / 180` inline.

### 5. Rates — delegate, never hardcode

Never write `0.0063`, `0.0126`, `185`, `224`, or `300000` in UI, export, or wrapper
code. Route new work through `coctFY2025()` or `computeValuationMatrix()`.

Canonical order: R300,000 residential exemption → band lookup →
`taxable * factor / 12` → band rebate multiplicatively → fixed tariffs into
`totalMonthlyUtilityEstimateZar`. Preserve that order.

`calculateValuation` is **legacy but still live** (called from
`src/components/compare/LiveCompareColumn.tsx:143`). It is divergent: naive substring
commercial detection (hits the `IN`/`CO` false-positive class), no R300,000 exemption,
and an inverted July boundary. In its `exemptValueZar` means *rebate amount*, not the
statutory exemption. Treat it as a divergence to reconcile, never a rule to follow.

Known hardcode debt (verify current line numbers before reporting):
`server.ts` and `src/components/planning/permitwise/LiveMvpGisCard.tsx`.

```bash
git diff -U0 HEAD -- 'src/**/*.ts' 'src/**/*.tsx' \
  | grep -nE '0\.006[0-9]|0\.012[0-9]|300000|\b185\b|\b224\b'
```

### 6. PII scrubbing before any LLM payload

Run `scrubParcelData` (`src/services/geminiService.ts`) before a parcel payload
reaches an LLM. `GEMINI_API_KEY` is server-only — never `VITE_`.

### 7. Topology integrity before parcel geometry writes

`SpatialComputationService.validateGeometry(geometry)` is the pre-write gate: it
rejects null/malformed payloads, counts coordinates by geometry type, computes a
bounding box, and flags self-intersecting polygon rings. Run it; do not commit a
geometry that fails. The cadastre is corrupted silently by a bad ring — extend the
validator rather than bypassing it.

### 8. ArcGIS REST contract

- Canonical URLs live in `COCT_FEATURE_ENDPOINTS`
  (`src/agent-core/tools/arcGisQuery.ts`) — do not hand-assemble service paths.
- Polygon queries need esri JSON `geometry` with `spatialReference: { wkid: 4326 }`,
  plus a `where` clause, plus `f=geojson`. Raw GeoJSON returns HTTP 400.
- Join key to the zoning layer is `SL_LAND_PRCL_KEY`, not `SG26_CODE`.
  ERF number is `PRTY_NMBR`.
- Erf lookups use **equality**, never `LIKE` — `LIKE '102%'` matches `102`, `1020`,
  `1021`… A bare `PRTY_NMBR='1029'` matches 48 parcels city-wide.
- Never add `VALUATION` or `MARKET_VALUATION` to `outFields`. The CoCT
  PropertyFeatureServer publishes no valuation fields; valuations come from the
  municipal roll via `coctFY2025()`.

### 9. Two ArcGIS clients, different caps

- `arcGisQuery.ts`: `resultRecordCount` defaults 50, hard cap 200.
- `cctOpenDataClient.ts`: `COCT_SEARCH_RESULT_CAP = 10` feeds the `pageFull` paging
  contract. Do not raise it without preserving that contract.

### 10. Unresolvable anchors must not be silently coerced

`rankComparables` falls back to the default Cape Town centroid `(18.4241, -33.9249)`
when anchor geometry cannot be resolved. A caller whose ranking depends on the true
anchor must pre-validate it.

## Running the Check

1. Establish the diff scope: `git diff --name-only HEAD` plus staged files.
2. For each changed file under a spatial path, grep for the specific patterns above.
3. For rate changes, run the regression gate:
   ```bash
   node --import tsx --test src/services/planning/capewise-quality.regression.test.ts
   ```
   Use `node --import tsx --test`, never `tsx --test` alone — the wrapper can exit 0
   on an IPC EPERM without running anything (see the `quality-gates` skill).
4. Read each flagged site in context before reporting. A grep hit is a lead, not a
   finding.

## Reporting

For each violation: file:line, the invariant broken, the source-level reason, and
the minimal fix. Cite the canonical source path for every claim. If nothing is
violated, say so plainly — do not manufacture findings.