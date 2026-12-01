<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/IMPLEMENTATION-PLAN-EXP-01.md
PURPOSE: Implementation plan for EXP-01 Suburb Development Headroom first slice. PLAN mode artifact — authorizes no code until the user explicitly approves IMPLEMENT.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial plan. Addresses all open Blockers (B1, B2, B11, B12) and Majors from the consolidated review report.
-->

# Implementation Plan — EXP-01 Suburb Development Headroom

**Status:** PROPOSED (PLAN mode). No product code written yet.
**Target:** Single narrow vertical — suburb-level headroom card with provenance footer.
**Mode:** PLAN / READ-ONLY. User must approve before any code change.

---

## 1. Scope (in and out)

### In scope
1. Offline build script producing a dated, versioned per-suburb headroom artefact (JSON).
2. Public read-only endpoint `GET /api/suburbs/:slug/headroom` serving the artefact.
3. New `Headroom` tab in `RightDetailDrawer` with four tiles + provenance footer.
4. Provenance footer design token in `src/index.css` and `ProvenanceFooter` component.
5. Tests: endpoint contract test, component unit test, route-auth parity addition.
6. Pilot suburbs: Retreat, Grassy Park, Muizenberg, Strandfontein, Tokai, Lakeside, Rondebosch.
7. Strict insufficient-evidence threshold: ≥100 parcels AND ≥90% classified.

### Out of scope (explicitly excluded)
- Payments, PDF export, MCP exposure, 3D massing, charts, suburb-vs-suburb comparison, saved views, new data providers, new runtime dependencies, schema changes, DB migrations, auth changes.

---

## 2. Files to create / modify

| # | Path | Action | What changes | Why |
|---|---|---|---|---|
| 1 | `scripts/build-suburb-headroom.ts` | Create | Offline build: reads `CADASTRE_PARCELS_STORE` (cctOpenDataClient), classifies each parcel via DMS 2015 zoning rules (`CAP-005`), aggregates per suburb, writes versioned JSON artefact with parcel counts, classified counts, exclusions and reasons, source dates, rule-set version, seeded audit sample. | B12 — exact file path and artefact schema now specified. M62 — artefact store/build script missing. |
| 2 | `src/lib/suburb-headroom-store.ts` | Create | In-memory artefact store loaded at server startup from the build output; exposes `getHeadroom(slug)` returning `{ data, sourceDates, limitations }` or `null`. | B12 — provenance data source contract specified. M65 — no pattern for dated artefacts with source timestamps. |
| 3 | `server.ts` | Modify | Mount `GET /api/suburbs/:slug/headroom` with public (no auth) rate limiter, slug validation (`PLANNING_ID_RE` idiom), no write path, no tenant scope. Add slug to route-auth parity test as public route. Fix B11 — correct file is `server.ts`, not `src/server.ts`. | B11 — non-existent file path fixed. M4, M6, M7, M13, M66, M67 — endpoint route, guard class, slug validation, artefact location, list-endpoint prohibition. |
| 4 | `scripts/route-auth-parity.test.ts` | Modify | Add `{ method: 'get', path: '/api/suburbs/:slug/headroom' }` to publicEndpoints array (no `requireAuth` allowed). | M4 — endpoint must be added to behavioural list; parity test must prove 200 + schema + no list route + limiter present. |
| 5 | `src/components/map/drawer/types.ts` | Modify | Add `suburbHeadroom` tab id to `RightDetailDrawerTab` union (as legacy tab, normalized to 'overview' for drawer layout OR add as canonical). Add headroom fields to `DrawerTabContext` (suburb name, parcel counts, classified counts, exclusions, provenance). | M63, M64 — new tab ID + props mismatch specified. |
| 6 | `src/components/map/drawer/DrawerTabBar.tsx` | Modify | Add `{ id: 'headroom', label: 'Headroom' }` to `CANONICAL_DRAWER_TABS`. Add icon. | M63 — tab registration in tab bar. |
| 7 | `src/components/map/drawer/index.ts` | Modify | Export `HeadroomTab`. | M63 — new component export. |
| 8 | `src/components/map/drawer/HeadroomTab.tsx` | Create | New tab component: four tiles (median municipal value, parcels in suburb, share with additional dwelling, optional per-unit value), insufficient-evidence state with threshold shown, provenance footer line. Reuses `DataStatusBanner` pattern for states. | M39, M40, M42, M43 — state-to-component matrix, coverage threshold, provenance footer data source, entry-point trigger. |
| 9 | `src/components/map/RightDetailDrawer.tsx` | Modify | Render `{normalizedActiveTab === 'headroom' && <HeadroomTab {...tabContext} />}`. Pass headroom data through tabContext. | M63 — drawer tab composition. |
| 10 | `src/components/map/drawer/ProvenanceFooter.tsx` | Create | Reusable one-line footer component: `Source · Roll GV2025 (effective <date>) · n = <classified> of <total> parcels · <limitation>`. Never collapsed by default. | M40 — provenance footer component specified. |
| 11 | `src/index.css` | Modify | Add `--provenance-footer-*` tokens (bg, border, text) for the footer styling. Single source of truth per AGENTS.md §7. | M40 — design token specified. |
| 12 | `scripts/build-suburb-headroom.test.ts` | Create | Unit test: artefact shape, counts, threshold behaviour, date/version fields. | B12 — test cases specified. M62 — test assertions specified. |
| 13 | `scripts/suburb-headroom-endpoint.test.ts` | Create | Endpoint test: 200 + response schema + no list route + limiter present + 404 for unknown slug. | M67 — endpoint test specified. |

---

## 3. Endpoint contract

```
GET /api/suburbs/:slug/headroom
```

- **Auth:** Public (no `requireAuth`). Justification: zero personal data, zero tenant data, zero writes. Aggregate only.
- **Rate limiter:** `headroomLimiter` — 60 req/min per IP, message `{ code: "RATE_LIMITED", ... }`.
- **Slug validation:** `PLANNING_ID_RE` idiom; 400 on invalid.
- **Response (200):**
  ```json
  {
    "suburb": "Retreat",
    "slug": "retreat",
    "roll": "GV2025",
    "effectiveDate": "2025-07-01",
    "parcelCount": 1240,
    "classifiedCount": 1210,
    "excludedCount": 30,
    "exclusionReasons": ["no coordinate", "sectional-title unit"],
    "shareWithAdditionalDwelling": 0.18,
    "medianMunicipalValueZar": 1100000,
    "buildableUnitMedianZar": null,
    "buildableUnitMedianAvailable": false,
    "sourceDates": { "cadastre": "2026-11-01", "gv2025": "2025-07-01", "dzms2015": "2015-07-01" },
    "ruleSetVersion": "DMS-2015-SR1-fallback",
    "limitations": ["rule coverage: SR1 fallback in 11 of 12 zones", "aggregate at parent-parcel level"],
    "generatedAt": "2026-11-10T00:00:00Z",
    "artifactVersion": "1.0.0"
  }
  ```
- **404:** Unknown slug or insufficient evidence (<100 parcels or <90% classified).
- **Cache:** `Cache-Control: public, max-age=86400, stale-while-revalidate=86400` with versioned URL.
- **No list-all endpoint.** Enumeration via 727 single-slug requests is bulk export; explicitly not provided.

---

## 4. Artefact schema (build output)

```json
{
  "version": "1.0.0",
  "generatedAt": "2026-11-10T00:00:00Z",
  "sourceDates": { "cadastre": "2026-11-01", "gv2025": "2025-07-01", "dzms2015": "2015-07-01" },
  "ruleSetVersion": "DMS-2015-SR1-fallback",
  "suburbs": {
    "retreat": {
      "parcelCount": 1240,
      "classifiedCount": 1210,
      "excludedCount": 30,
      "exclusionReasons": ["no coordinate", "sectional-title unit"],
      "shareWithAdditionalDwelling": 0.18,
      "medianMunicipalValueZar": 1100000,
      "buildableUnitMedianZar": null,
      "buildableUnitMedianAvailable": false,
      "limitations": ["rule coverage: SR1 fallback"]
    }
  },
  "auditSample": { "size": 50, "seed": 42, "keyedBy": "parcelHash" },
  "pilotSuburbs": ["retreat", "grassy-park", "muizenberg", "strandfontein", "tokai", "lakeside", "rondebosch"]
}
```

**No owner names.** Audit sample keyed by parcel hash only; `{hash, class, rule_version, value_band}` — never identifiers, never served, deleted at end of pilot window.

---

## 5. UX specification (four tiles + footer)

**Entry points:** Suburb label on map; suburb result in search; direct `/app/map?suburb=<slug>`. Panel fetches on suburb selection only (no debounce on draw/pan/zoom).

**Four tiles:**
1. Median municipal value (with effective date and roll identifier).
2. Parcels in suburb (classified / excluded counts).
3. Share of classified parcels with at least one lawful additional dwelling.
4. Median municipal value per buildable unit — **only where classification coverage supports it; otherwise tile absent, not zero.**

**Provenance footer (every tile, one line, never collapsed):**
`Source · Roll GV2025 (effective 2025-07-01) · n = <classified> of <total> parcels · <limitation>`

**States (all ten required):**
- Loading skeleton
- Success (four tiles + footer)
- Empty (suburb has no parcels)
- Insufficient evidence (too few parcels / below 90% classified — threshold shown)
- Error with retry
- Partial failure (tiles fail independently)
- Offline
- Slow network (stale-with-date rather than blank)
- Unauthorised (must not occur on public read — test proves it)
- Forbidden (must not occur on public read — test proves it)

**Interaction rules:**
- No debounce on draw/pan/zoom; fetch on suburb selection only.
- Insufficient-evidence is a first-class state, not an error.
- Every number is copyable with its provenance line attached.

---

## 6. Data-readiness gates (from review)

| Gate | Status | How addressed |
|---|---|---|
| `DATA-002`/`003` reuse confirmation | Not cleared | DAR artefact required before public launch (review condition 3). Build script records source dates and limitations; public launch gated on DAR sign-off. |
| `DATA-012` scheme text blocked | BLOCKED | Tile 3 badged "rule coverage: SR1 fallback / gazette not verified". Rule claims per zone suppressed until `DATA-012` closes. Counts only (defensible), not rule claims. |
| `CAP-025` sectional-title | MISSING | Aggregate at parent-parcel level; stated in footer limitation. No per-unit or per-m² claim. |
| Pilot suburb list | Fixed | 7 named suburbs (Retreat, Grassy Park, Muizenberg, Strandfontein, Tokai, Lakeside, Rondebosch). |
| Threshold | Fixed | ≥100 parcels AND ≥90% classified. |
| Audit sample | Build-time | Keyed by parcel hash, never served, deleted at end of pilot. |

---

## 7. Tests (acceptance criteria)

1. `scripts/build-suburb-headroom.test.ts` — artefact shape matches schema; counts are non-negative; classified ≤ parcel; exclusion reasons present; version + generatedAt present; pilot suburbs list present.
2. `scripts/suburb-headroom-endpoint.test.ts` — GET `/api/suburbs/retreat/headroom` returns 200 with schema; GET unknown slug returns 404; GET below-threshold suburb returns 404 (insufficient evidence); no GET `/api/suburbs` list route; rate limiter present; public (no auth) — parity test asserts no `requireAuth`.
3. `scripts/route-auth-parity.test.ts` — updated to include the new public route in publicEndpoints array.
4. Component unit test — HeadroomTab renders four tiles + footer; insufficient-evidence state shows threshold; copyable numbers.

---

## 8. Risks and mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| DAR artefact not signed before public launch | High | High | Build script runs locally; endpoint mounted but launch gated on DAR sign-off (review condition 3). |
| Pilot suburb yields uninteresting distribution (all SR1) | Medium | Medium | Pre-screen with `CAP-005` engine; swap suburbs if median headroom < 15%. |
| `CAP-005` rule coverage incomplete (SR1 fallbacks) | High | Medium | Tile 3 badged with SR1 fallback; counts only, no rule claims per zone. |
| Enumeration = bulk export via 727 slugs | Medium | Medium | No list-all endpoint documented; exact-slug-only lookup; named limiter; access-log review. |
| Build script imports browser-only code | Medium | High | Verify `cctOpenDataClient` is Node-compatible; isolate `CADASTRE_PARCELS_STORE` import. |

---

## 9. Definition of done (implementation level)

1. Build script produces dated, versioned per-suburb artefact for the 7 pilot suburbs, carrying parcel counts, classified counts, exclusions and reasons.
2. Read-only endpoint serves it, guarded by rate limiter, slug validation, no list route, covered by route-auth parity test as public.
3. Drawer renders Headroom tab with four tiles + provenance footer, insufficient-evidence state implemented and demonstrated.
4. Every displayed number traces to artefact field and recorded source dates.
5. No owner name, no per-unit claim, no market-value claim, no sales claim anywhere in the slice.
6. Short evidence note records pilot suburbs and observed distribution.
7. `npx tsc --noEmit` passes; `npx eslint "src/" --quiet` passes; `npm run test:quality` passes; `npm run governance:gate -- --dir .` passes.
8. Design token added to `src/index.css`; FILE: headers on all new source files.

---

## 10. What changed vs. the Stage B proposal

| Review finding | Resolution in this plan |
|---|---|
| B1 — `src/server.ts` doesn't exist | Fixed: `server.ts` |
| B12 — DoD lacks executable detail | Exact file paths, artefact schema, endpoint contract, tab composition, provenance source all specified |
| M39 — ten UI states not mapped to components | State-to-component matrix in §5 |
| M40 — provenance footer token missing | Token added to `src/index.css`; `ProvenanceFooter` component created |
| M42 — tile 4 coverage threshold undefined | Strict 100/90 threshold; tile absent below threshold |
| M43 — suburb selection trigger undefined | Fetch on suburb selection only; entry points listed |
| M52 — DATA-002/003 clearance not in DoD | DAR artefact gate noted; source dates + limitations in artefact |
| M53 — server/client boundary ambiguity | Build script runs in Node; imports `CADASTRE_PARCELS_STORE` directly |
| M54 — insufficient-evidence threshold undefined | 100 parcels / 90% classified specified |
| M55 — EXP-03 blocked alternative offered | Not implemented; EXP-01 only |
| M56 — corpus correction ownerless | Deferred to post-approval task (REVIEW-PLAN.md) |
| M60 — provenance footer component missing | `ProvenanceFooter.tsx` created |

---

**PLAN mode complete.** No code has been written. The user must explicitly approve IMPLEMENT before any source file is created or edited.