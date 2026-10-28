<!--
FILE: docs/audits/frontend-overhaul/2026-10-28/BLOCKERS.md
PURPOSE: Blocker register for the CapeWise Frontend Overhaul campaign (B6 closeout).
LAST-VERIFIED: 2026-10-28
CHANGE NOTES: Authored at B6 closeout. No active blockers; one known non-blocking defect and one deferred improvement registered.
-->

# Blockers — CapeWise Frontend Overhaul (B6 Closeout)

**Branch:** `fix/frontend-overhaul-2026-10-28`
**Date:** 2026-10-28 (Africa/Johannesburg)

---

## 1. Active Blockers

**None.** All batches B0–B6 are merged and all gates pass on current HEAD. No work is blocked.

---

## 2. Known Non-Blocking Issues (carried forward)

| ID | Severity | Location | Summary | Disposition |
| :--- | :--- | :--- | :--- | :--- |
| DEFECT-M2-003 | P3 (Low) | `src/pages/app/Map3DPage.tsx` / MapLibre worker pool | Under SwiftShader software WebGL, high-zoom terrain elevation mesh requests periodically throw `can't deserialize unregistered class StructArrayLayout2i4ub8`. | Non-blocking; renderer-specific; no product impact observed. No campaign action. |
| MapPage chunk weight | Deferred | `dist/assets/MapPage-*.js` (399,924 B) | Route chunk flagged by audit. Splitting requires a hardware-GL runner for stable TBT baseline; `vendor-gis` (1.1 MB) is the larger split win. | Filed as deferral; preconditions documented in `RESIDUAL-LEDGER.txt`. |
| Sidecar `jules-pr-auto-merge-cron.sh` | Informational | `scripts/jules-pr-auto-merge-cron.sh` | Unreferenced PR auto-merge script present in tree; no secrets found. Must be reviewed before any merge to trunk. | Not part of campaign; excluded from all commits. |

---

## 3. Residual Token Inversions (registered, not swept)

Per the plan of record, these were deliberately left for a per-file review pass:

| Residual | Count | Disposition |
| :--- | :--- | :--- |
| `dark:bg-surface-(700\|800\|900\|950)` | 601 occurrences / 135 files | Drop only when a base counterpart exists on the same element |
| `dark:text-surface-(50\|100\|200\|300)` | 612 occurrences | Same rule |
| `surface-950` outside `.public-editorial` | 64 files | Ledger only; sanctioned use is public landing/sign-in/sources |
| `white`/`black` surface/border utilities | 13 occurrences | Ledger only; not a fail-class |

Full detail: `docs/audits/frontend-overhaul/2026-10-28/RESIDUAL-LEDGER.txt`.

---

## 4. Escalation Conditions

Escalate to a human if any of the following arise in the next session:
- A P0/P1 defect is discovered during the residual token sweep.
- The `jules-pr-auto-merge-cron.sh` script is found to reference credentials or production endpoints.
- Merge to trunk is requested (requires PR review; campaign agents do not merge).
