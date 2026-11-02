<!--
FILE: docs/integration/qfield-pilot/F-synchronization-import-design.md
PURPOSE: Synchronization and import design — field-package ingestion pipeline, validation rules, duplicate handling, error behavior, provenance, QA state machine, and backup design for PF-09.
LAST-VERIFIED: 2026-11-01
CHANGE NOTES:
  - 2026-11-01: Created from 46 locked interview decisions. PROPOSED; not yet implemented.
-->
# Deliverable F — Synchronization and Import Design

**Status:** PROPOSED. Builds on Deliverable E (data contract) and Deliverable D (QGIS/QFieldSync config). Not yet implemented in code.

---

## 1. End-to-end pipeline

```
Field Package → Integrity Validation → Staging → Normalization → Idempotent Import → Pending QA → Approval → Authoritative Data (linked evidence only)
```

### 1.1 Import file formats

| Artifact | Format | Notes |
|---|---|---|
| Field package | ZIP of QFieldSync output (`.qgs` + GPKG + `attachments/` folder) | Single package per surveyor per zone |
| Package manifest | `manifest.json` at package root | See §1.2 |
| Observation data | GPKG vector layer (`inspections`, `parcels`, `survey_zones`) | EPSG:4326 |
| Photographs | Individual files under `attachments/` | JPEG/PNG; EXIF preserved |
| Checksums | SHA-256 per file + package-level `content_checksum` | Verified at import |

### 1.2 Package manifest (`manifest.json`)

```json
{
  "package_uuid": "550e8400-e29b-41d4-a716-446655440000",
  "schema_version": "1",
  "device_id": "android-serial-or-attestation-id",
  "surveyor_id": "firebase-auth-uid",
  "survey_zone_id": "zone-uuid",
  "created_at": "2026-11-01T10:00:00Z",
  "content_checksum": "sha256-hex-of-package",
  "package_size_bytes": 1234567,
  "layers": ["parcels", "inspections", "inspection_photos", "survey_zones"],
  "attachment_root": "attachments/",
  "source": "qfieldsync"
}
```

### 1.3 Import route

**Authenticated Express route (decision #12):** `tenant_admin` uploads the package via the CapeWise UI. Firebase ID-token gated; tenant scoping via existing `applyRequesterScope()`.

**Payload bounds:** bounded payload size per §9 baseline (500 MB package cap, decision #40); multipart streaming to Blob temp staging.

---

## 2. Validation pipeline (server-side)

All steps execute in order. Any failure → whole batch to `FAILED`/`QUARANTINED` with `error_diagnostics` (decision #37 — atomic per package, no partial import).

### Step 1 — Integrity validation
- Verify package is a valid ZIP.
- Verify `manifest.json` parses and contains all required fields.
- Verify `content_checksum` matches actual package bytes (SHA-256).
- Verify package size ≤ cap.

### Step 2 — Schema / version validation
- Verify `schema_version` is supported by this CapeWise deployment.
- Reject unsupported versions (no silent upgrade).

### Step 3 — UUID / FK validation
- Every `inspection.parcel_id` must resolve to an existing `parcels.parcel_id`.
- Every `inspection_photos.inspection_id` must resolve to an imported inspection.
- `device_id` and `surveyor_id` in manifest must match the authenticated uploader's tenant and device attestation.

### Step 4 — File hash verification
- For each photo: compute SHA-256 of the file; compare against `file_checksum` recorded in GPKG attributes (if present) or recompute and store.
- Mismatch → batch quarantined.

### Step 5 — Spatial geometry validation
- Validate parcel polygons: valid rings, no self-intersections (Turf.js client-side until PostGIS confirmed).
- Reject Null-Island `[0,0]` centroids (root `AGENTS.md` §3).
- Verify longitude `[-180, 180]`, latitude `[-90, 90]`.
- Reject geometries beyond ±85.0511 latitude where `toEPSG3857` is used downstream.

### Step 6 — Attachment path sanitization
- `relative_path` must not contain `..`, absolute paths, or drive letters.
- Resolve path relative to `attachment_root` only; reject escapes.

### Step 7 — Transaction boundaries
- Firestore write first (durable), then best-effort SQL upsert (`src/db/operations.ts` pattern).
- All rows of one batch in a single logical transaction; on SQL failure, Firestore remains the source of truth and SQL is retried as best-effort mirror.

### Step 8 — Retry behavior
- Atomic per package: no partial import.
- Retry = re-upload the same package (idempotent by `package_uuid`).
- No auto-retry with backoff (decision #38) — transient vs permanent errors are hard to distinguish.

### Step 9 — Duplicate detection (two-level idempotency, decision #15)
- Level 1 (package): same `package_uuid` → idempotent no-op, return original batch.
- Level 2 (record): same `inspection_id` with different `content_hash` → quarantine for human review (never overwrite).
- Two distinct `inspection_id`s for the same parcel → both retained (PF-06/PF-07).

### Step 10 — Import error reporting
- `error_diagnostics` text on `import_batches` + per-record diagnostics on `import_records`.
- Quarantine workspace (`/qa/imports`) shows diagnostics with Retry/Discard actions (decision #38).

### Step 11 — Conflict resolution
- Surveyors cannot self-approve: `standard_user` can import only via `tenant_admin` uploader; QA approval requires `tenant_admin` or `super_admin` (3-role model, no new `qa_reviewer` claim in pilot).
- Conflicting observations on same parcel are both retained; QA resolves via side-by-side comparison (decision #33).

### Step 12 — Audit logging
- Every import: batch record with `started_at`, `completed_at`, `import_state`, `error_diagnostics`, `source_archive_location`.
- Every QA transition: `from_state → to_state`, actor uid, timestamp, reason code (if rejection/correction).
- Archive location: immutable Blob path (decision #5).

### Step 13 — Safe rejection and quarantine
- Failed validation → batch `QUARANTINED`; no rows promoted to `inspections`/`inspection_photos`.
- Quarantined batches visible in `/qa/imports`; operator can fix source package and re-upload (same `package_uuid` = idempotent).

---

## 3. QA workflow state machine

```
IMPORTED → PENDING_QA → IN_REVIEW → { APPROVED | REJECTED | NEEDS_CORRECTION }
```

### 3.1 States

| State | Meaning | Who can enter | Who can exit |
|---|---|---|---|
| `IMPORTED` | Package ingested, not yet queued for QA | Import service | QA reviewer (move to PENDING_QA) |
| `PENDING_QA` | Waiting for review | Import service, QA reviewer | QA reviewer (move to IN_REVIEW) |
| `IN_REVIEW` | Actively being reviewed | QA reviewer | QA reviewer (APPROVED / REJECTED / NEEDS_CORRECTION) |
| `APPROVED` | Verified ground truth (linked evidence only) | QA reviewer | Terminal |
| `REJECTED` | Failed QA; immutable | QA reviewer | Terminal (resurvey = new inspection) |
| `NEEDS_CORRECTION` | Fixable on device | QA reviewer | Surveyor resurvey → new inspection |

### 3.2 Rules

- **Surveyors cannot self-approve:** `standard_user` has no transition to `APPROVED`. Only `tenant_admin`/`super_admin` can move records through QA states (3-role model, decision #13).
- **QA users can inspect photos and history:** `/qa/inspections` shows photo thumbnails (EXIF-stripped at view layer, decision #11) and the full observation history per parcel (side-by-side for contradictory records, decision #33).
- **Approval decisions logged:** actor uid, from→to state, timestamp, reason code, stored as audit events.
- **Rejected records remain traceable:** `REJECTED` stays in `inspections` with `qa_state`; not deleted.
- **Approved observations do not overwrite canonical parcel data:** no write-back in pilot (decision #17). Approved records remain linked evidence on the parcel.
- **Reprocessing does not bypass QA:** re-importing a package never changes `qa_state`; only QA reviewer transitions states.

### 3.3 Role mapping (3 roles, decision #13)

| Role | Can import | Can QA approve | Can view QA workspace |
|---|---|---|---|
| `super_admin` | Yes | Yes | Yes |
| `tenant_admin` | Yes (own tenant) | Yes (own tenant) | Yes (own tenant) |
| `standard_user` (surveyor) | No | No | No |

---

## 4. Backup design (for PF-09)

**PF-09:** The original package and observation data can be restored from backup.

### 4.1 What is backed up

| Artifact | Location | Immutability |
|---|---|---|
| Original field package (ZIP) | Azure Blob, `imports/archive/{batch_uuid}/` | Immutable (write-once) |
| Extracted photos | Azure Blob, `imports/photos/{inspection_id}/` | Immutable |
| Import batch metadata | `import_batches` (Firestore + SQL mirror) | Append-only state changes |
| QA audit log | Append-only audit events | Immutable |

### 4.2 Backup-and-restore test (concrete, verifies PF-09)

1. **Create:** Surveyor collects a package with ≥2 inspections (one parcel × 2 observations) + ≥2 photos; exports via QField.
2. **Import:** `tenant_admin` uploads via web route; batch reaches `IMPORTED` → `PENDING_QA`.
3. **Snapshot:** Record `batch_uuid`, `package_uuid`, `content_checksum`, `source_archive_location`; compute a second SHA-256 of the Blob archive object.
4. **Simulate loss:** Delete (or simulate deletion of) the local device copy and the Firestore/SQL rows for that batch (mark `import_state = 'QUARANTINED'` or soft-delete).
5. **Restore:** Re-upload the identical package ZIP from the Blob archive. Verify:
   - Import is idempotent (same `package_uuid` → no duplicate rows).
   - `imported_count` matches original.
   - Both inspections and both photos resolve; `file_checksum` matches.
   - QA state is preserved (`PENDING_QA` or whatever it was).
6. **Assert:** Restored data equals pre-loss data (checksum + row counts + photo checksums). PF-09 = PASS only if all hold.

### 4.3 Retention

- Immutable archive: retain indefinitely (or per owner-defined retention); never overwrite.
- `import_batches`/`import_records`: append-only; state changes create new records, not updates.

---

## 5. Data flow summary

```
QField device
   │  (offline collection; GPKG + attachments)
   ▼
USB copy of package ZIP
   │
   ▼
CapeWise UI: tenant_admin uploads → Express route (Firebase ID-token gated)
   │
   ▼
[Validation pipeline §2 — atomic, checksum-verified]
   │
   ├─ FAIL → import_batches.QUARANTINED → /qa/imports (Retry/Discard)
   │
   ▼
[Import — Firestore first, SQL best-effort mirror]
   │
   ▼
inspections.qa_state = IMPORTED → PENDING_QA
   │
   ▼
[QA state machine §3 — tenant_admin only]
   │
   ├─ APPROVED → linked evidence (no parcel write-back)
   ├─ REJECTED → immutable; resurvey = new inspection
   └─ NEEDS_CORRECTION → surveyor resurvey
   │
   ▼
Source-of-truth: Firestore (durable); SQL mirror (best-effort); Blob archive (immutable)
```
