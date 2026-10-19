<!--
FILE: docs/notebooklm/UPLOAD_PLAYBOOK.md
PURPOSE: Current NotebookLM release hold and prerequisites, with the earlier upload instructions preserved as history. Separates verified source-format limits from unverified account capacity.
LAST-VERIFIED: 2026-10-16 (current archive comparison; release hold)
CHANGE NOTES: 2026-10-14: created by B7 of AUDIT-2026-10 (audited revision 5eab8fc).
  - 2026-10-15 (Codex continuation): preserved historical content; added current evidence, limitations and review disposition.
  - 2026-10-15 (acceptance follow-up): clarified archive mismatch wording as a dated pre-continuation comparison.
  - 2026-10-16 (Codex continuation): rechecked candidate paths, current bytes, archive members and bounded secret patterns; kept all sources on hold.
-->

# Upload Playbook — CapeWise master notebook

## Current instruction — HOLD (2026-10-16)
Do not upload or regenerate the existing Desktop package. The 199 candidate paths are present and tracked, but every row remains REVIEW_REQUIRED pending material-claim review, sensitivity disposition and owner-approved source selection. The existing archive SHA-256 is 4bdcbae960b04622b8420e3da7aa6155ac69acbf42d4e8b54cd75549359f2373; 132 candidate members match current bytes and 67 differ. Its README is replaced by a generated handoff. The archive contains only Markdown files, but byte divergence makes it unsuitable as a faithful current source package. The SOURCE_PROVENANCE.md table records per-file current and archive states. No account access, upload or package mutation occurred.
Historical 2026-10-15 wording, superseded by the current HOLD above: the earlier comparison found five further candidate-member byte mismatches; that was a dated count, and the 2026-10-16 comparison now records 62 mismatches.

The sections below preserve the earlier handoff instructions as history. They do not authorize an upload, a paid plan purchase, inclusion of untracked campaign material, or transmission of unresolved security findings. A private notebook alone does not establish that internal security details are necessary for external processing.

Revalidation on 2026-10-15 of Google's [source types and limits](https://support.google.com/gemininotebook/answer/16215270) confirms `.md`, 500,000 words / 200 MB per source, and 50 sources for Free users. The current [usage-limit page](https://support.google.com/gemininotebook/answer/17670842) describes plan-dependent usage multipliers; it does not substantiate the earlier 100/300/500–600 source-capacity table. Paid-tier source capacity and the user's account remain **UNVERIFIED**. No account was accessed.

The candidate list's actual tier totals are **36 / 113 / 50** for P0/P1/P2, respectively. Use the manifest's explicit row tiers rather than the older approximate groups below. These are candidates, not a released upload set.

Before a new release: validate every selected source's material claims, with individual priority review for P0 sources; preserve explicit UNVERIFIED labels wherever evidence remains incomplete; reconcile sensitivity and proposal status; exclude or approve untracked candidates; bind exported members to per-file hashes; keep package instructions at a distinct path from canonical source files; compare all member bytes; verify account capacity without assuming an upgrade. The deferred bundle index is a design outline, not an executable fallback or completed bundle set.

## Historical instructions — 2026-10-14 (superseded by HOLD)

**Facts checked 2026-10-14 against official Google support pages** (`support.google.com/gemininotebook/answer/16215270` and `.../16213268`): `.md` is a natively supported direct-upload format; per-source cap 500,000 words / 200 MB (all CapeWise docs are far below); sources per notebook: **Free 50 · Plus 100 · Pro 300 · Ultra 500–600**. Google does not document a per-batch cap on the file picker — batch-of-200 picker behavior is unverified; upload in groups of ~50.

## Path A — Pro/Ultra account (recommended; 199 sources in ONE notebook)

1. Create one notebook: **“CapeWise — Repository-Verified Knowledge Base (rev 5eab8fc, 2026-10-14)”**.
2. Upload from the handoff package `~/Desktop/CapeWise-Notebook-Sources.zap` (zip container, `.md` payload + `MANIFEST.txt`), in this order (tier-first so grounding is anchored before secondary material):
   1. **P0 core (39):** `docs/audits/AUDIT-2026-10-*` (4), `docs/audits/*` (8), `docs/planning/*` (18), `docs/DOCUMENTATION_MAP.md`, notebooklm meta (4: manifest, provenance, playbook, validation-questions), `BUNDLES/README.md`.
   2. **P1 contracts & specs (~90):** `AGENTS.md`, canonical `docs/decisions/` keeps (9), `docs/features/*` (29), `docs/engineering/*` (16), `docs/specifications/*` (21 incl. evidence), `docs/ai/gemini-integration.md` (+4 ai keeps), `docs/API_CONTRACTS.md`, `docs/SECURITY.md` (root), `docs/DATA_MODEL.md`, `docs/GIS_DATA_GOVERNANCE.md`, `docs/REQUIREMENTS.md`, `docs/PRODUCT.md`, `docs/notebooklm` remaining, `docs/REPORTING_AND_PROVENANCE.md`, `docs/OPERATIONS.md`, `docs/DEPLOYMENT.md`, `docs/OBSERVABILITY.md`, `docs/TESTING.md`, `docs/COMMERCIAL_MODEL.md`, `docs/DESIGN_SYSTEM.md`.
   3. **P2 supporting (~70):** `docs/architecture/*` keeps (14), `docs/product/` 3 keeps, `docs/performance/*` (9), `docs/ui-ux/*` (6), `docs/competitive/*` (3), `docs/agent/*` (3), `docs/gis/*` (4), `docs/security/*` (4), `docs/azure-storage/*` (2), `docs/operations/*` (3), `docs/data/*` (1), `docs/plans/*` (2), `docs/qa/*` (2), root README/ARCHITECTURE/DESIGN/CONTRIBUTING/CHANGELOG/HANDOVER/SECURITY/PROJECT_STRUCTURE.
3. **Skip before upload:** the 3 `REVIEW_REQUIRED` files until glanced at (provenance §3); optional to include after.
4. Pin expectations in the notebook's custom instructions: cite repository paths; keep PROPOSED ≠ approved; never present 2026-10-14 PARTIAL/UNKNOWN rows as shipped.
5. Verify grounding with the 20 questions in [`VALIDATION_QUESTIONS.md`](VALIDATION_QUESTIONS.md).

## Path B — Free/Plus account (≤50/≤100 sources)

Do not split one brain across notebooks (cross-notebook grounding does not happen). Instead upload **topic bundles**: materialize the 12 theme groups listed in [`BUNDLES/README.md`](BUNDLES/README.md) (one consolidated `.md` per theme, provenance header per section) — 12 sources fit any tier. Bundle materialization was **deferred** by this campaign (user chose direct ≤200 upload); the index prescribes the exact membership so a follow-up pass can generate them mechanically without re-auditing.

## Handoff package

- Location: `~/Desktop/CapeWise-Notebook-Sources.zap` (zip archive; `.md` members only + `MANIFEST.txt` row list). Created by copy — **nothing in the repository was moved, renamed, or deleted** to produce it.
- Regenerate after any repo doc change (docs drift ⇒ manifest stamp says `rev 5eab8fc`).

## Never-do list (audit policy)

No account access by the agent; no auto-sync/Drive write-back; no PDF conversion (lossy, unnecessary — md is native); no uploading excluded files; no treating NotebookLM answers as verification evidence for repo claims.
