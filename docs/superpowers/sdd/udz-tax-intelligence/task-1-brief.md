# Task 1 brief — Gate repair for UDZ tax-dossier WIP

## TASK

Make the branch's verification gates green: fix the 2 TypeScript errors and all
trailing whitespace in the UDZ WIP, then prove tsc + eslint + tax suite green.

## PURPOSE

The UDZ feature set cannot be reviewed, committed, or built upon while `tsc`
fails. This is the mechanical unblock for Tasks 2–3 and the whole-branch review.

## USER VALUE

A green branch: subsequent work is verifiable and regression-safe.

## SCOPE

- `src/services/tax/UdzTaxService.ts` (~line 74): replace the invalid
  `turf.helpers.Feature` / `turf.helpers.Point` type references with valid types
  (e.g. `import type { Feature, Point } from 'geojson'` and
  `let evalPt: Feature<Point>;`). Runtime behavior must not change.
- Remove trailing whitespace flagged by `git diff --check`:
  `server.ts:207`, `src/hooks/useVectorLayer.ts:453–454`,
  `src/pages/app/ParcelDetailPage.tsx:698` (whitespace-only edits on those lines).
- Update the §10 FILE headers you touch only where they become untruthful
  (add one CHANGE NOTES line for the type fix in UdzTaxService).
- Run: `npx tsc --noEmit`, eslint on every touched file
  (`npx eslint --quiet <files>`), `npx tsx scripts/test-udz-tax.ts`,
  `git diff --check`. All must pass (tsc exit 0, eslint exit 0, 68/68 tests).
- Commit ONLY the allowlisted files below with message:
  `fix(udz-tax): resolve tsc turf type errors and whitespace (task 1)`.

## OUT OF SCOPE

Any behavior change, any other file, UI changes, planner changes, provenance
work (Task 2), pushing, merging, stashing, reformatting untouched code.

## FILES / MODULES

Allowlist (read + edit + commit only these):
- `src/services/tax/UdzTaxService.ts`
- `server.ts` (whitespace line only)
- `src/hooks/useVectorLayer.ts` (whitespace lines only)
- `src/pages/app/ParcelDetailPage.tsx` (whitespace line only)

## INTERFACES

None changed. `checkEligibility` / `calculateAmortization` signatures stay identical.

## DEPENDENCIES

None new. `@turf/turf` v7 + `@types/geojson` already present.

## ACCEPTANCE CRITERIA

1. `npx tsc --noEmit` exits 0.
2. `npx eslint --quiet` on the 4 files exits 0.
3. `npx tsx scripts/test-udz-tax.ts` reports 68 passed, 0 failed.
4. `git diff --check` reports nothing.
5. `git status --short` shows only the 4 allowlisted files as newly committed
   (prior WIP otherwise untouched) and the commit exists on this branch.
6. No runtime change: tax test expectations unmodified and passing as-is.

## TEST REQUIREMENTS

Existing suite is the covering test (`scripts/test-udz-tax.ts`). No new tests.

## SECURITY REQUIREMENTS

None (type + whitespace fix; no input surface changes).

## GIS REQUIREMENTS

None changed; coordinate handling untouched.

## ACCESSIBILITY REQUIREMENTS

None (no UI changes).

## PERFORMANCE REQUIREMENTS

None (no runtime change).

## EVIDENCE REQUIREMENTS

Report must quote: tsc exit code, eslint exit code, test summary line,
`git diff --check` output, and the new commit SHA.

## STOP CONDITIONS

- If tsc reveals errors beyond the 2 known turf errors, stop and report them
  verbatim (do not expand scope); status NEEDS_CONTEXT.
- If any test fails after a type-only change, stop; status BLOCKED with output.
- Never run `git clean`, `git reset --hard`, `git push`, or commit non-allowlisted files.
