<!--
FILE: docs/plans/hel-27-coct-open-data-rights-audit-plan.md
PURPOSE: PLAN-mode plan for HEL-27 (WS-02) — City of Cape Town open-data inventory and rights audit; produces the prerequisite HEL-28 needs (>=2 rights-verified datasets).
LAST-VERIFIED: 2026-11-27 (source inventory re-derived from the working tree at main @ 8a8b8b4c)
AUTHORITY: Medium (authored plan; no implementation authorization granted by this document)
CHANGE NOTES:
  - 2026-11-27: authored. Grounded in a re-derived endpoint inventory (12 external hosts read from source, not from docs), the 6-entry licence registry, and the verified fact that the PBI-041 licence gate is wired into no npm script and no CI job.
-->

# Plan — `HEL-27`: CoCT Open-Data Inventory & Rights Audit

> **Linear Work Item:** `HEL-27` (WS-02 — "CoCT open-data inventory & rights audit", Urgent, unassigned)
> **Plan Status:** `PLAN_DRAFT` — this document authorizes research, retrieval and registry writes only. It authorizes **no product code, no deployment, no CI change.**
> **Unblocks:** `HEL-28` (WS-03 Suburb Intelligence 360), whose acceptance requires ≥2 rights-verified datasets.
> **Prerequisite for:** nothing. Self-gating by design — the audit is performed against live sources, so no other workstream must finish first.
> **Backlog entries consumed:** `DATA-013`..`DATA-018` ([`docs/planning/08-DATA-AND-LICENSING-BACKLOG.md`](../planning/08-DATA-AND-LICENSING-BACKLOG.md))
> **Existing control:** [`docs/planning/08-licence-registry.json`](../planning/08-licence-registry.json) + [`scripts/quality/licence-gate.mjs`](../../scripts/quality/licence-gate.mjs)

---

## 1. Objective

Establish, from **primary licence evidence**, which external datasets CapeWise may use commercially — and which it may not. Every dataset the application actually reads leaves the `REVIEW` state and lands in exactly one of `VERIFIED_ELIGIBLE`, `VERIFIED_INELIGIBLE`, or `ESCALATE_LEGAL`, each citing the licence text it was decided from.

**This is the prerequisite HEL-28 names and cannot satisfy itself:** its acceptance criteria require ≥2 rights-verified datasets. Today the count is zero, because every registry entry is `REVIEW` with the note "not independently verified".

## 2. Why now — three verified facts

1. **All 6 registry entries are `REVIEW`.** `docs/planning/08-licence-registry.json` holds `DATA-013`…`DATA-018` (`Google Research Open Buildings V3`, `Open Buildings 2.5D Temporal`, `World Bank / Global Solar Atlas`, and three more), every one carrying `commercialUse: "unverified"` and the same hedging phrase "Pack asserts … not independently verified". An assertion in a planning pack is not a licence.
2. **The machine-enforced licence gate enforces nothing.** `scripts/quality/licence-gate.mjs` (152 lines) exists and works — but `grep -rn "licence-gate" package.json .github/workflows/` returns **zero hits**. PBI-041's `IMPLEMENTED` status is therefore an artifact existence claim, not an enforcement claim. Wiring it is an implementation task and is deliberately out of scope here.
3. **HEL-28 is blocked and it is the only named prerequisite in the programme** (per the Linear audit of HEL-24…HEL-39). One completed audit unblocks a whole workstream.

## 3. Source inventory (re-derived from source, not from documentation)

The application reads these external hosts. Each is a rights-audit subject. Derived by scanning `src/source_connectors/`, `src/services/geospatialProviders/` and route modules on 2026-11-27:

| Host | Used for | Notes |
|---|---|---|
| `services6.arcgis.com/nyYfO9SxHU2ChQd9` | CoCT Open Data Portal FeatureServer — cadastre, zoning, parcels | **Primary subject.** The ODP serves per-layer terms; layer-level determination is required, not host-level. |
| `gis.westerncape.gov.za/server/rest/services` | Western Cape GIS services | Provincial source; separate terms from CoCT. |
| `overpass-api.de`, `overpass.kumi.systems` | OSM Overpass | ODbL 1.0 — attribution + share-alike obligations apply to produced works. |
| `earth-search.aws.element84.com` | Sentinel-2 STAC search | AWS Open Data; per-dataset terms. |
| `planetarycomputer.microsoft.com` | Microsoft Planetary Computer STAC | Per-dataset terms; several are CC BY 4.0, some are research-only. |
| `api.open-meteo.com` | Weather / solar irradiance | CC BY 4.0 with attribution. |
| `earthdata.nasa.gov` (FIRMS) | Wildfire thermal anomalies | NASA free-use with attribution. |
| `earthquake.usgs.gov` | Seismic feed | Public domain. |
| `api.opencagedata.com`, `nominatim.openstreetmap.org`, `www.openstreetmap.org` | Geocoding / base tiles | Mixed: ODbL (OSM) vs per-plan terms (OpenCage). |
| `maps.googleapis.com`, `www.google.com`, `www.gstatic.com` | Google Maps / Places platform | Google Maps Platform ToS — no bulk storage, strict display rules. |
| `*.blob.core.windows.net` | Azure Blob (own storage) | Own data — not an audit subject. |
| `capewise-fd-dev-api.azurewebsites.net` | Own API host | Own data — not an audit subject. |

The 6 registry entries map onto hosts above (Open Buildings, Global Solar Atlas) plus municipal sources that are **absent from the registry entirely** — the CoCT ODP and Western Cape GIS services are read by the application and have no registry row. That omission is itself a finding: **the registry does not yet cover the app's primary data source.**

## 4. Method

For each subject in §3:

1. **Retrieve the primary licence text** (the actual licence page or document, not a summary). Record the URL, the retrieval date, and a verbatim excerpt of the operative clause.
2. **Answer four questions from that text**, not from a pack or a README:
   - Is commercial use permitted? (explicit permission / explicit prohibition / silent)
   - Is redistribution permitted, and in what form (derived database, tiled raster, vector tiles, cached API responses)?
   - What does attribution require — wording, placement, and whether it must survive into paid artefacts (the R200 dossier PDF is a *paid* product; attribution obligations inside it are commercially material).
   - Are there share-alike, no-derivatives, non-compete, or "no standalone commercial service" clauses?
3. **Record the POPIA / privacy dimension separately** for municipal parcel data: cadastre geometry and valuation are public record, but owner identity fields are not. The determination is about *publication rights*, distinct from the existing `scrubObject` PII controls.
4. **Classify**: `VERIFIED_ELIGIBLE` · `VERIFIED_INELIGIBLE` · `ESCALATE_LEGAL` (commercially usable only with a legal opinion). `REVIEW` is not a permitted end state for a dataset that is live in production.
5. **Write the decision with its evidence** into the registry (registry format only — `docs/planning/08-licence-registry.json` is a data file, and the plan treats it as the durable artifact).

**Attribution is a product requirement, not a legal footnote.** `AGENTS.md` requires provenance and limitation disclosure on user-reachable output. Any dataset whose licence mandates attribution must have its requirement recorded in a form the dossier/report pipeline can consume — flagging it here so HEL-35 (evidence-backed reports) inherits a machine-readable requirement rather than prose.

## 5. Deliverables

| # | Deliverable | Form |
|---|---|---|
| D1 | Registry extended to cover every live host in §3, including the CoCT ODP and Western Cape GIS rows that are currently missing | `docs/planning/08-licence-registry.json` |
| D2 | One rights record per subject with primary evidence, the four answers, and the classification | registry entries + evidence links |
| D3 | Attribution obligations in machine-readable form for every `VERIFIED_ELIGIBLE` dataset | registry `attribution` field, consumed by D4 |
| D4 | **HEL-28 unblock list** — the ≥2 rights-verified datasets, named, with the specific datasets each can legally feed | Markdown section, linked from the HEL-27 completion |
| D5 | A hard list of anything `VERIFIED_INELIGIBLE` that is currently live in production | Markdown, immediate escalation |

## 6. Acceptance criteria

- **AC-27-01:** every host in §3 has a registry row with a status from the permitted set; `REVIEW` remains only where retrieval genuinely failed, and each such row names the failure.
- **AC-27-02:** ≥2 datasets are `VERIFIED_ELIGIBLE` with primary licence evidence cited — this is the sentence HEL-28 needs in order to start.
- **AC-27-03:** no dataset that is live in production is left classified on the basis of a pack assertion.
- **AC-27-04:** any obligation that changes user-reachable output (attribution wording, disclaimer) is recorded where the report pipeline can consume it.
- **AC-27-05:** zero product code changed, zero deployment performed, zero CI file touched. Verified by `git status --porcelain` showing only registry/doc paths.

## 7. Risks

| Risk | Consequence | Mitigation |
|---|---|---|
| CoCT ODP terms vary per layer, not per host | A single "CoCT = permitted" row would be wrong and would mislicense the cadastre feed | Audit at layer granularity; the parcels/zoning endpoints used in `cctOpenDataClient.ts` are enumerated individually |
| A dataset is `VERIFIED_INELIGIBLE` but is load-bearing (e.g. the cadastre feed) | Product cannot function without it | D5 surfaces this at audit time rather than at deploy time; `ESCALATE_LEGAL` exists precisely for this |
| Share-alike (ODbL) obligations attach to derived tiles | Tiled/derived products may inherit obligations | Answer the redistribution question in derived-artefact form, not just "may we call the API" |
| Attribution inside a paid artefact | Commercial/legal exposure on the R200 wedge | AC-27-04 forces the requirement into machine-readable form before HEL-35 builds the report surface |

## 8. Phases

1. **Phase 0 — freeze the inventory.** Re-derive §3 from source and confirm it is complete (grep the fetch/proxiedFetch call graph, not just literal URLs). ~30 min, read-only.
2. **Phase 1 — retrieve primary licences** for the CoCT ODP layers, Western Cape GIS, OSM/Overpass, Planetary Computer datasets, Open-Meteo, FIRMS, USGS, OpenCage, Google Maps Platform. Record verbatim operative clauses.
3. **Phase 2 — classify and write the registry**, honouring AC-27-01..03.
4. **Phase 3 — publish D4/D5** and hand the HEL-28 unblock to the owner.

Phase 2 writes `docs/planning/08-licence-registry.json` and Markdown only. No `src/`, no `scripts/`, no `.github/`, no deployment.

## 9. Out of scope (explicitly)

- Wiring `scripts/quality/licence-gate.mjs` into `package.json` and CI (a code/CI change — separate implementation task, needs its own approval; note for the record that it is currently wired into neither).
- Resolving the two stale `IMPLEMENTED` claims found adjacent to this work — **PBI-043** fails 1/10 (`pbi043.energySchema.test.ts:261` asserts a `drizzle.config.ts` that has never existed in trunk) and **PBI-045** fails 25/30 (its claimed-removed 25-day solar TTL is still live at `src/types/environmental.ts:169`). Both were invisible because their suites are wired into no npm script since `6f9eb913`. Recorded here so the audit is not blamed for them, and so they reach an owner.
- Deploying the Firestore rules change (`firestore.rules:222-226`, `server.ts:2312`) that the authorization-gap audit ranked #1 for single-decision value. That is a production action requiring its own authorization.

---

*Authored in PLAN mode. No product code, deployment, or CI file was changed by this document.*