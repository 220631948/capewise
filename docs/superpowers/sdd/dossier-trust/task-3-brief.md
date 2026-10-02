# Task 3 brief — Dossier tax section + indicative export warning (P1)

## TASK

Add dossier Section 4 "UDZ Tax Position (Advisory)" to PropertyPDFReport,
powered by the real UdzTaxService engine, with a prominent
indicative-boundaries export warning (closes the prior whole-branch review nit).

## PURPOSE

Completes the dossier trust arc: after Task 1 removed fiction, this adds the
one high-value DERIVED section the dossier lacks — parcel-specific UDZ
eligibility plus an illustrative amortization — with honesty labeling throughout.

## USER VALUE

Exported dossiers answer "does SARS 13quad apply here?" with real engine output
and unmissable boundary caveats.

## SCOPE

Work item A — dossier Section 4 (as originally scoped):

- `src/services/dossierModel.ts` (exists after Task 1 — CONSUME, extend):
  add   `buildTaxSection(properties, lngLat)` returning `{ coordValid, eligibility
  (UdzEligibilityResult|null), illustration (UdzAmortizationResult for fixed
  R10m refurbishment, labeled illustrative), boundaryQuality, provenanceNote }`
  using `UdzTaxService.checkEligibility/calculateAmortization`. Invalid/missing
  coord → `{ coordValid: false, ...nulls }`, never throws.

Work item B — pdf-lib path de-fabrication (`src/utils/pdfGenerator.ts`,
same P0 class, discovered post-Task-1):

- Line ~294 `data.officialValue || 2500000` + the 4%-compounded 6-year
  trajectory + "derived from CoCT GV rolls and AVM" footnote: when
  `data.officialValue` is absent, render "Official valuation: Unknown —
  insufficient data" and OMIT the trajectory block entirely (no invented
  series); when present, keep the anchored trajectory but label it
  "Estimated trajectory (illustrative)" and fix the footnote to
  "Trajectory illustrative only; base value from supplied official record."
- Tests (append to same suite): absent officialValue → no 2500000/4% figures
  reachable (assert via extracted pure helper if you factor one, else
  file-content assertions that the `|| 2500000` fallback is gone and the
  unknown branch exists); present value → trajectory retained + labeled.
- `src/components/report/PropertyPDFReport.tsx`: Section 4 rendering eligibility
  (zone or outside + distance), illustrative 5-year totals + NPV, "ILLUSTRATIVE —
  not tax advice" label, and a prominent warning box: "UDZ boundaries in this
  report are INDICATIVE approximations — verify against Government Gazette
  No. 26860 before any filing." Props UNCHANGED (derive everything from
  properties/lngLat; fixed R10m constant internal). Update §10 header.
- `scripts/test-dossier-trust.ts` (append-only §): CBD coord → eligible section
  with real zone name; Retreat coord → outside + distance>0; [0,0]/missing →
  coordValid false, no throw; warning + illustrative labels present in model.
- Gates: tsc, eslint, full dossier suite, diff-check — green.
- Commit ONLY allowlisted files:
  `feat(dossier): UDZ tax section with indicative-boundary warning (task 3)`.

## OUT OF SCOPE

Custom capex inputs in PDF, official dataset, map thumbnails, call-site edits,
server.ts, pushing/merging, non-allowlisted files.

## FILES / MODULES (allowlist)

- `src/services/dossierModel.ts` (extend)
- `src/components/report/PropertyPDFReport.tsx` (Section 4 only)
- `src/utils/pdfGenerator.ts` (valuation fallback + trajectory block only)
- `scripts/test-dossier-trust.ts` (append-only)

## INTERFACES

Props unchanged. New export `buildTaxSection` (+ type). No signature changes.

## DEPENDENCIES

`@/services/tax/UdzTaxService`, `@/types/tax` (already in repo).

## ACCEPTANCE CRITERIA

1. CBD parcel section shows real zone name + R10m illustrative math matching
   UdzTaxService output exactly (no reimplementation of math).
2. Outside parcel shows distance + nearest zone; bad coord degrades cleanly.
3. Warning box + illustrative labels always present when section renders.
4. pdf-lib path: no officialValue → unknown text, no trajectory, no 2.5M;
   with value → retained trajectory labeled illustrative.
5. Task 1 tests still green unmodified; gates green; allowlist-only commit.

## TEST / SECURITY / GIS / A11Y / PERFORMANCE

Tests: appended section. Security: none (static + computed). GIS: coord order
[lng,lat]; Null-Island safe. A11y: warning as real text. Performance: trivial
compute; keep memo-friendly purity.

## EVIDENCE REQUIREMENTS

Report quotes gates + suite summary (old + new counts) + SHA.

## STOP CONDITIONS

- Requires Task 1's model file; if absent/different, BLOCKED (don't reinvent).
- Pre-start status clean or BLOCKED. Never commit outside allowlist; never push.
