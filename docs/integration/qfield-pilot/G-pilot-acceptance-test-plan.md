<!--
FILE: docs/integration/qfield-pilot/G-pilot-acceptance-test-plan.md
PURPOSE: Pilot acceptance test plan — the nine mandatory QField criteria (PF-01..09), executable test cases, evidence expectations, and the current verification dashboard.
LAST-VERIFIED: 2026-11-01
CHANGE NOTES:
  - 2026-11-01: Created from master prompt §5 and 46 locked decisions. All 9 tests are NOT TESTED — no QGIS/QField execution has occurred in this session.
-->
# Deliverable G — Pilot Acceptance Test Plan

**Authority:** Master prompt §5 (Mandatory QField Pilot Acceptance Checklist).  
**Current verification dashboard: 0/9 verified.** All criteria are `NOT TESTED`.  
**Rule:** Do not mark PASS based on documentation, sample code, or architectural reasoning. Each criterion requires an executable test, expected outcome, actual result, and retained evidence. Pilot acceptance requires 9/9 PASS and no unresolved critical data-integrity defects.

**Permitted status values:** NOT TESTED | PASS | FAIL | BLOCKED.

---

## 1. Verification dashboard

| Test ID | Title | Status | Defect | Retest |
|---|---|---|---|---|
| PF-01 | Full survey zone open with mobile data disabled | NOT TESTED | — | — |
| PF-02 | Parcel IDs stable; reference polygons not editable | NOT TESTED | — | — |
| PF-03 | New inspection gets unique UUID + correct parcel association | NOT TESTED | — | — |
| PF-04 | Multiple photos retain file links + metadata after sync | NOT TESTED | — | — |
| PF-05 | Partial and no-access surveys recorded without invented attributes | NOT TESTED | — | — |
| PF-06 | Two records for same parcel remain distinct observations | NOT TESTED | — | — |
| PF-07 | Duplicate imports rejected or handled idempotently | NOT TESTED | — | — |
| PF-08 | Records remain PENDING QA until approved in CapeWise | NOT TESTED | — | — |
| PF-09 | Original package + observation data restorable from backup | NOT TESTED | — | — |

**Critical data-integrity defects unresolved: 0 (none identified yet; none tested).**

---

## 2. Test cases

### PF-01: A surveyor can open the full survey zone with mobile data disabled

| Field | Value |
|---|---|
| **Preconditions** | QField package installed on Android device; survey zone basemap + parcels packaged; device in airplane mode (mobile data + Wi-Fi off). |
| **Procedure** | 1. Enable airplane mode. 2. Open QField project. 3. Pan/zoom across the entire survey zone polygon. 4. Confirm all parcels render with labels and the offline basemap is present. |
| **Expected Result** | All parcels in the zone render; basemap tiles display at z14–18; no network error dialogs; no missing-tile placeholders within the zone. |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | Screen recording of device in airplane mode showing full zone navigation; QField log showing zero network requests. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-02: Parcel IDs remain stable; reference polygons cannot be edited

| Field | Value |
|---|---|
| **Preconditions** | QField project open; parcel layer visible; surveyor has an editable inspection layer. |
| **Procedure** | 1. Attempt to select and move/edit a parcel vertex. 2. Attempt to change a parcel attribute (erf_number). 3. Confirm parcel layer has no editing tools enabled. 4. Record erf_number before and after. |
| **Expected Result** | No editing tools available on parcel layer; erf_number and geometry unchanged; QFieldSync read-only layer action enforced (Deliverable D §7). |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | Screenshot of parcel layer properties showing read-only; before/after erf_number values; attempted edit rejected by QField. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-03: A new inspection receives a unique UUID and correct property association

| Field | Value |
|---|---|
| **Preconditions** | Parcel layer loaded; at least one parcel selected; inspection form accessible. |
| **Procedure** | 1. Create a new inspection on a chosen parcel. 2. Record the generated `inspection_id`. 3. Confirm `parcel_id` matches the selected parcel's `erf_number`. 4. Create a second inspection on a different parcel; confirm different `inspection_id`. |
| **Expected Result** | `inspection_id` is a UUID (format `xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx`); `parcel_id` FK resolves to the chosen parcel; two inspections have distinct UUIDs. |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | Exported GPKG inspection attribute table showing UUIDs and parcel associations; QField form screenshot. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-04: Multiple photographs retain file links and metadata after synchronization

| Field | Value |
|---|---|
| **Preconditions** | An inspection created; device camera accessible; `attachments/` folder packaged. |
| **Procedure** | 1. Attach ≥2 photos to one inspection in QField. 2. Export package from QField. 3. Import into CapeWise. 4. Confirm both photo file links resolve and `file_checksum` matches. 5. Confirm EXIF capture timestamp and GPS metadata retained in archive. |
| **Expected Result** | Both photos import successfully; `inspection_photos` rows exist with valid `relative_path` and matching `file_checksum`; EXIF metadata preserved in Blob archive (full EXIF archived, stripped at view layer per Deliverable E). |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | Import batch record showing `imported_count`; `inspection_photos` rows; SHA-256 comparison of photo before/after import. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-05: Partial and no-access surveys can be recorded without invented attributes

| Field | Value |
|---|---|
| **Preconditions** | Inspection form open on a parcel; controlled status vocabulary loaded (6 states + reason codes). |
| **Procedure** | 1. Record a `PARTIAL` inspection: set status, skip ground-truth attributes, provide `reason_code`. 2. Record a `NO_ACCESS` inspection: set status, provide `reason_code`, no photos required. 3. Confirm no attribute is forced to `false`/`0`/blank when the surveyor did not observe it. |
| **Expected Result** | Both records save successfully; ground-truth attributes are `NULL` + `status = NOT_OBSERVED` (not `false`); `reason_code` populated; no mandatory attribute entry required for non-completed statuses. |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | Inspection rows showing `structure_present = NULL`, `structure_present_status = NOT_OBSERVED`, `status` = PARTIAL/NO_ACCESS, `reason_code` present. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-06: Two records for the same parcel remain distinct observations

| Field | Value |
|---|---|
| **Preconditions** | One parcel with at least one existing inspection. |
| **Procedure** | 1. Create inspection #1 on parcel X (complete, with photo). 2. Create inspection #2 on the same parcel X (partial, different date). 3. Import both. 4. Query `inspections` where `parcel_id` = X. |
| **Expected Result** | Two distinct rows with distinct `inspection_id` UUIDs, same `parcel_id`, different timestamps; neither overwrites the other; both visible in QA side-by-side comparison. |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | Query result showing two rows; side-by-side QA view screenshot. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-07: Duplicate imports are rejected or handled idempotently

| Field | Value |
|---|---|
| **Preconditions** | One package already imported (batch exists with `package_uuid`). |
| **Procedure** | 1. Re-upload the identical package ZIP. 2. Attempt re-import of same `package_uuid`. 3. (Optional) Re-export with same `inspection_id` but modified content → expect quarantine. |
| **Expected Result** | Same `package_uuid` → idempotent no-op, no new rows, returns original batch. Same `inspection_id` + different `content_hash` → quarantined, not overwritten. |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | `import_batches` showing `imported_count` unchanged after re-upload; quarantine record for content-hash mismatch. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-08: Records remain PENDING QA until approved in CapeWise

| Field | Value |
|---|---|
| **Preconditions** | Package imported; records at `qa_state = IMPORTED` → `PENDING_QA`. |
| **Procedure** | 1. Confirm records are not visible as approved ground truth anywhere. 2. Log in as `standard_user` (surveyor) — confirm no approve action available. 3. Log in as `tenant_admin` — move record through `IN_REVIEW` → `APPROVED`. 4. Confirm state transition logged (actor, timestamp, reason). |
| **Expected Result** | Records stay `PENDING_QA` until a `tenant_admin`/`super_admin` explicitly approves; surveyor cannot approve; transition audit trail present. |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | QA state transition log; `/qa/inspections` view showing state changes; surveyor UI lacking approve button. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

### PF-09: The original package and observation data can be restored from backup

| Field | Value |
|---|---|
| **Preconditions** | Completed PF-01 through PF-08 on a test package; Blob archive contains the original ZIP. |
| **Procedure** | 1. Record `batch_uuid`, `package_uuid`, `content_checksum`, row counts, photo checksums. 2. Simulate data loss (delete local copy; soft-delete batch rows). 3. Re-upload the identical package from the Blob archive. 4. Verify idempotent restore: same row counts, matching checksums, QA state preserved. |
| **Expected Result** | Restored data matches pre-loss data exactly (checksum + row counts + photo checksums); no duplicate rows; QA state unchanged. |
| **Actual Result** | (to be recorded on execution) |
| **Evidence** | Blob archive SHA-256; import batch record before/after; row-count comparison; photo checksum comparison. |
| **Status** | NOT TESTED |
| **Defect** | — |
| **Retest** | — |

---

## 3. Evidence retention standard

For each executed test, retain:
- **Test record:** the completed table row above (Actual Result, Evidence, Status, Defect, Retest).
- **Artifacts:** screenshots, screen recordings, exported GPKG attribute tables, import batch records, checksum comparisons, QA transition logs.
- **Storage:** `.ai-memory/evidence/<YYYY-MM-DD>-pf-XX/` (gitignored, machine-local; never committed).

---

## 4. Entry criteria for Phase 2 (Pilot)

Before executing any PF test:
1. QGIS 3.40 LTR + QFieldSync + QField installed and version-combination verified (Deliverable D §8.1).
2. CoCT Open Data erf licence verified for offline device redistribution (or synthetic parcels substituted, recorded as ASSUMPTION).
3. Survey zone (20–50 parcels, one suburb) digitized and packaged (Deliverable D §8.3).
4. Import route + QA workspace built and gated (Deliverable F).
5. `test:quality`, `security:gate`, `governance:gate`, `docs:links` all green on the pilot branch.

---

## 5. Exit criteria

- 9/9 tests `PASS`.
- Zero unresolved critical data-integrity defects.
- Evidence retained for all 9 tests.
- Any FAIL/BLOCKED test resolved and retested to PASS, or explicitly deferred with owner approval (recorded as a blocker, not silently dropped).
