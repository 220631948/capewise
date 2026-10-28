<!--
FILE: docs/audits/AUDIT-2026-10-26-READONLY-PREFLIGHT.md
PURPOSE: Read-only preflight and approval-ready dossier for the documentation-modernization programme; records the Phase 1 truth baseline, portfolio counts, discrepancy register and validation matrix.
LAST-VERIFIED: 2026-10-26 (read-only inspection at HEAD 5deb8e2; no application tests)
AUTHORITY: Supporting (audit evidence; defers to AGENTS.md, docs/DOCUMENTATION_MAP.md and the 00–15 planning spine)
CHANGE NOTES:
  - 2026-10-26 (Phase 2): row-level join recorded in `13` §11; §4 `PBI 41` corrected to 40; D11/D12 added; D2 and residual 3 updated; §8.1 manifest appended.
  - 2026-10-26: created from the READ_ONLY_AUDIT pass. Findings were captured before the Phase 1 edits; the disposition column records what Phase 1 changed. No implementation, queue or commercial authority is granted.
-->

# Read-Only Preflight — 2026-10-26

## 1. Scope and method

Read-only Git, filesystem and documentation inspection at HEAD `5deb8e2` on `feat/pbi028-opportunity-scoring-engine`. No application source, schema, test, deployment or Git state was modified. Phase 1 documentation edits were applied only after explicit approval ("Proceed with edits"); no Git stage/commit/push was performed.

Inspection covered: the 11 named governance files, `docs/specifications/01–09`, the 00–15 planning spine, `docs/features/**`, `docs/plans/**`, `docs/audits/**`, `docs/product/feature-registry.md`, `.gitignore`, and the project/skill registries. Historical inputs (`~/Downloads/CapeWise_Claude_Code_Feature_Portfolio_Grill_Master_Prompt.md`, `~/.qoder/plans/coastal-crest-wagtail.md`) were checked for existence only and were not treated as authority.

## 2. Repository baseline

| Item | Value |
|---|---|
| Branch | `feat/pbi028-opportunity-scoring-engine` |
| HEAD | `5deb8e2` — 2026-10-25 `feat(permitwise): implement PBI-028 opportunity scoring engine` |
| Trunk | `origin/master` → `b6b6874` (2026-10-24) |
| Divergence | 3 behind, 8 ahead |
| Working tree | 39 modified, 14 untracked before Phase 1 |
| Pre-existing source changes | `server.ts` + 33 map components/pages (not touched) |
| Phase 1 docs changes | 9 files (see §8); all uncommitted |

## 3. Canonical ownership confirmed

- `AGENTS.md` §2 decides instruction precedence; `docs/AGENTS.md` and `docs/planning/AGENTS.md` add documentation/planning rules only.
- `docs/DOCUMENTATION_MAP.md` §3 routes concerns and §4 arbitrates `CW-*` vs `FEAT-*`, ADR identity and one-status-owner.
- `docs/planning/00-PLANNING-INDEX.md` §5 owns identifier allocation; `13-TRACEABILITY-MATRIX.md` owns end-to-end traceability; `15-NEXT-WORK-QUEUE.md` is the only dispatch authority.
- `docs/specifications/01–09` exist; `01` owns `PRD-*` identifiers, `07–09` are verbatim commercial mirrors.
- No `docs/audits/AGENTS.md` exists; root and `docs/AGENTS.md` govern audit files.

## 4. Portfolio accounting (document-derived)

| Family | Owner | Count |
|---|---|---|
| `CW-*` | `docs/product/feature-registry.md` + `docs/product/features/` | 57 IDs = 57 definition files (exact set match) |
| `CAP-*` | `02-CURRENT-CAPABILITY-MATRIX.md` | 27 |
| `FEAT-*` | `docs/features/**` + `03-FEATURE-PORTFOLIO.md` | 28 spec files / 30 portfolio entries |
| `PBI-*` | `05-PRODUCT-BACKLOG.md` | 40 (corrected 2026-10-26 — Phase 1 recorded 41; verified rows `PBI-001`..`PBI-040`) |
| `ENAB-*` | `06-TECHNICAL-ENABLER-BACKLOG.md` | 24 |
| `RES-*` | `07-RESEARCH-VALIDATION-BACKLOG.md` | 28 |
| `DATA-*` | `08-DATA-AND-LICENSING-BACKLOG.md` | 12 |
| `SRC-*` | `01-EVIDENCE-AND-SOURCE-REGISTER.md` | 63 |
| `CONFLICT-2026-10-*` | `DOCUMENTATION_RECONCILIATION_MATRIX.md` | 9 |
| `SPEC-UPDATE-*` | `14-SPECIFICATION-UPDATE-REGISTER.md` | 44 (after this batch) |
| Plans | `docs/plans/` | 26 here / 32 on `feat/pbi029-massing-and-feasibility-dossier` |

Queue state: `NOW READY` 0; `NEXT` 1 (`PBI-015`); `RESEARCH FIRST` 8; `BLOCKED` 4 (`PBI-039`, `PBI-040`, `PBI-038`, `PBI-016`). Research markers: 48 `RESEARCH_REQUIRED` occurrences across 18 files; 70 `UNVERIFIED`; 6 `TODO`.

## 5. Discrepancy register

| ID | Finding | Severity | Disposition |
|---|---|---|---|
| D1 | `PROJECT_MAP.md` existed but was ignored at `.gitignore:193`; absent from `git ls-files` | P1 | **Applied** — un-ignored with `!PROJECT_MAP.md`; still untracked until committed |
| D2 | `FEAT-PROP-003` and `FEAT-VAL-003` are in `03` but have no spec file | P1 | **Recorded** at row level in `13` §11.2 — `FEAT-VAL-003` shown to be legacy scope folded into `FEAT-VAL-001` (off-branch §9.4); `FEAT-PROP-003` remains open |
| D3 | `05` says `PBI-029` `PLANNED`; `15` §1.E said `CURRENT` | P1 | **Applied** — `05` branch-relative note; `15` row marked historical; `§1.D BLOCKED` remains current |
| D4 | `15` header says `PBI-032` `PARTIAL` / `PBI-039` `BLOCKED`; §1.E row said `CURRENT` | P1 | **Applied** — row now `PARTIAL (branch-only; PBI-039 §1.D BLOCKED)` |
| D5 | Plan coverage split: 26 plan docs here vs 32 on the sibling branch | P1 | **Recorded** in `13` §10; open |
| D6 | Atlas claimed "62 CW" and "27 FEAT"; tree has 57 CW, 28 spec files, 30 portfolio entries | P2 | **Applied** — atlas counts corrected; 62-basis caveat added |
| D7 | `CURRENT_STATE_AUDIT.md` cited `/home/mr/Desktop/firebase-project` and a `/tmp` snapshot path | P3 | **Applied** — repo-relative wording |
| D8 | `docs:links` reports 3 advisory unresolved anchors (one vendored skill anchor plus `#adr-004`, `#142-deal-lifecycle`) | P3 | **Recorded**; non-gating |
| D9 | `RES-001` (redistribution rights) still `PLANNED` at P0; `RES-025`/`RES-027`/`RES-028` open | P0 | **Open** — outside Phase 1 |
| D10 | `RISK-019` says the consolidated MPBL embeds the 2026 amendment; PBI-038 G-0.1 still requires the standalone instrument | P1 | **Recorded**; open |
| D11 | §9's corrections (27→28 owners, 62→"57 `CW-*` + 27 `CAP-*`", new §9.4 `DATA-001..012` crosswalk) are already approved as `SPEC-UPDATE-037` and applied on `feat/pbi029-massing-and-feasibility-dossier` (`1a2a764`); this branch and `origin/master` are pre-fix | P1 | **Recorded** in `13` §11.3; §9 left byte-identical to avoid duplicating an approved change |
| D12 | `FEAT-PLAN-003` is cited by `RES-010` and by `13` §8 `REV-08` with no definition, spec file or owner row | P2 | **Recorded** in `13` §11.2; already logged as `CONFLICT-010` item 7 |

## 6. Research and commercial status

- Existing R200 evidence programme: `docs/research/2026-10-21-r200-p0-evidence-gap-register.md`, `docs/research/2026-10-25-r200-evidence-verification-report.md`; `PBI-039` remains blocked for payment/entitlement scope.
- Continuation gate QDR-052/053 (three genuine paid deliveries + twelve conversations before expansion) still applies.
- No new customer evidence, payment, outreach or spend was produced by this pass. Price remains a hypothesis.
- P0 blockers to any paid delivery: commercial redistribution (`RES-001`), reserved-work/source rights (`RES-027`/`RES-028`), DMS gazette authority (`RES-025`), disclaimers (`RES-022`), cadastre/parcel identity, `DATA-012`.

## 7. Validation matrix

| Check | Result | Evidence |
|---|---|---|
| Governance files present | PASS | 11/11 existence check |
| Git baseline captured | PASS | branch/HEAD/divergence/status |
| Working tree preserved | PASS | no Git stage/commit/push; pre-existing source changes untouched |
| `npm run docs:links` | PASS | 0 gating failures; 3 advisories |
| `git diff --check` | PASS (scoped) | only pre-existing unrelated whitespace in `src/components/map/ArcGisSpatialGeoprocessingHUD.tsx:827` |
| Feature accounting completeness | PASS (document-level) | row-level join completed in `13` §11 — `CW`/`CAP`/`FEAT`/`PBI`/`ENAB`/`DATA` reconciled; every gap enumerated, none closed by this pass |
| P0 research disposition | BLOCKED | `RES-001`, `RES-025`, `RES-027/028` open |
| Application tests | SKIPPED | no code changed |
| Architecture re-verification | SKIPPED | not re-read this pass |
| Mermaid rendering | SKIPPED | not audited |

## 8. Phase 1 changed-file manifest

| File | Operation |
|---|---|
| `.gitignore` | replaced `PROJECT_MAP.md` ignore with `!PROJECT_MAP.md` |
| `PROJECT_MAP.md` | corrected counts, refreshed header, added change note |
| `docs/planning/05-PRODUCT-BACKLOG.md` | added branch-relative status note |
| `docs/planning/15-NEXT-WORK-QUEUE.md` | aligned `§1.E` branch cells; added change note |
| `docs/planning/13-TRACEABILITY-MATRIX.md` | appended §10 counting basis |
| `docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md` | appended §5 addendum |
| `docs/audits/CURRENT_STATE_AUDIT.md` | removed machine-local paths |
| `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | added SPEC-UPDATE-044 |
| `docs/audits/AUDIT-2026-10-26-READONLY-PREFLIGHT.md` | created (this file) |

No product code, test, schema, configuration, deployment or Git state was changed.

### 8.1 Phase 2 changed-file manifest (row-level accounting)

| File | Operation |
|---|---|
| `docs/planning/13-TRACEABILITY-MATRIX.md` | added §11 row-level reconciliation; corrected §10 `PBI 41`→`40`; §9 left byte-identical |
| `docs/audits/AUDIT-2026-10-26-READONLY-PREFLIGHT.md` | corrected §4 `PBI 41`→`40`; added D11/D12; updated D2, §7 and residual 3 (this file) |
| `docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md` | added SPEC-UPDATE-045 |
| `.ai-memory/docs/2026-10-26-phase2-row-level-accounting.md` | session record (gitignored) |

Again: no product code, schema, test, deployment or Git state was changed.

## 9. Residual findings and limits

1. `PBI-028`'s `§1.E` branch label still names `feat/pbi032-feasibility-dossier-frontend-overhaul`, although this branch's HEAD is the PBI-028 commit. Not reconciled in Phase 1 (out of its declared scope).
2. The six `2026-10-21` `PLAN_DRAFT` files and the PBI-029 plan remain on `feat/pbi029-massing-and-feasibility-dossier`; no copy or Git operation was performed.
3. **Resolved (Phase 2):** `13` §11 derives the §9 counts row by row and locates the approved correction (`SPEC-UPDATE-037`, off-branch `1a2a764`). §9 stays pre-fix on this branch by design, so a future merge still has to reconcile it.
4. `docs:links` advisories (`.agents/skills/tailwind-v4-shadcn/SKILL.md#-before-you-start-read-this`, `#adr-004`, `#142-deal-lifecycle`) remain; they are non-gating.
5. No application test, browser, Mermaid-render or deployed-runtime evidence was produced. Counts are document-derived, not a full row-by-row audit.

## 10. Next eligible work

`15` has zero `NOW READY` items. The next authorized work is either (a) Phase 2 row-level feature accounting, (b) the P0 research disposition in `07`, or (c) the PBI-038 gate packet already prepared for the Town Planning Lead. None is authorized by this audit; each needs explicit approval.
