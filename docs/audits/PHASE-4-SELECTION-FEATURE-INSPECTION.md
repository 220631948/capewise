<!--
FILE: docs/audits/PHASE-4-SELECTION-FEATURE-INSPECTION.md
PURPOSE: Phase 4 Selection & Feature Inspection — implementation record for Part C.4–C.6.
LAST-VERIFIED: 2026-11-13
CHANGE NOTES:
  - 2026-11-13: Created for Phase 4 of the CapeWise GIS vision (selection, query and feature inspection).
  - 2026-11-13: Docs sync against delivered code — corrected the partial-failure
    claim, the error-line description, result-click semantics, the distance
    anchor, and the verification command formatting.
  - 2026-11-13: Workbench now renders the specific validation/geometry message
    after "Query needs attention"; this record updated to match.
-->

# Phase 4 — Selection & Feature Inspection (Part C.4–C.6)

## Summary

Phase 4 adds attribute-driven and location-driven selection on top of the existing
click / multi / box / lasso selection, plus ArcGIS-style selection set operations
(New, Add, Remove, Intersect, Clear) and a virtualized result inspector. Query
evaluation is pure in-memory TypeScript — no `eval`, no generated code, no query
string interpolation — so untrusted attribute values cannot become executable.

## Delivered

### 1. Attribute query engine
`src/services/attributeQueryService.ts`

- Filter AST: `predicate | and | or | not | constant`
- Operators: equals, not equals, greater/less than (or equal), contains,
  does not contain, starts with, ends with, is empty, is not empty, between,
  is one of
- Field-aware operators (`operatorsForFieldType`) so the builder never offers
  a string operator on a numeric field
- Field descriptors (`describeFields`): inferred type, non-null count, sampled
  distinct values for value pickers
- Field types are resolved once per evaluation, so a mixed-type field cannot
  change comparison semantics feature-by-feature
- Validation returns a user-readable message instead of throwing

### 2. Select-by-location engine
`src/services/locationQueryService.ts`

- Relations: within, contains, intersects, touches, overlaps, crosses,
  within distance
- Optional buffer applied to the source geometry (metres → turf kilometres)
- Geometry validation rejects Null Island `[0,0]` and out-of-range coordinates
  with an explicit error (never a silent empty result)
- Distances are computed and compared in **metres**

Accuracy notes (documented in the file header): `intersects` and point
containment are exact turf predicates; `within`/`contains` use polygon
difference for areal pairs and vertex containment for lines and multipoints;
`overlaps` is positive shared area without full containment (areal pairs only —
non-areal pairs have no shared area); `touches` is intersection with zero
shared area; `crosses` is mixed-dimension intersection. `withinDistance`
measures from the query point, or the query centroid for non-point geometries,
to the nearest target edge/vertex (target centroid for MultiPoints). These are
approximations of DE-9IM, adequate for parcel and point selection — not a
cadastral overlay engine. Two consequences worth knowing: `touches` is not
exclusive (two intersecting lines match `touches` and `crosses`), and a polygon
that contains the query point matches `crosses` when the polygon is the target.

### 3. Selection set operations
`src/hooks/useSpatialSelection.ts`

- New `SelectionAction = 'new' | 'add' | 'remove' | 'intersect'`
- `applySelectionAction(action, features)` applies the operation to the current
  selection, reusing one `toSelectedFeature` mapper (removes four duplicated
  copies of the previous mapping code)
- Existing `selectByPolygon` (lasso/box) and table sync remain unchanged

### 4. Selection workbench UI
`src/components/map/selection/SelectionWorkbench.tsx`

- Tabs: **By attribute** (conditions + AND/OR + add/remove) and
  **By location** (relation + distance + optional buffer, source = current
  selection; each source is queried and the matches are unioned, with the
  source features excluded from their own result)
- Preview count before applying. On an invalid condition or query geometry the
  status line shows "Query needs attention" followed by the specific validation
  or geometry message returned by the service
- Action selector: New / Add / Remove / Intersect + Clear
- Snapshot-on-open with an explicit Refresh action, so thousands of features
  are not re-collected on every keystroke
- Virtualized result inspector (`@tanstack/react-virtual`); clicking a result
  applies a New selection containing that single feature, so the map highlight
  follows
- States handled in-panel: loading (initial snapshot), empty (no vector
  features loaded; location tab with no source selection), error (invalid
  condition or query geometry), retry (Refresh). There is no partial-failure
  state: the first per-source error aborts the location preview and is reported
  through the same attention line
- Mounted from `MapToolsZone`; opened from the selection menu in
  `SpatialActionPill` (no new floating button)

### 5. Circle selection
The selection menu's **Circle / Radius** entry routes to the existing
parametric buffer flow (map centre pick + radius + true geometry intersection)
rather than adding a second circle-selection implementation. Click, rectangle
(box), polygon (lasso/freehand), and multi-select were already present.

## Wiring

| File | Change |
|---|---|
| `src/pages/app/MapPage.tsx` | Passes `getSelectionFeatures` (seam-collected vector snapshot) to `MapToolsZone` |
| `src/pages/app/map/MapToolsZone.tsx` | Owns workbench open state, lazy-loads it, maps Apply to `applySelectionAction` |
| `src/components/map/toolbars/SpatialActionPill.tsx` | Adds Circle and Query entries to the selection dropdown |
| `src/hooks/useSpatialSelection.ts` | Set operations + shared feature mapper |

## Not done in this phase (named, not hidden)

- **Generic attribute table for every layer.** `CadastreDataTableModal` remains
  the full spreadsheet and map↔table sync remains cadastre-scoped. Other layers
  are inspected through the workbench's virtualized result list.
- **Circle as a distinct draw mode.** Reuses the parametric buffer path.
- **Selection persistence.** Selection is still in-memory only.
- **Geographic scope propagation to queries.** The workbench queries the whole
  loaded feature snapshot; scope-aware filtering is the next Phase 4 slice
  (Part C.12).

## Verification

- `npx tsc --noEmit`: clean (exit 0, re-run 2026-11-13)
- `npx eslint "src/" --quiet`: 0 errors (exit 0, re-run 2026-11-13)
- `npm run test:quality`: 563 passed / 0 failed (551 baseline + 12 new; re-run
  2026-11-13)
- `npm run ui:tokens`: passed (re-run 2026-11-13)

New test file: `src/services/__tests__/selectionQuery.test.ts` (12 tests —
operator semantics, AND/OR composition, validation, field descriptors,
within/contains/overlaps, metres-not-kilometres distance, buffering, invalid
geometry).
