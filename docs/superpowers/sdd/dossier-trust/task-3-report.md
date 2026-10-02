# Task 3 report — Dossier UDZ tax section + indicative export warning (P1)

## Status
DONE_WITH_CONCERNS (implementation complete, all gates green; commit was created
by an external agent on the shared branch capturing this session's working tree —
see §Concerns).

## Commit
- SHA: `bafdaa03de41d7e7d4019b9eedde2ab23113f3a6`
- Message: `feat(dossier): UDZ tax section with indicative-boundary warning (task 3)`
- Base: `21ea45113edce1f7f177525833cde0c71da08bbc` (verified pre-start clean +
  `src/services/dossierModel.ts` present from Task 1).
- Allowlist check: commit touches ONLY the 4 brief-allowlisted files
  (446 insertions, 30 deletions, no other paths).

## What was done
Work item A — dossier Section 4 (real engine, no reimplemented math):
- `src/services/dossierModel.ts`: new `DOSSIER_TAX_ILLUSTRATIVE_CAPEX_ZAR`
  (R10m constant), `DossierTaxSection` type, and `buildTaxSection(properties,
  lngLat)` delegating to `UdzTaxService.checkEligibility` /
  `calculateAmortization` (fixed R10m refurbishment, 27% tax, 10% discount).
  Invalid/missing/out-of-bounds/`[0,0]` coords → `{ coordValid: false,
  ...nulls }`, never throws (boolean local EPSG:4326 check + safe wrappers).
  boundaryQuality/provenanceNote passed through from the matched/nearest zone.
  §10 header updated (new key elements, deps, change note, agent notes).
- `src/components/report/PropertyPDFReport.tsx`: Section 4 "UDZ Tax Position
  (Advisory)" — `ILLUSTRATIVE — not tax advice` label, eligibility rendering
  (inside zone name / outside nearest zone + km distance / unknown), three KPI
  cards (illustrative capex, 5-yr tax saving, NPV), and a prominent
  `state-warning`-token warning box: "UDZ boundaries in this report are
  INDICATIVE approximations — verify against Government Gazette No. 26860
  before any filing." Props unchanged (memoized from properties/lngLat).
  §10 header updated.
- `scripts/test-dossier-trust.ts` (append-only; Task 1 assertions untouched):
  CBD `[18.4241,-33.9249]` → eligible, real zone name
  `Cape Town Inner City & Foreshore UDZ`, illustration deep-equals
  `UdzTaxService.calculateAmortization` output exactly (R10m/5-yr/R2.7m);
  Retreat `[18.472,-34.058]` → outside, distanceMeters>0, nearest zone named;
  `[0,0]`/undefined/null/out-of-bounds → coordValid false, nulls, no throw;
  model honesty labels (boundaryQuality literal, Gazette provenance, advisory
  disclaimer) + report warning/label presence; pdf-helper + pdf-source
  assertions (see item B).

Work item B — pdf-lib path de-fabrication (`src/utils/pdfGenerator.ts`):
- Removed `data.officialValue || 2500000` fallback and the fabricated
  "derived from CoCT GV rolls and AVM" footnote.
- Absent/NaN officialValue → "Official valuation: Unknown — insufficient
  data" / "Official valuation: Unknown — insufficient data. No trajectory
  available.", trajectory block omitted entirely.
- Present value → anchored 6-year trajectory retained, relabeled "6-Year
  Estimated Valuation Trajectory (illustrative)" + footnote "Trajectory
  illustrative only; base value from supplied official record."
- Exported pure helpers `resolvePdfValuation()` /
  `buildIllustrativeTrajectory()` for tests. §10 header corrected (old note
  documenting the 2.5M default removed).

## Test summary
- `npx tsx scripts/test-dossier-trust.ts`: Task 1 section 23/23 green
  (unmodified) + Task 3 appendix 27/27 green → 50/50 total, exit 0.
- `npx tsx scripts/test-udz-tax.ts`: 97/97 green (no engine regression).
- `npx tsc --noEmit`: clean. `npx eslint --quiet` (4 touched files): clean
  (one intermediate `no-useless-assignment` pair fixed via safe wrappers).
- Diff-check: `git diff 21ea451 HEAD --stat` = 4 allowlisted files only.

## Changed files
- `src/services/dossierModel.ts` (extend)
- `src/components/report/PropertyPDFReport.tsx` (Section 4 only)
- `src/utils/pdfGenerator.ts` (valuation fallback + trajectory block only)
- `scripts/test-dossier-trust.ts` (append-only + one header change note)

## Concerns
1. EXTERNAL COMMIT: pre-start `git status --short` was clean at `21ea451`
   and all edits/tests in this session were made by this implementer, but the
   final `git status` showed a clean tree at a NEW commit `bafdaa0` authored
   by "Gemini CLI Agent <gemini-cli@google.com>" (13:33 +0200) with the
   brief's exact commit message. Content verification (markers
   `safeCheckEligibility`, `TASK 3 APPENDIX`, `resolvePdfValuation`,
   `INDICATIVE approximations` present; stat = 4 allowlisted files, 446+/30-)
   confirms the commit captured this session's working tree rather than
   overwriting it — no work was lost and no extra files were committed — but
   a concurrent agent is committing on this shared branch. Recommend the
   campaign lead confirm with the external-agent owner that no overlapping
   Task 3 commit exists elsewhere, and consider serializing branch access.
2. No functional concerns: illustration input rates (27%/10%) are explicit
   corporate-default inputs to the engine (not reimplemented math), so output
   matches `UdzTaxService` exactly by construction; `dossierModel.ts` is no
   longer import-free (pulls turf transitively) — header notes this, suite
   stays hermetic (no I/O/network).
3. Nothing pushed, reset, stashed, or cleaned by this session, per constraints.
