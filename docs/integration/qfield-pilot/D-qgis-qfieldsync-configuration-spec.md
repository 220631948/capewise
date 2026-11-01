<!--
FILE: docs/integration/qfield-pilot/D-qgis-qfieldsync-configuration-spec.md
PURPOSE: QGIS and QFieldSync configuration specification for the CapeWise QField offline surveying pilot — exact project settings, layers, relations, widgets, constraints, package settings, attachment paths, and offline procedures.
LAST-VERIFIED: 2026-11-01
CHANGE NOTES:
  - 2026-11-01: Created from 46 locked interview decisions. All QGIS menu paths, expressions, and QFieldSync settings are PROPOSED (not executed on a physical QGIS/QField installation). Verify against docs.qfield.org before Phase 2.
-->
# Deliverable D — QGIS and QFieldSync Configuration Specification

**Status:** PROPOSED. QGIS menu paths, expressions, and QFieldSync settings are based on the official QField/QFieldSync documentation model and are labelled `PROPOSED` or `TESTED` accordingly. Nothing has been executed on QGIS/QField in this session. Verify every expression and menu path against `docs.qfield.org` and the pinned versions before Phase 2.

**Pinned versions (PROPOSED — verify):**
- QGIS 3.40 LTR (desktop authoring)
- QField current stable (Android)
- QFieldSync plugin version matching QGIS 3.40 major line

---

## 1. QGIS project settings

| Setting | Value | Source / notes |
|---|---|---|
| Project CRS | EPSG:4326 (WGS 84) | Project → Properties → CRS. All interchange geometry `[lng, lat]`. |
| On-the-fly reprojection | Enabled | Project → Properties → CRS → "Enable 'on the fly' reprojection". |
| Units | Degrees | Consistent with EPSG:4326. |
| Save paths | Relative | Project → Properties → General → "Save paths" = relative. |
| Project file | `.qgs` (not `.qgz`) | QFieldSync works with exploded `.qgs` + data folder; simpler version control. |
| Working directory | Project root next to `.qgs` | All data sources referenced relatively. |

### 1.1 Required data layers and ordering (top → bottom in legend)

1. `inspection_photos` (related table — no map symbology; accessed via relation)
2. `inspections` (point, editable)
3. `survey_zones` (polygon, read-only, hatched fill)
4. `parcels` (polygon, read-only, reference)
5. Lookup/reference tables (standalone, no geometry)
6. Offline basemap (raster, mounted under vector)

### 1.2 Local vs online data sources

| Source | Status in pilot | Notes |
|---|---|---|
| `parcels` GPKG (offline copy) | Local, packaged | Read-only reference |
| `inspections` GPKG (offline editable) | Local, packaged | Editable by surveyor |
| `inspection_photos` (attachments) | Local folder, packaged | Relative path |
| `survey_zones` GPKG | Local, packaged | Read-only |
| Lookup tables | Local, packaged | Read-only |
| Offline basemap (raster) | Local, packaged | z14–18, zone + 200 m buffer |
| Online basemap / WMS / WFS | Excluded | Not packaged; device must work offline |

### 1.3 Survey-zone filtering

In QGIS, set the project's extent to the survey zone polygon and use a subset string on `parcels`:
```
"survey_zone_id" = '<current-zone-uuid>'
```
**PROPOSED:** This expression is not executed. Verify syntax against the actual `parcels` column name after schema creation.

Package one QField project per survey zone (decision #19). The zone boundary digitized in QGIS drives the QFieldSync area-of-interest clip.

### 1.4 Device storage estimate (PROPOSED)

| Component | Estimate |
|---|---|
| Parcels (20–50 features, simplified) | ~1–5 MB |
| Inspections (empty at deploy, grows with use) | ~0 MB initial |
| Offline basemap (z14–18, zone + 200 m) | ~100–300 MB |
| Photos (10 max/inspection, ~2 MB each) | ~20 MB per 10 inspections |
| QField app + QGIS project overhead | ~100–200 MB |
| **Total per device** | **~250–600 MB** |

Verify against target Android device storage before packaging.

---

## 2. Parcel reference layer (read-only)

### 2.1 Layer setup
- Geometry: Polygon, EPSG:4326.
- Data source: GPKG copy of `parcels` (filtered to survey zone).
- Symbology: Single fill, light grey, thin border; label = `erf_number`.
- Labels: `erf_number` as the searchable label; no attribute editing widgets shown.

### 2.2 Read-only enforcement
**Menu path (PROPOSED):**
1. Layer → Properties → Source → check **Read-only** (if available in QGIS version).
2. Layer → Properties → Attributes Form → set all fields to **Hidden** or **Text Edit (read-only)**; suppress the `geometry` field from the form.
3. QFieldSync: Layer action = **Copy as read-only** (per-layer packaging matrix below).
4. In QField: surveyor sees parcels but has no editing tools on that layer.

**Rationale:** Enforcement travels with the package; does not rely on surveyor discipline (decision #30).

---

## 3. Inspection layer (editable)

Geometry: Point (optional inspection location), EPSG:4326. The inspection is primarily keyed by `parcel_id`; the point is the surveyor's GNSS stamp.

### 3.1 Fields, widgets, defaults, constraints

| Field | Data type | Widget | Default | Constraint | Editable? | Validation |
|---|---|---|---|---|---|---|
| `inspection_id` | UUID (text) | UUID Generator | `uuid('WithoutBraces')` | NOT NULL, PK | Yes (auto) | Uniqueness |
| `parcel_id` | UUID (text) | Value Relation → `parcels(parcel_id)` | — | FK, NOT NULL | Yes (picker) | Must exist |
| `surveyor_id` | Text | Hidden / default | Current user uid | NOT NULL | No | From manifest |
| `device_id` | Text | Hidden / default | Device id | NOT NULL | No | From manifest |
| `observed_at_utc` | DateTime | Date/Time | `now()` | NOT NULL | Yes (auto) | UTC |
| `device_timezone` | Text | Hidden | Device TZ | NOT NULL | No | — |
| `status` | Enum (6) | Value Map | COMPLETED | Controlled vocabulary | Yes | 6 states only |
| `reason_code` | Text | Value Map (conditional) | NULL | Required if status <> COMPLETED | Conditional | — |
| `revisit_requested` | Boolean | Checkbox | FALSE | — | Yes | — |
| `revisit_target_date` | Date | Date | NULL | — | Conditional | Required if revisit_requested |
| `gnss_lat` | Double | Hidden | Auto GPS stamp | — | No | [-90, 90] |
| `gnss_lng` | Double | Hidden | Auto GPS stamp | — | No | [-180, 180] |
| `gnss_accuracy_m` | Double | Hidden | Auto GPS stamp | — | No | >= 0; warn > 15 m |
| `structure_present` | Boolean | Checkbox | NULL | — | Yes | NULL = unknown |
| `structure_present_status` | Enum (4) | Value Map | NOT_OBSERVED | — | Yes | — |
| `building_condition` | Text | Value Map / Text | NULL | — | Yes | — |
| `building_condition_status` | Enum (4) | Value Map | NOT_OBSERVED | — | Yes | — |
| `roof_material` | Text | Value Map | NULL | — | Yes | — |
| `roof_material_status` | Enum (4) | Value Map | NOT_OBSERVED | — | Yes | — |
| `roof_condition` | Text | Value Map | NULL | — | Yes | — |
| `roof_condition_status` | Enum (4) | Value Map | NOT_OBSERVED | — | Yes | — |
| `access_notes` | Text | Text Edit | NULL | — | Yes | — |
| `access_notes_status` | Enum (4) | Value Map | NOT_OBSERVED | — | Yes | — |
| `extension_attributes` | JSONB | Hidden | '{}' | — | No | App-managed |
| `sync_provenance` | JSONB | Hidden | '{}' | — | No | Set at import |
| `qa_state` | Enum (6) | Hidden | IMPORTED | — | No | Set at import/QA |

**Widget notes (PROPOSED):**
- UUID Generator default: expression `uuid('WithoutBraces')` — verify QGIS version supports this exact signature.
- Value Map for `status`: 6 entries keyed to `inspection_status` enum labels.
- Value Relation for `parcel_id`: shows `erf_number` label, stores `parcel_id`.
- Conditional visibility (Attributes Form → Logic): `reason_code` and `revisit_target_date` shown only when `status <> COMPLETED` / `revisit_requested = TRUE` respectively.

---

## 4. Photograph child table

### 4.1 Relation (one-to-many)

**Menu path (PROPOSED):** Project → Properties → Relations → Add relation:
- Name: `inspection_photos`
- Referencing layer (child): `inspection_photos`
- Referencing field: `inspection_id`
- Referenced layer (parent): `inspections`
- Referenced field: `inspection_id`
- Strength: Association

### 4.2 Attachment widget (PROPOSED)

On `inspection_photos.relative_path`:
- Widget: Attachment
- Storage: Relative path
- Document storage: `attachments/` subfolder next to the GPKG
- Allow multiple: Yes (one form per photo, or multiple files per inspection via relation)

Each photo record carries its own `photo_id` UUID; `inspection_id` FK with `ON DELETE CASCADE` prevents orphans.

---

## 5. Form design (three tabs)

**Menu path (PROPOSED):** Layer → Properties → Attributes Form → drag/drop fields into three tabs:

| Tab | Fields |
|---|---|
| 1. Parcel & Access | `parcel_id`, `status`, `reason_code` (conditional), `revisit_requested`, `revisit_target_date` (conditional), `gnss_accuracy_m` (read-only display) |
| 2. Ground-truth attributes | `structure_present` + `*_status`, `building_condition` + `*_status`, `roof_material` + `*_status`, `roof_condition` + `*_status`, `access_notes` + `*_status` |
| 3. Photos | `inspection_photos` relation editor (attachment widget) |

**Mobile UX rules (PROPOSED):**
- Minimal mandatory typing: most fields are dropdowns (Value Map / Value Relation).
- `observed_at_utc`, `surveyor_id`, `device_id`, `sync_provenance`, `qa_state` hidden or auto-filled.
- Clear partial-survey and no-access workflows: `status = PARTIAL` or `NO_ACCESS` skips attribute entry; only `reason_code` required.

---

## 6. Configuration matrix

| Layer | Field | Data Type | Widget | Default | Constraint | Editable? | Offline Behaviour | Validation |
|---|---|---|---|---|---|---|---|---|
| parcels | parcel_id | UUID | Hidden | gen_random_uuid() | PK | No | Read-only copy | Immutable |
| parcels | erf_number | Text | Text Edit | — | UNIQUE | No | Read-only | — |
| parcels | geometry | Polygon | — | — | NOT NULL | No | Read-only | Valid ring |
| inspections | inspection_id | UUID | UUID Generator | `uuid('WithoutBraces')` | PK | Yes (auto) | Editable offline | Unique |
| inspections | parcel_id | UUID (FK) | Value Relation | — | FK | Yes (picker) | Offline editable | Must exist |
| inspections | status | Enum | Value Map | COMPLETED | 6 states | Yes | Offline editable | Controlled vocab |
| inspections | reason_code | Text | Value Map | NULL | Required if status <> COMPLETED | Conditional | Offline editable | — |
| inspections | gnss_accuracy_m | Double | Hidden | Auto stamp | >= 0 | No | Offline captured | Warn > 15 m |
| inspections | structure_present_status | Enum | Value Map | NOT_OBSERVED | — | Yes | Offline editable | — |
| inspection_photos | photo_id | UUID | Hidden | gen_random_uuid() | PK | Yes (auto) | Offline editable | Unique |
| inspection_photos | inspection_id | UUID (FK) | Relation | — | FK | Yes | Offline editable | Cascade delete |
| inspection_photos | relative_path | Text | Attachment | — | NOT NULL | Yes | Offline stored | Path sanitized |
| inspection_photos | file_checksum | Text | Hidden | SHA-256 | NOT NULL | No | Offline computed | Verify at import |
| survey_zones | zone_id | UUID | Hidden | gen_random_uuid() | PK | No | Read-only copy | — |
| lookup tables | * | * | * | * | * | No | Read-only copy | — |

**TESTED vs PROPOSED:** All rows above are PROPOSED — none have been validated against a running QGIS/QFieldSync installation.

---

## 7. QFieldSync per-layer packaging matrix

| Layer | QFieldSync layer action (cable packaging) | Offline editing? | Notes |
|---|---|---|---|
| `parcels` (reference polygons) | Copy as read-only | No | Immutable parcel IDs; no geometry editing |
| `inspections` | Offline editing | Yes | New inspections created offline |
| `inspection_photos` | Offline editing | Yes | Attachments stored in `attachments/` |
| `survey_zones` | Copy as read-only | No | Zone boundary for packaging clip |
| Lookup / reference tables | Copy as read-only | No | Value Map source data |
| Offline basemap (raster) | Package locally | No | z14–18, zone + 200 m buffer |
| Online-only services (WMS/WFS) | Exclude | No | Not packaged; replaced by offline data |

**Cable vs QFieldCloud (PROPOSED):** Verify that "Copy as read-only" and "Offline editing" actions behave identically in cable packaging and QFieldCloud mode. Do not assume parity.

---

## 8. Exact guidance (PROPOSED)

### 8.1 Installation & compatibility
- Install QGIS 3.40 LTR + QFieldSync plugin from the official QGIS plugin repository.
- Install QField current stable on target Android device(s).
- Verify QFieldSync version matches QGIS 3.40 major line before packaging.

### 8.2 QGIS project preparation
1. Add all layers from local GPKG sources.
2. Set project CRS to EPSG:4326; enable on-the-fly reprojection.
3. Configure layer symbology, labels, and relation (`inspections` → `inspection_photos`).
4. Set Attributes Form widgets, defaults, constraints, and conditional logic per §3–§5.
5. Set parcel layer read-only; set QFieldSync layer actions per §7.
6. Save paths as relative; save `.qgs` + data in a single project folder.

### 8.3 Area-of-interest packaging
- Use QFieldSync to select the survey zone polygon as the area of interest.
- Clip `parcels` to the zone; package basemap raster for zone + 200 m buffer at z14–18.
- Include `attachments/` folder for photo storage.

### 8.4 Device transfer
- Export package folder from QGIS; copy via USB cable to Android device (decision #25).
- QField opens the package directly; no network required at transfer time.

### 8.5 Offline testing
- Enable airplane mode on device; open full survey zone; verify parcels, forms, basemap, and photo capture all work without network (PF-01).

### 8.6 Synchronization
- Surveyor exports the package from QField (changed inspections + new photos).
- Copy back via USB; import into CapeWise via the web upload route (Deliverable F).
- QFieldCloud: NOT used in pilot (decision #2).

### 8.7 Recovery from interrupted transfers
- Package is content-checksummed (`content_checksum` on `import_batches`).
- Interrupted copy: re-copy the whole package; checksum verifies integrity on import.
- Partial import: atomic — whole batch quarantined on any failure (decision #37); no half-imported state.

### 8.8 Schema changes between field deployments
- New attribute → versioned package (`schema_version` on manifest; decision #23).
- v1 devices keep collecting; v1 imports rejected until re-packaged with v2.
- Re-issue new package to all active devices; old packages remain valid for zones not yet changed.

### 8.9 Preventing stale packages / overwrites / re-sync
- Each package has a unique `package_uuid`; re-import of same UUID = idempotent no-op (decision #15).
- Surveyors work on isolated per-tester zones (decision #19) — no same-parcel overlap between testers in pilot.
- Never re-export the same package to the same device after changes without incrementing the package version.
