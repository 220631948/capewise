# Task 2 brief — UDZ boundary provenance & trust labeling

## TASK

Relabel the UDZ spatial dataset as indicative/approximate with explicit provenance
from the data layer through the service, studio UI, map registry copy, and agent
evidence — and cover it with tests.

## PURPOSE

The polygons in `src/data/coctUdzBoundaries.ts` are hand-drawn approximations,
but user-facing copy and comments call them "authoritative" and "verified".
Presenting approximated geometry as official violates the property-data-integrity
rule (never fabricate zoning/geometry; mark ESTIMATED/DERIVED as such) and
exposes users to over-trust in tax decisions.

## USER VALUE

Users see honest "indicative boundary — verify before relying" cues wherever a
UDZ claim appears, with pointers to official sources.

## SCOPE

- `src/types/tax.ts`: add provenance fields —
  `UdzZoneBoundary.boundaryQuality: 'indicative-approximate'` (literal type) and
  `UdzZoneBoundary.provenanceNote: string`; add `boundaryQuality` +
  `provenanceNote` to `UdzEligibilityResult`.
- `src/data/coctUdzBoundaries.ts`: populate both fields per zone; rewrite the
  header's "Authoritative spatial demarcations / Verified against CoCT Open Data
  Portal" claims to state these are indicative approximations for advisory
  simulation, citing the official references (SARS UDZ page, Gazette notice
  already in metadata) as the sources to verify against.
- `src/services/tax/UdzTaxService.ts`: propagate the fields into every
  `UdzEligibilityResult` returned (eligible + outside paths).
- `src/components/tax/UdzTaxSimulatorStudio.tsx`: show a visible
  "Indicative boundaries" cue on the eligibility card (text badge, not
  color-only) plus one-line "verify against official cadastre/gazette" notice.
  Keep advisory disclaimer. No new design tokens (surface-*/primary-* only).
- Copy honesty (wording only, no logic): `server.ts` UDZ comment "Authoritative"
  → "Indicative"; `src/registry/mapLayerRegistry.ts` UDZ `description` must not
  claim statutory demarcation precision (keep incentive meaning).
- Also remove the trailing space on `server.ts:207` (`validate: { `) left over
  from the WIP commit; `git diff --check` must be clean.
- `scripts/test-udz-tax.ts`: append assertions — every zone carries
  `boundaryQuality === 'indicative-approximate'` with non-empty provenance note;
  `checkEligibility` results (inside + outside) propagate both fields.
- Update touched §10 headers (CHANGE NOTES + DEPENDENCIES where types change).
- Run gates: `npx tsc --noEmit`, eslint on touched files,
  `npx tsx scripts/test-udz-tax.ts`, `git diff --check` — all green.
- Commit ONLY allowlisted files: `fix(udz-tax): label UDZ boundaries indicative with provenance (task 2)`.

## OUT OF SCOPE

Replacing geometry with an official dataset; changing amortization math, rates,
planner, layer styling/geometry; pushing/merging; touching non-allowlisted files.

## FILES / MODULES

Allowlist:
- `src/types/tax.ts`
- `src/data/coctUdzBoundaries.ts`
- `src/services/tax/UdzTaxService.ts`
- `src/components/tax/UdzTaxSimulatorStudio.tsx`
- `src/registry/mapLayerRegistry.ts` (UDZ description wording only)
- `server.ts` (UDZ comment wording only)
- `scripts/test-udz-tax.ts` (append-only additions)

## INTERFACES

- `UdzZoneBoundary` gains 2 required fields; `UdzEligibilityResult` gains 2 fields.
  Update every constructor of these objects (service only). No signature changes.

## DEPENDENCIES

None new.

## ACCEPTANCE CRITERIA

1. No remaining user-facing or comment claim that the bundled polygons are
   authoritative/verified/official (grep for authoritative/verified in UDZ
   contexts comes back clean, excluding historical CHANGE NOTES lines).
2. Studio renders an "indicative" text cue + verify notice on the eligibility card.
3. Eligibility results carry `boundaryQuality` + `provenanceNote` on both paths.
4. New test assertions pass; full suite green; tsc/eslint/diff-check green.
5. Only allowlisted files committed.

## TEST REQUIREMENTS

Append-only additions to `scripts/test-udz-tax.ts` (new section 7). No framework
changes. Quote the new passing lines in the report.

## SECURITY REQUIREMENTS

Static-data wording change; no new input surface. No secrets.

## GIS REQUIREMENTS

Geometry untouched. EPSG:4326 handling untouched. Provenance is metadata only.

## ACCESSIBILITY REQUIREMENTS

Indicative cue must be real text (aria-visible), not color-alone. Keep existing
tab roles/labels intact.

## PERFORMANCE REQUIREMENTS

None (metadata passthrough).

## EVIDENCE REQUIREMENTS

Report quotes gate outputs + commit SHA + the grep proving no remaining
authoritative/verified UDZ claims.

## STOP CONDITIONS

- If a consumer outside the allowlist constructs these types and breaks tsc,
  stop and report (NEEDS_CONTEXT) rather than expanding the file list.
- Never commit non-allowlisted files; never push.
