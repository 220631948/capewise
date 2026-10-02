# Task 1 report — Dossier de-fabrication (P0 data integrity)

STATUS: DONE_WITH_CONCERNS (all acceptance criteria met; concerns are environmental, see §6)
Commit: 8f485679a15530b1890639e6841c4316e8375bdf
Message: `fix(dossier): honest unknown states, remove fabricated figures (task 1)`

## 1. Pre-start

- `git status --short` at start: CLEAN (no output). HEAD = base commit
  b90e315f6658bf844c926f41bf7d2b7af4d05456. Proceeded.

## 2. Changed files (allowlist only, committed)

- `src/services/dossierModel.ts` (new, 264 lines, §10 header) — pure
  `buildDossierModel(properties: any, lngLat: [number, number])` returning
  exactly the brief's shape plus `estimated: boolean` on each history point
  (required to honor "anchored back-calculation must be labeled estimated").
  Rules enforced in code: no ERF-digit math; no hardcoded money/distances/
  rates; history emitted ONLY when `officialValueZar` exists (explicit
  caller series rendered as-given, otherwise back-calculation ONLY from a
  caller-supplied rate key, every non-anchor point `estimated: true`,
  else `[]`); flood-flag (`zoning.includes('OS')` / `floodRisk==='High'`)
  is the sole risk signal (`FLOOD_FLAG_RISK_SCORE = 78` band marker, else
  null/`'unknown'`).
- `src/components/report/PropertyPDFReport.tsx` (edit, props
  `properties, lngLat, layerId` UNCHANGED) — consumes the model via
  `useMemo`; "Unknown — insufficient data" states for value/growth/
  confidence/area/table/chart/risk/coast; badge "Verified Spatial Record"
  → "Spatial Record"; "High (AVM)" → quality-driven label ("Official
  record" / unknown); footer strengthened with "Figures appear only where
  official records exist; unknown fields are shown as unknown rather than
  estimated." Removed inline fabrications: ERF-digit modulo, `'1.8'`
  default, `1850000` fallback, `1.038` history multiplier.
- `scripts/test-dossier-trust.ts` (new, tsx pattern, §10 header) — 23
  assertions covering all brief SCOPE bullets.

## 3. Gates (all green)

- `npx tsc --noEmit` → exit 0 (both JSX call sites compile untouched).
- `npx eslint src/services/dossierModel.ts
  src/components/report/PropertyPDFReport.tsx scripts/test-dossier-trust.ts`
  → exit 0, 0 errors (4× `no-explicit-any` warnings, consistent with the
  repo's documented debt; `properties: any` is brief-mandated; scripts/
  is eslint-ignored by repo config).
- `npx tsx scripts/test-dossier-trust.ts` → 23 passed, 0 failed.
- `git diff --check` → exit 0, no output.
- Post-commit `git status --short` → clean except this uncommitted report
  (not allowlisted, intentionally left uncommitted).

## 4. Fabrication-grep evidence (dossier path)

`grep -n -e '1850000' -e '1\.038' -e '1\.8' -e 'Verified' -e 'AVM' -e
'replace(/\D' src/services/dossierModel.ts
src/components/report/PropertyPDFReport.tsx` hits ONLY §10 CHANGE NOTES
history prose (brief-excluded): dossierModel.ts:42 ("1.8km", "R1.85M"),
PropertyPDFReport.tsx:41–43 ("R1.85M", "3.8%", "Verified Spatial",
"High (AVM)"). Zero hits in executable code. `grep -e '3\.8' -e '% 25'`
likewise history-only. No ERF-digit arithmetic remains on the dossier path.

## 5. Acceptance criteria

1. Grep-clean per above (exclusions as briefed). ✅
2. Empty/valueless parcel → all nulls, `riskTrend 'unknown'`, history `[]`
   (suite §1 + component unknown states). ✅
3. Flood-flag parcels → derived non-null risk (score 78 / High /
   `derived-flood-flag`); OS-zoning and `floodRisk==='High'` both covered. ✅
4. Call-site check: only **2** JSX `<PropertyPDFReport` call sites exist in
   this tree (`ParcelDetailPage.tsx:730`, `ProjectDetailPage.tsx:591`),
   both pass `properties/lngLat/layerId` unchanged and compile under tsc.
   (Brief says 4 — see concern b.) ✅
5. Suite green, gates green, commit contains exactly the 3 allowlisted
   files (`git show --stat`: 3 files, +590/−50). No push/reset/stash/clean
   performed; no subagents dispatched. ✅

## 6. Concerns (environmental — no criterion impacted)

a. **Branch mismatch (not acted on):** this worktree is on
   `feat/property-intelligence-package` at base `b90e315`, while the plan
   names `feat/udz-tax-dossier-hardening` (which has since advanced to
   `f9e1cac` and does NOT contain `b90e315`). Per the no-reset / no-touch-
   foreign-work constraints I stayed put and committed here; the
   orchestrator should cherry-pick `8f48567` onto the campaign branch
   (expect a possible semantic overlap: that branch's newer
   `PropertyPDFReport.tsx` has diverged from base).
b. **Call-site count:** brief says 4, tree contains 2 JSX usages (the other
   two may have been pdf-lib `generatePropertyPDFReport` callers counted at
   plan time, or since removed). Props are unchanged so any out-of-tree
   caller is unaffected; NOT treated as a 4th-pattern break (no new pattern
   encountered), hence DONE_WITH_CONCERNS rather than NEEDS_CONTEXT.
c. `pdfGenerator.ts` (pdf-lib path) still carries its own `2500000`
   fallback + 4% trajectory — out of scope for Task 1 (allowlist), flagged
   for a follow-up task.
