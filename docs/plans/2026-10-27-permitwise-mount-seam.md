<!--
FILE: docs/plans/2026-10-27-permitwise-mount-seam.md
PURPOSE: Record why the PermitWise Express mounts are untestable, what was changed to close the resulting defect, and the evidence-provenance decision that replaced the original plan.
LAST-VERIFIED: 2026-10-27 (server.ts mounts, three permitwise services, the fixture store and the parity guard all inspected at this revision and exercised locally)
AUTHORITY: Execution record + decision brief. Registers rows as payload; promotes nothing; does not authorise a cadastre feed.
CHANGE NOTES:
  - 2026-10-27: created. Supersedes the premise of SPEC-UPDATE-041 item 1 (dual-mode resolution approved against a store that documents itself as synthetic) without rewriting that row.
-->

# PermitWise Mount Seam and Evidence Provenance — 2026-10-27

> **Branch scope — reconciled 2026-10-28.** The `DEMO_FIXTURE_CADASTRE` badge, the mount wiring
> and `verify-permitwise-mount-parity.mjs` **are on this branch**, merged against trunk rather
> than replacing it. Two automations reached the same defect from opposite directions and the
> merge kept the valid half of each:
> - trunk hard-coded `USER_SUPPLIED_UNVERIFIED`, which is false whenever the store resolved the
>   facts; this branch replaces that with a real tier.
> - trunk's tests correctly asserted that **a caller must not self-declare authority** — the
>   browser card imports the service directly, so a claimed `AUTHORITATIVE_CADASTRE` would
>   otherwise be self-granted. That property is preserved via `provenanceSetByServer`, set only
>   by the route handler, and now pinned by
>   `evaluateOpportunity - an AUTHORITATIVE tier cannot be self-declared by a caller`.
> - trunk also correctly refused to relabel caller-supplied facts as store-derived. The badge
>   therefore applies **only** when both scoring facts came from the store; a partial lookup for
>   one absent field leaves the result caller-attributed.
>
> Net: `test:quality` 118/118 on the merged result, with trunk's added tests passing unchanged.

## 1. The defect, and the correction to my own first reading

Found: `server.ts` mounts `POST /api/permitwise/parcels/:sg26/opportunity-eval` passing only
`{ adminApp }`, while its two siblings pass `parcelsStore: CADASTRE_PARCELS_STORE`. The
service branch requires it (`OpportunityScoringService.ts:918`) and otherwise returns 400
`MISSING_PARCEL_FACTS` (`:979-987`), so store-backed resolution was unreachable over HTTP. The
19 PBI-028 unit tests stayed green because they inject the store themselves
(`scripts/pbi028.opportunity_scoring.test.ts:429,604,632`) and call the **handler**, never the
mount.

**The obvious fix — pass the store on all three — would have been a governance regression, and
this document's central finding.** `CADASTRE_PARCELS_STORE` declares its own nature at its
definition (`src/source_connectors/cctOpenDataClient.ts:211-213`): *"P0 TRUST: deterministic
synthetic DEMO fixtures (IDs preserved). Never present as municipal production; consumers must
badge DEMO."* A store match was stamped `evidenceProvenance = 'AUTHORITATIVE_CADASTRE'`
(`OpportunityScoringService.ts:942`). Wiring the third mount would therefore have minted
authoritative statutory verdicts from six synthetic rows — and the two existing mounts had
already been doing exactly that in production.

So the real defect was never the missing argument. It was **an unresolved provenance claim**:
`SPEC-UPDATE-041` verification-basis item 1 approved dual-mode resolution against a store that
`ASM-009` simultaneously records as `UNVALIDATED`. Corroboration: the genuinely municipal seed
`src/data/wcg_provincial_cadastre_seed.json` (200 features, `PROVENANCE:
WCG_SURVEYOR_GENERAL_LIVE`) carries **no zoning attribute at all** — its keys are
`AREA_M2/ERF_NO/TAG_VALUE/CATEGORY/PRCL_KEY`. Zoning is not derivable from it, so a real feed
is a data-sourcing problem, not a parameter.

## 2. Decision taken (owner) and implemented

**Badge it honestly.** The store is now wired on `opportunity-eval` **and** badged, so
capability is preserved while the claim becomes true. Stripping `parcelsStore` from the two
working siblings — the symmetric "fail closed everywhere" option — was rejected because it
would break the unauthenticated PBI-026 guest route at `server.ts:7038`, i.e. the R200 commercial
wedge that resolves erf facts for visitors.

Implemented:

- `OpportunityEvidenceStatus` gained `DEMO_FIXTURE_CADASTRE`; `DimensionSource` gained
  `DEMO_FIXTURE`.
- The fixture declares its own status at the point of use via
  `CADASTRE_PARCELS_STORE_PROVENANCE`, so truth sits beside the data instead of in a caller's
  head.
- **Fail-closed by default on the claim**: an injected store may report
  `AUTHORITATIVE_CADASTRE` only by declaring it. Undeclared means demo. Authority can no longer
  be minted by omission — the exact inverse of the previous default.
- `StatutoryHardBlockerService.BlockerEvidenceStatus` gained `DEMO_FIXTURE_SPATIAL`. Its
  `AUTHORITATIVE_FATAL_BLOCKER` verdict still requires `SERVER_VERIFIED_SPATIAL` (`:300`), so a
  fatal blocker detected from synthetic facts now yields `PROVISIONAL_SCENARIO_CAP`.
- Scores are **numerically identical** across the two store-backed tiers. Only the claim changed.
  Test `badged DEMO_FIXTURE evidence scores identically but is never authoritative` asserts
  equality of `opportunityScore` and divergence of `verdict`.

## 3. The seam that let this ship

`app` is created inside `async function startServer()` (`server.ts:306`) and `:8730` self-invokes
it with `process.exit(1)` on failure. Nothing is exported. **No test harness can import the
mounted app**, so any mount-level omission is undetectable by unit tests by construction. This
is why one defect survived 19 green tests and why the class will recur until the seam changes.

Ruled out with evidence, not preference:

- *Import the app* — impossible (above).
- *Add supertest* — rejected: absent from `package.json`, unjustifiable under §9 while
  dependency-free options exist.
- *Extract a route-registration module* — the correct structural fix, but an ~8,400-line
  restructure of a file with concurrent edits. **Named here, not executed.**

Shipped instead: `scripts/qa/verify-permitwise-mount-parity.mjs`, using the TypeScript compiler
API (`typescript` is already a dependency; same approach as
`scripts/qa/verify-user-facing-governance-leaks.mjs:294`). It enumerates the `/api/permitwise/*`
mounts, resolves each handler's own declared `deps` type across the module boundary, and fails
when a mount omits a dependency that **its own handler declares** and a sibling passes. The
expectation is derived, so it also catches the *next* omitted dependency rather than
`parcelsStore` specifically. It reports `INCONCLUSIVE` and exits 2 when it cannot see a deps
object, because an analyzer that silently passes is worse than none.

Positive control observed: `--self-test` proves it fails on an omitted dependency, tolerates a
non-literal deps argument as `INCONCLUSIVE`, and passes unmutated source (3/3). Wired into
`compliance:check`. It also immediately earned its keep by reporting `INCONCLUSIVE` on the two
siblings whose deps are named interfaces — which is why the resolver follows type references
rather than only inline literals.

**This is a source-shape invariant, not runtime proof.** It cannot show the endpoint works when
deployed. `docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md` retains that limit.

## 4. Second-order finding from the same trace

While testing the badge, one pre-existing test asserted the fixture **was** authoritative
(`resolves authoritative cadastre facts when omitted by caller`). Its numeric assertions
(`siteAreaSqm` 495, `SR1`, envelope 495 m² GFA) are legitimate and were kept; only the
provenance assertion was wrong, and correcting it is not silencing a failure — the test still
fails if resolution stops working.

Related, unfixed and deliberate:

- `docs/API_CONTRACTS.md` stated the route "does not infer parcel attributes from SG26". True
  before, false now. The 2026-10-15 wording is preserved as dated history and superseded by a
  new subsection rather than overwritten (§19.14 duty 7).
- `OpportunityScoringService.ts:22` advertises the HTTP route as its consumer while no caller
  exists in `src/`, `functions/` or `e2e-verification/`; `OpportunityScoreCard.tsx:110` runs the
  service **in the browser**. That is R-SEC-10/SEC-011, already owned, and its invariant is
  `docs/decisions/ADR-0017-permitwise-modular-architecture.md:10` — `Status: Proposed (Gate 2
  Pending)`. Implementing against a Proposed ADR would violate §19.4, so it stays registered
  debt, not this pass's code.
- `server.ts:4884` comments call the same synthetic fixture "authoritative ... polygon fixtures".
  A comment cannot mint a verdict, so it is recorded rather than churned.

## 5. Payload rows (deliberately NOT written into registers)

`docs/planning/{01,05,11,13,14,15}` were being edited by a concurrent automation during this
pass. Per §18.3 and the owner's instruction, the register text is supplied here for whoever owns
those files; next free IDs were re-derived at this revision (`SPEC-UPDATE-046` is taken by the
solar pack, so **047** is free):

```
ASM-010  CADASTRE_PARCELS_STORE is a 6-record synthetic fixture and cannot satisfy any
         authoritative-cadastre acceptance. Supersedes the premise of ASM-009's "unvalidated".
         Evidence: cctOpenDataClient.ts:211-213; wcg_provincial_cadastre_seed.json key census.
RISK-020  Statutory verdicts computed client-side and served from a synthetic fixture remain
          reachable in the browser path (R-SEC-10) while no real cadastre feed exists.
          Owner/Security Eng. Blocks paid statutory assurance, not this pass.
DEC-018   Accepted: store-backed evidence is badged DEMO_FIXTURE_CADASTRE by default; an
          injected store may claim AUTHORITATIVE_CADASTRE only by declaring it. Scores
          unchanged. Owner decision 2026-10-27.

SPEC-UPDATE-047  Status: CORRECTIVE ONLY — demotes an unsupported claim; promotes nothing;
                 changes no PROPOSED to APPROVED; not release assurance.
  | Approved target | Applied change |
  | docs/specifications/02-TECHNICAL-REQUIREMENTS.md §Express API surface | opportunity-eval now receives parcelsStore and parcelsStoreProvenance; evidenceStatus is tiered |
  | docs/specifications/01-PRODUCT-REQUIREMENTS.md §PermitWise opportunity | cadastre-sufficiency leg moves PROPOSED → RESEARCH_REQUIRED |
  Verification basis: server.ts mounts; OpportunityScoringService.ts:918,942,979-987;
  cctOpenDataClient.ts:211-213; npm run test:quality 114/114. NOT RUN: mounted HTTP request,
  deployed behaviour, statutory correctness.

SPEC-UPDATE-048  docs/specifications/05-BACKEND-SCHEMA.md — dms_zoning_schedules remains
                 UNKNOWN: no table exists anywhere in src/db (FEAT-PERM-001 §8.2 names it).

SPEC-UPDATE-049  docs/specifications/06-IMPLEMENTATION-PLAN.md — gate set is PARTIAL: GATE-05
                 now has an executing method but fails (3 tenant-isolation assertions);
                 GATE-11's command runs 8 of ~41 suites; CI records no runner.
```

Also **not** written: any promotion of PBI-038. It stays BLOCKED behind gates G-0.1…G-0.5 plus an
explicit owner instruction naming `PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE`
(§21.1). Plan authoring is not approval, and these gates are signed by a town-planning lead and
counsel, not an agent.

## 6. Verification tail

```
npm run test:quality            114/114 pass (includes the new badge controls)
npx tsc --noEmit                exit 0
npx eslint "src/" --quiet       exit 0
node scripts/qa/verify-permitwise-mount-parity.mjs          PASS, 3 mounts, 1 skipped, exit 0
node scripts/qa/verify-permitwise-mount-parity.mjs --self-test  passed=3 failed=0
npm run docs:links              RESULT: PASS
npm run compliance:check        mechanical: 0 FAIL | STATUS: PASS
```

NOT RUN: an authenticated HTTP request against the mounted `opportunity-eval` route (needs a
live server and a token); deployed Azure/Firebase behaviour; browser rendering of the badge.

## 7. Rollback

Two commits, both revertible independently: `fix(permitwise): fail closed instead of fabricating
a zoning code` (the absent-zone change) and `fix(permitwise): wire the cadastre mount and badge
synthetic evidence honestly` (this document's subject). Reverting the badge leaves the parity
guard and the tests intact, and the guard would then report the omission rather than a pass.
