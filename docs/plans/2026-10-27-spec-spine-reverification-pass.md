<!--
FILE: docs/plans/2026-10-27-spec-spine-reverification-pass.md
PURPOSE: Re-verify docs/specifications/01-06 against source as it stands after PBI-026..PBI-041 and record each delta with file:line, so the spine stops asserting claims the code no longer supports.
LAST-VERIFIED: 2026-10-27 (read-only pass over specs 01-09, docs/specifications/evidence/*, server.ts mounts, src/services/permitwise/*, src/db, firestore.rules; no product code executed against deployed environments)
AUTHORITY: Working paper. Registers amendments as payload; grants none. A SPEC-UPDATE row drafted here is PENDING OWNER until applied in docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md.
CHANGE NOTES:
  - 2026-10-27: created. No new requirement prose authored; no status promoted; 03 and 04 recorded as NO DELTA.
-->

# Specification Spine Re-Verification — 2026-10-27

## 1. The honest form of "extend the specifications"

The owner asked to extend `docs/specifications/`. For this spine, the honest extension is a
**re-verification pass with corrections**, not new prose. Evidence:

- All of 01–06 self-label "Draft for owner review". Their `LAST-VERIFIED` stamps are
  2026-10-07 (`01`, `06`), 2026-10-08 (`02`, `04`, `05`) and 2026-10-17 for `03` — the last one
  scoped to *"sign-in return and recovery-focus only; full census 2026-10-08"*. None was
  re-verified across PBI-026…PBI-041.
- Their evidence packs (`docs/specifications/evidence/`, `CONTRACT.md`) are dated 2026-10-06/07
  and pre-date the PermitWise services, the dossier engine and the rules work entirely.
- `docs/TESTING.md:52` already sets the precedent in words: the imported corpus *"preserves
  requirements, contract proposals and reported baseline claims… `CURRENT` in the imported body
  is not fresh runtime certification."*
- `07`/`08`/`09` are **frozen verbatim PDF mirrors**, Tier 4/5 per
  `docs/planning/00-PLANNING-INDEX.md:144-146`, every figure `HYPOTHESIS (unvalidated)`, with the
  explicit instruction that *"None may be used to label any capability `CURRENT`"*. They get no
  row and no exception. They are untouched.

Writing *more* into 01–06 would make a stale document longer, not more true. And 01–06 are
protected surfaces: `docs/audits/PROTECTED_FILE_PROPOSED_CORRECTIONS.md:8` lists "specification
and portfolio documents" among files left byte-for-byte untouched, so **changes are registered in
Document 14, not typed into the specs**, unless the owner applies them.

## 2. Deltas, with anchors

Status vocabulary is the canonical six from `docs/AGENT_DOCUMENTATION_RULES.md:15`
(VERIFIED / PARTIAL / PLANNED / PROPOSED / SUPERSEDED / UNKNOWN, plus BLOCKED / RESEARCH_REQUIRED
as *workflow* states), per `docs/DOCUMENTATION_MAP.md` §4.4. The divergent ten-status table in
`docs/planning/00-PLANNING-INDEX.md:54-69` is deliberately **not** used here — importing
`CURRENT`/`TBD` into a SPEC-UPDATE row would smuggle the ownership collision (PC-08) into the
spine.

| Spec | Verified delta | Anchor | Tag | Register |
|---|---|---|---|---|
| `02-TECHNICAL-REQUIREMENTS.md` §Express API surface | `opportunity-eval` now receives `parcelsStore` + `parcelsStoreProvenance`; `evidenceStatus` is three-tiered; absent zoning returns 400 `MISSING_PARCEL_FACTS` on all three statutory routes instead of defaulting to `SR1` | `server.ts:7034-7060`; `OpportunityScoringService.ts:918,942,979-987`; `PermitFeasibilityService.ts:219-253`; `DepartureDeltaService.ts:605-640` | **PARTIAL** | SPEC-UPDATE-047 |
| `02` second leg | Verdict location: PermitWise scoring/tiering is computed in the browser; the HTTP route has no in-repo caller | `src/components/planning/permitwise/OpportunityScoreCard.tsx:110`; `rg "opportunity-eval" src/ functions/ e2e-verification/` → 0 callers; `docs/decisions/ADR-0017-permitwise-modular-architecture.md:10` **Proposed** | **PARTIAL**, cross-cited `R-SEC-10`/`SEC-011`; the ADR stays PROPOSED | folded into 047 |
| `01-PRODUCT-REQUIREMENTS.md` §PermitWise opportunity | Dual-mode resolution was approved against a store that documents itself as synthetic; the sufficiency leg has no evidence | `cctOpenDataClient.ts:211-213`; `docs/planning/14-…:SPEC-UPDATE-041` basis item 1; `docs/planning/11-…:ASM-009` | PROPOSED → **RESEARCH_REQUIRED** on the cadastre-sufficiency leg; must not read as CURRENT | SPEC-UPDATE-047 |
| `05-BACKEND-SCHEMA.md` | `dms_zoning_schedules` is consumed as if it exists; no such table is anywhere in `src/db` | `docs/features/permitwise/FEAT-PERM-001-permit-feasibility-screener.md:126`; absence verified by search of `src/db/` | **UNKNOWN** (no evidence of existence) | SPEC-UPDATE-048 |
| `06-IMPLEMENTATION-PLAN.md` | Gate reality: GATE-05 now has an executing method that **fails** (3 tenant-isolation assertions); GATE-11's registered command runs 8 of ~41 suites; CI defines but cannot run; `docs:mermaid` never existed | `docs/planning/12-QUALITY-GATES.md:28,34`; `package.json:15`; `ci.yml`; `docs/audits/ARCHITECTURE_RISKS.md:21` | **PARTIAL** for the gate set; each unexecuted leg **UNKNOWN** | SPEC-UPDATE-049 |
| `03-APP-FLOW.md` | **NO DELTA.** Nothing found in this pass touches a user journey, and its 2026-10-17 pass is the freshest in the spine. | — | none | — |
| `04-DESIGN-BRIEF.md` | **NO DELTA.** The dark-mode/`neutral-*` surface question was a finding at planning time and is **not present on trunk** at this revision (`grep -c neutral-9` = 0 in `ViewportStatusBar.tsx`, `MapPage.tsx`). | — | none | — |

Declaring "no delta" for 03 and 04 is load-bearing. Manufacturing amendments to reach a target
count is the §19.4 fabrication the register rules exist to prevent, and would have made two
accurate documents less accurate.

## 3. New spine-level finding not previously registered

**Firestore rules do not enforce tenant confinement.** Proven by execution, not reading — see
`docs/plans/2026-10-27-firestore-rules-emulator-harness.md` (49 pass / 3 fail / 4 skip).
`firestore.rules:141-158` treats document ownership as sufficient for tenant membership, and
`/deals` create (`:355`) is a tautology because `isRequestTenantMatch()` disjoins the same
owner test the rule already requires. `05-BACKEND-SCHEMA.md` and `02-TECHNICAL-REQUIREMENTS.md`
both describe tenancy isolation as a property of the system; `AGENTS.md` §6 states
`standard_user` is locked to its `tenantId`. The rules as merged do not implement that. This
belongs in the spine as a **known gap**, and the fix is an owner-authorized rules change.

Also spine-relevant: the register itself carried a false measurement.
`docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` recorded a `docs:mermaid` PASS with "60
defects remediated across 8 files; 108 blocks in 68 files scanned" for a script that does not
exist. It is now marked `UNVERIFIABLE CLAIM` with the original figures preserved.

## 4. Findings from the planning stage that were CLOSED by others before this pass

Recorded so nobody re-opens them, and because they show why re-verification beats a snapshot:

- **SPEC-UPDATE-039/040 missing.** At planning time the queue cited those two IDs as promotion
  authorities while the register jumped `038 → 041`. They are now registered (merge-sync
  2026-10-27), so the proposed reconstruction row is **withdrawn**; next free ID is **047**
  (046 is taken by the solar pack).
- **`neutral-*` surfaces in authenticated screens** (an `AGENTS.md` §7 token collision in the
  47-file dark-mode pass). Not present on trunk at this revision. Nothing to register.
- **PBI-038 plan untracked.** It is now registered on trunk via #512.

## 5. Payload — what the owner applies, in order

1. Apply SPEC-UPDATE-047/048/049 (drafted in `2026-10-27-permitwise-mount-seam.md` §5) to
   `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` using the existing row shape, each carrying
   `CORRECTIVE ONLY — promotes nothing`.
2. Add a traceability row for the tenancy gap to `docs/planning/13-TRACEABILITY-MATRIX.md` and an
   `ASM-010` / `RISK-020` pair to `docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md`.
3. Decide whether `05-BACKEND-SCHEMA.md` should list `dms_zoning_schedules` as PLANNED (intent)
   rather than implying presence — the current wording invites a future agent to code against a
   nonexistent table.
4. Nothing in this document promotes `01`–`06` from Draft, and nothing makes a `PROPOSED` item
   `APPROVED`. `ADR-0025` and `ADR-0017` remain `Proposed (Gate 2 Pending)`; only the owner can
   move them, and citing them does not move them (`docs/DOCUMENTATION_MAP.md` §4.2).

## 6. Limits of this pass

- Read-only against specs and source. No application behaviour was exercised against deployed
  environments; no deployment state, tariff currency or data licensing position is certified.
- Repository fiscal-year rate tables are implementation evidence, not confirmation of current
  statutory tariffs (`AGENTS.md` §5). Any rate figure quoted in `01`/`02` remains unverified here.
- Statutory zone identity — `R1`/`R2` versus `SR1`/`SR2`, and the missing `GB5`/`MU3` entries — is
  **reserved to gates G-0.1/G-0.2** and evidenced today by an unofficial consolidation. This pass
  makes those codes fail closed rather than asserting which scheme generation they belong to.
- A hash proves specific bytes, not source truth or professional approval (§19.8).
