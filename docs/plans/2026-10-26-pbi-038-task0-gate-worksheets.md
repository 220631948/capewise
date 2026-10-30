<!--
FILE: docs/plans/2026-10-26-pbi-038-task0-gate-worksheets.md
PURPOSE: Fill-in worksheets for PBI-038 Task 0 gates G-0.1 (2026 amendment diff) and G-0.2 (12-zone use-table review); enumerates every coded row and records the first source-backed discrepancies so a planning/legal reviewer can confirm or refute them instead of starting from a blank sheet.
LAST-VERIFIED: 2026-10-30 (pointer to parent-plan §5.1 census; nothing on this worksheet changed state — G-0.1/G-0.2/G-0.2b rows remain OPEN and unsigned)
AUTHORITY: Working paper — NOT evidence of statutory correctness and NOT implementation authorization
CHANGE NOTES:
  - 2026-10-30 (PRAR-X reconcile pass): added §4 pointer to the parent plan's §5.1 five-gate status census (G-0.4 CLOSED there; this worksheet covers none of G-0.3/G-0.4/G-0.5 and still closes nothing).
  - 2026-10-26 (sourcing pass): registered `SRC-062` (Schedule 3 DMS read) and `SRC-063` (live zone vocabulary) and added §1.1 with six preliminary observations. Materially: the live/statutory codes are `R1`/`R2` (no `SR*`), R1/R2 have mis-tiered rows, and the guest-house `guest_rooms.max = 6` ceiling is not in the fetched text. These are **preliminary**, not verdicts; no gate closed.
  - 2026-10-26: Created as a non-certifying worksheet. Appendix A is machine-generated from source so it cannot drift from the code it asks a reviewer to verify; all verdict cells start `UNKNOWN`/blank by design.
-->

# PBI-038 — Task 0 Gate Worksheets (G-0.1, G-0.2)

> **Status: OPEN.** Nothing in this document closes a gate. A gate closes only when the named owner fills the verdict cells, records the source they read, and signs the block at the end. An unsigned row is `UNKNOWN`, and `UNKNOWN` blocks release.

**Parent plan:** [`PLAN-2026-10-26-PBI-038-CONSENT-PREREQUISITE-ENGINE`](2026-10-26-pbi-038-consent-use-rezoning-prerequisite-engine.md) §5.
**Why worksheets exist:** the plan's gates are only useful if the reviewer can see *exactly* which rows they are certifying. Appendix A is generated from the live `DMS_2015_RULES_MATRIX`, so the list cannot silently diverge from the code under review.

---

## 0. Reviewer request (hand-off)

**To:** Town Planning Lead (G-0.1, G-0.2) and Legal Counsel (G-0.3).
**Ask:** (1) read §1.1 — six source-backed observations already contradict the coded matrix; (2) confirm or refute each against the **adopted gazetted text**, not the departmental consolidation; (3) answer G-0.1 Q1–Q6 and sign the 12 zone verdicts; (4) complete the per-row G-0.2 review in Appendix A; (5) return the dated blocks in §2–§4.

**Not asked:** do not certify the matrix, do not edit product code, and do not treat any blank or `UNKNOWN` cell as `OK`. This worksheet is a review instrument — not legal advice and not implementation authorization. It closes no gate.

---

## 1. Pre-flight findings (read before starting)

| # | Finding | Evidence | Consequence for the gate |
|---|---|---|---|
| 1 | **Working baseline only.** `SRC-062` is the `SRC-058` artifact re-read for Schedule 3, which **is** the DMS 2015. The cover page states "not official version – only for departmental use". | [`01-EVIDENCE-AND-SOURCE-REGISTER.md`](../planning/01-EVIDENCE-AND-SOURCE-REGISTER.md) `SRC-062` | G-0.1 can now run a **preliminary** diff, but no gate may close on an unofficial consolidation. The adopted gazetted text and the standalone 2026 amending instrument are still required for sign-off. |
| 2 | The consolidation carries **19** "Municipal Planning Amendment By-law, 2026" annotations; **none** falls on a use-list item (Items 21, 26, 34, 40, 46, 48, 50, 55, 59, 63, 67, 74). One 2026 **definition deletion** is elided as `‘…’`, so its identity cannot be recovered from this artifact. | `SRC-062` | Preliminary answer to Q1–Q3 is "no use-row change". Q4/Q6 and the deleted definition stay open; do **not** sign Q1–Q3 as final. |
| 3 | `RISK-019` records two dates: amendment wef **2026-09-11**, further commencement **2026-12-01**. | [`11-RISK-ASSUMPTION-DECISION-REGISTER.md:58`](../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md) | A diff signed before 2026-12-01 is provisional. The version tag must say which commencement it covers. |
| 4 | The matrix holds **12 zones / 130 coded rows** (68 primary, 15 additional, 47 consent). | Appendix A, generated this session | Every row needs a verdict; a zone is signed off only when all its rows are ticked. |
| 5 | `FEAT-PERM-001` §8.2 names a `dms_zoning_schedules` table that does not exist in `src/db`. | plan §2; repository search 2026-10-26 | Reviewers are certifying the **in-memory matrix**, not a database table. |
| 6 | **The matrix's zone keys do not match the live municipal vocabulary.** The live CoCT Zoning layer emits `R1`/`R2`; `SR*` appears nowhere. The Property layer's `ZONING` field is a comma-joined **description list**, not a code. `getDmsZoningRules('R1')` falls through to `createFallbackRules`, and `DMS_2015_RULES_MATRIX['R1']` is `undefined`. | `SRC-063`; `dms2015RulesMatrix.ts:663-681`; `OpportunityScoringService.ts:199` | G-0.2 must decide the canonical key set and the `R1↔SR1` alias policy before any row is signed. A fixture that uses only `SR1` would pass while the production path returns `INSUFFICIENT_EVIDENCE` for the two most common residential zones. |

### 1.1 Preliminary source-backed observations (do not close gates)

These are read off `SRC-062`/`SRC-063` on 2026-10-26 and are recorded so the reviewer starts from the actual discrepancies instead of a blank sheet. Each must be confirmed or refuted against the **official** text. None of them is a gate verdict.

1. **Zone code and name drift (`SRC-062`, `SRC-063`).** The scheme headings are `R1` "Residential Zoning 1: Conventional Housing" and `R2` "Residential Zoning 2: Incremental Housing" (substituted by the 2025 amendment, wef 2025-10-01). The literal string `SR1` occurs **0** times in the consolidation, while the matrix keys and names are `SR1`/`SR2` "Single Residential…". The live Zoning layer independently emits `R1`/`R2`. The route also defaults a missing zoning to `'SR1'` (`PermitFeasibilityService.ts:223`), which masks an unresolved zone instead of failing closed. **Consequence:** the two most common residential zones resolve to fallback rules today (fail-closed on verdict, but uncovered), and an absent zone silently becomes a synthetic `SR1`.
2. **R1 primary uses are wrong in two of four rows (`SRC-062`, Item 21(a)–(c), printed pp. 137–138).** Statutory primary uses are dwelling house, private road, micro wind turbine, structure-mounted energy system and the additional use rights in (b). The matrix codes **Home occupation** and **Open space** as primary; home occupation is an **additional** use right (b) and open space is a **consent** use (c).
3. **R1's additional/consent lists are incomplete (`SRC-062`, Item 21(b)–(c)).** Statutory (b) has **10** entries (matrix: 3); statutory (c) has **22** (matrix: 6), so 16 consent uses are uncoded — including utility service, urban agriculture, veterinary practice, EV charging, boarding house, commune, clinic, informal trading and halfway house. Omitted consent uses cannot classify as consent, and the fail-open fallback can present them as rezoning candidates — an **overstatement** of the requirement.
4. **The `guest_rooms.max = 6` ceiling is not in the text (`SRC-062`, `guest house` definition; Item 24(a) at p. 141).** The 2025-amended definition says a guest house is lodging that **exceeds the allowable number of rooms of a bed and breakfast establishment**; the B&B cap is **3 rooms and 6 paying guests**. No 6-room guest-house ceiling exists in the fetched text. The plan's acceptance tests 2–3 currently assert one (`6 → SATISFIED`, `9 → DEPARTURE_REQUIRED`) and must not be implemented as written.
5. **R2 repeats the tier error (`SRC-062`, Item 26(a)–(c), pp. 145–146).** Statutory primary uses include second dwelling, utility service, urban agriculture, open space, EV charging, micro wind turbine and structure-mounted energy; the matrix codes **Shelter** and **Home occupation** as primary although both are additional use rights (b), and omits six statutory primary uses. Statutory additional has 12 entries (matrix: 2) and consent has 22 (matrix: 4).
6. **Artifact integrity limits (`SRC-062`).** The consolidation is unofficial, the 2026 amending instrument was not fetched, and one 2026 definition deletion is unrecoverable (`‘…’`). Therefore the 2026 diff can be **prepared** from this artifact but cannot be **signed** from it. B&B (3 rooms / 6 guests) and home childcare (6 children) are the only scale conditions corroborated so far; both still need official-text confirmation.

---

## 2. G-0.1 — 2026 Amendment diff worksheet

**Gate question:** does the 2026 amendment change any use row, condition or Item reference for the 12 covered zones?
**Owner:** Legal / Town Planning Lead. **Blocks:** Tasks 2–4 and any release.

### 2.1 Inputs the reviewer must obtain and register

| Input | Why it is required | Registered as |
|---|---|---|
| Consolidated DMS 2015 text (working baseline) | Lets the reviewer locate the discrepancies before obtaining the official text | `SRC-062` — **unofficial departmental consolidation; not a certification source** |
| Adopted gazetted DMS 2015 scheme text | Baseline side of the diff, and the only text a verdict may cite | **NOT FETCHED** — reviewer must obtain and register |
| 2026 amendment schedule (the amending instrument itself, not the consolidation) | Changed side of the diff | **NOT FETCHED** — only the 19 annotations embedded in `SRC-062` are available |
| Commencement instrument for the 2026 amendment | Fixes the effective date and the version tag | `SRC-058` (Provincial Gazette 2026/116) + `RISK-019` |
| Live municipal zone-code vocabulary | Confirms which codes the engine will actually receive | `SRC-063` — `R1`/`R2`; no `SR*` |

### 2.2 Questions to answer (one line each, with the clause you read)

| ID | Question | Answer | Clause / page |
|---|---|---|---|
| Q1 | Does the amendment alter any **primary use** entry for a covered zone? | | |
| Q2 | Does the amendment alter any **additional use** entry or its conditions? | | |
| Q3 | Does the amendment alter any **consent use** entry, its `applicationType` or its Item reference (`Item 21(c)` etc.)? | | |
| Q4 | Does the amendment renumber Items referenced by the matrix (which would invalidate `schemeReference` strings without changing the use)? | | |
| Q5 | Does the amendment add or remove a zone code that the matrix should cover? | | |
| Q6 | Does the further **2026-12-01** commencement change any answer above? | | |

### 2.3 Zone verdicts

Fill one row per zone. `UNCHANGED` requires Q1–Q4 answered "no" for that zone; `CHANGED` requires the corrected row recorded in G-0.2; `UNKNOWN` blocks.

> **Coded names, not statutory names.** The first two rows use the matrix's `SR1`/`SR2` keys so each verdict maps 1:1 to the code under review. `SRC-063` shows the statutory and live codes are `R1`/`R2`; the alias/key decision belongs to G-0.2 and must not be pre-empted by renaming this table.

| Zone | Zone name (as coded) | Rows | Verdict | Amendment clause | Reviewer | Date |
|---|---|---|---|---|---|---|
| `SR1` | Single Residential 1: Conventional Housing | 13 | `UNKNOWN` | | | |
| `SR2` | Single Residential 2: Incremental Housing | 11 | `UNKNOWN` | | | |
| `GR1` | General Residential 1: Group Housing | 7 | `UNKNOWN` | | | |
| `GR2` | General Residential 2: Flats & Group Housing | 11 | `UNKNOWN` | | | |
| `GR4` | General Residential 4: High Density Flats | 9 | `UNKNOWN` | | | |
| `GB1` | General Business 1: Local Commercial | 14 | `UNKNOWN` | | | |
| `GB4` | General Business 4: General Commercial | 12 | `UNKNOWN` | | | |
| `GB7` | General Business 7: Central Business District | 11 | `UNKNOWN` | | | |
| `MU1` | Mixed Use 1: Suburban Mixed Activity | 10 | `UNKNOWN` | | | |
| `MU2` | Mixed Use 2: Urban Mixed Corridor | 10 | `UNKNOWN` | | | |
| `GI1` | General Industrial 1: General Industry | 12 | `UNKNOWN` | | | |
| `GI2` | General Industrial 2: Heavy Industry | 10 | `UNKNOWN` | | | |

### 2.4 Version tag ruling

The plan's `DMS_SCHEDULE_VERSION` starts as `DMS-2015+2026-amendment@2026-10-26`. Replace it with the date of the **commencement actually covered**:

- all verdicts `UNCHANGED` and Q6 "no" → `DMS-2015+2026-amendment@2026-12-01`
- any `CHANGED` → apply the row correction first, then tag `DMS-2015+2026-amendment-r2@<commencement>`
- Q6 unanswered → the tag must carry `provisional`, and no release may cite it

---

## 3. G-0.2 — 12-zone use-table review worksheet

**Gate question:** is each coded row faithful to the gazetted scheme (not the seed brief)?
**Owner:** Town Planning Lead. **Blocks:** Task 2 rows (`scaleConditions`), Task 5 coverage claims.

**Method:** work through Appendix A. For each row record the gazetted page/section you read and tick `OK`. A `N` requires the correction you would make; a zone is signed off only when it has **zero blank rows**. Do not tick a row because it "looks plausible" — the point of this gate is that no row has ever been checked against the gazette.

### 3.1 Zone sign-off summary

| Zone | Rows | Ticked `OK` | Open (`N`/blank) | Reviewer | Date |
|---|---|---|---|---|---|
| `SR1` | 13 | 0 | 13 | | |
| `SR2` | 11 | 0 | 11 | | |
| `GR1` | 7 | 0 | 7 | | |
| `GR2` | 11 | 0 | 11 | | |
| `GR4` | 9 | 0 | 9 | | |
| `GB1` | 14 | 0 | 14 | | |
| `GB4` | 12 | 0 | 12 | | |
| `GB7` | 11 | 0 | 11 | | |
| `MU1` | 10 | 0 | 10 | | |
| `MU2` | 10 | 0 | 10 | | |
| `GI1` | 12 | 0 | 12 | | |
| `GI2` | 10 | 0 | 10 | | |
| **Total** | **130** | **0** | **130** | | |

### 3.2 Scale-condition sub-gate

`scaleConditions` may be added only to a row that is ticked `OK` **and** whose condition is numeric in the gazetted text. Any row whose condition is not numeric stays free text and will produce `CONDITION_ASSESSMENT_REQUIRED` at runtime.

**Preliminary reading of `SRC-062` (2026-10-26) — not a gate verdict:** the plan's proposed guest-house ceiling is **not supported**. The 2025-amended `guest house` definition only says the establishment exceeds the B&B allowable rooms; the B&B cap is **3 rooms and 6 paying guests** (`Item 24(a)`), and no upper room bound for a guest house appears in the fetched text. The B&B and home-childcare numbers are corroborated (`Item 24(a)`; `Item 25(a)`), but a B&B check needs both the room cap and the guest cap, and `DmsScaleMetric` currently has no `guests` metric — a rooms-only check is incomplete.

| Zone | Use | Proposed `scaleCondition` | Preliminary reading (`SRC-062`) | Official text confirmed? | Page / clause | Reviewer |
|---|---|---|---|---|---|---|
| `SR1` | Guest house | `guest_rooms.max = 6` | **NOT IN TEXT** — definition sets only a lower bound ("exceeds" the B&B rooms); no 6-room ceiling | `N` — withdraw pending official text | Sch 3, definition of `guest house` | |
| `SR1` | Bed and breakfast establishment | `guest_rooms.max = 3` | Corroborated: max **3 rooms**; also max **6 paying guests** (second metric missing) | `UNKNOWN` | Item 24(a), p. 141 | |
| `SR1` | Home child care | `children.max = 6` | Corroborated: max **6 children** | `UNKNOWN` | Item 25(a), p. 142 | |

---

## 4. Gate sign-off

| Gate | Outcome (`CLOSED` / `OPEN`) | Closed by | Date | Evidence reference |
|---|---|---|---|---|
| G-0.1 2026 amendment diff | `OPEN` | | | |
| G-0.2 12-zone use-table review | `OPEN` | | | |
| G-0.2b scale conditions | `OPEN` | | | |

**Not covered here:** G-0.3 (checklist legal adequacy), G-0.4 (ADR/`RES-022` non-reliance record) and G-0.5 (feature-spec reconciliation) remain defined in the plan §5 and require their own owners. This worksheet must not be cited as progress on them.

**Status pointer (2026-10-30):** the parent plan now carries §5.1, a five-gate census. It records G-0.4 `CLOSED` (QDR-067 evidence mapped, owner sign-off 2026-10-30) and leaves G-0.1/G-0.2/G-0.2b/G-0.3/G-0.5 `OPEN`. This worksheet's own rows (its §2/§3/§4 tables) are untouched: 130/130 still unticked, all verdict cells `UNKNOWN`. The pointer is a reading aid, not a sign-off.

---

## Appendix A — Coded rows requiring verification

Generated from `src/services/permitwise/dms2015RulesMatrix.ts` on 2026-10-26. `Citation (as coded)` is what the engine will return today; `Gazetted ref` and `OK` are for the reviewer.

| # | Zone | Tier | Use (as coded) | Citation (as coded) | Gazetted ref | OK |
|---|---|---|---|---|---|---|
| 1 | `SR1` | Primary | Dwelling house | CoCT MPBL Item 21(a) | | |
| 2 | `SR1` | Primary | Private road | CoCT MPBL Item 21(a) | | |
| 3 | `SR1` | Primary | Home occupation | CoCT MPBL Item 21(a) | | |
| 4 | `SR1` | Primary | Open space | CoCT MPBL Item 21(a) | | |
| 5 | `SR1` | Additional | Second dwelling | CoCT MPBL Item 21(b) / MPBL §35 — MPBL §35 \| Maximum floor space ceiling 120m² \| Architectural harmony with main dwelling house | | |
| 6 | `SR1` | Additional | Bed and breakfast establishment | CoCT MPBL Item 21(b) — Maximum 3 guest bedrooms \| Operator must reside on property | | |
| 7 | `SR1` | Additional | Home child care | CoCT MPBL Item 21(b) — Maximum 6 children \| Must not cause public nuisance | | |
| 8 | `SR1` | Consent | Place of instruction | CoCT MPBL Item 21(c) — Section 42(i) Consent Use | | |
| 9 | `SR1` | Consent | Place of worship | CoCT MPBL Item 21(c) — Section 42(i) Consent Use | | |
| 10 | `SR1` | Consent | House shop | CoCT MPBL Item 21(c) — Section 42(i) Consent Use | | |
| 11 | `SR1` | Consent | Guest house | CoCT MPBL Item 21(c) — Section 42(i) Consent Use | | |
| 12 | `SR1` | Consent | Institution | CoCT MPBL Item 21(c) — Section 42(i) Consent Use | | |
| 13 | `SR1` | Consent | Rooftop base telecommunication station | CoCT MPBL Item 21(c) — Section 42(i) Consent Use | | |
| 14 | `SR2` | Primary | Dwelling house | CoCT MPBL Item 26(a) | | |
| 15 | `SR2` | Primary | Shelter | CoCT MPBL Item 26(a) | | |
| 16 | `SR2` | Primary | Second dwelling | CoCT MPBL Item 26(a) | | |
| 17 | `SR2` | Primary | Private road | CoCT MPBL Item 26(a) | | |
| 18 | `SR2` | Primary | Home occupation | CoCT MPBL Item 26(a) | | |
| 19 | `SR2` | Additional | House shop | CoCT MPBL Item 26(b) | | |
| 20 | `SR2` | Additional | Home child care | CoCT MPBL Item 26(b) | | |
| 21 | `SR2` | Consent | Place of instruction | CoCT MPBL Item 26(c) — Section 42(i) Consent Use | | |
| 22 | `SR2` | Consent | Place of worship | CoCT MPBL Item 26(c) — Section 42(i) Consent Use | | |
| 23 | `SR2` | Consent | Guest house | CoCT MPBL Item 26(c) — Section 42(i) Consent Use | | |
| 24 | `SR2` | Consent | Institution | CoCT MPBL Item 26(c) — Section 42(i) Consent Use | | |
| 25 | `GR1` | Primary | Group housing | CoCT MPBL Item 34(a) | | |
| 26 | `GR1` | Primary | Private road | CoCT MPBL Item 34(a) | | |
| 27 | `GR1` | Primary | Open space | CoCT MPBL Item 34(a) | | |
| 28 | `GR1` | Additional | Home occupation | CoCT MPBL Item 34(b) | | |
| 29 | `GR1` | Consent | Place of instruction | CoCT MPBL Item 34(c) — Section 42(i) Consent Use | | |
| 30 | `GR1` | Consent | Place of worship | CoCT MPBL Item 34(c) — Section 42(i) Consent Use | | |
| 31 | `GR1` | Consent | Flats | CoCT MPBL Item 34(c) — Section 42(i) Consent Use | | |
| 32 | `GR2` | Primary | Flats | CoCT MPBL Item 39(a) | | |
| 33 | `GR2` | Primary | Dwelling house | CoCT MPBL Item 39(a) | | |
| 34 | `GR2` | Primary | Second dwelling | CoCT MPBL Item 39(a) | | |
| 35 | `GR2` | Primary | Group housing | CoCT MPBL Item 39(a) | | |
| 36 | `GR2` | Primary | Private road | CoCT MPBL Item 39(a) | | |
| 37 | `GR2` | Primary | Open space | CoCT MPBL Item 39(a) | | |
| 38 | `GR2` | Additional | Home occupation | CoCT MPBL Item 39(b) | | |
| 39 | `GR2` | Consent | Place of instruction | CoCT MPBL Item 39(c) — Section 42(i) Consent Use | | |
| 40 | `GR2` | Consent | Place of worship | CoCT MPBL Item 39(c) — Section 42(i) Consent Use | | |
| 41 | `GR2` | Consent | Institution | CoCT MPBL Item 39(c) — Section 42(i) Consent Use | | |
| 42 | `GR2` | Consent | Guest house | CoCT MPBL Item 39(c) — Section 42(i) Consent Use | | |
| 43 | `GR4` | Primary | Flats | CoCT MPBL Item 41(a) | | |
| 44 | `GR4` | Primary | Group housing | CoCT MPBL Item 41(a) | | |
| 45 | `GR4` | Primary | Private road | CoCT MPBL Item 41(a) | | |
| 46 | `GR4` | Primary | Open space | CoCT MPBL Item 41(a) | | |
| 47 | `GR4` | Additional | Home occupation | CoCT MPBL Item 41(b) | | |
| 48 | `GR4` | Consent | Place of instruction | CoCT MPBL Item 41(c) — Section 42(i) Consent Use | | |
| 49 | `GR4` | Consent | Place of worship | CoCT MPBL Item 41(c) — Section 42(i) Consent Use | | |
| 50 | `GR4` | Consent | Hotel | CoCT MPBL Item 41(c) — Section 42(i) Consent Use | | |
| 51 | `GR4` | Consent | Institution | CoCT MPBL Item 41(c) — Section 42(i) Consent Use | | |
| 52 | `GB1` | Primary | Business premises | CoCT MPBL Item 55(a) | | |
| 53 | `GB1` | Primary | Restaurant | CoCT MPBL Item 55(a) | | |
| 54 | `GB1` | Primary | Place of instruction | CoCT MPBL Item 55(a) | | |
| 55 | `GB1` | Primary | Dwelling house | CoCT MPBL Item 55(a) | | |
| 56 | `GB1` | Primary | Second dwelling | CoCT MPBL Item 55(a) | | |
| 57 | `GB1` | Primary | Flats | CoCT MPBL Item 55(a) | | |
| 58 | `GB1` | Primary | Boarding house | CoCT MPBL Item 55(a) | | |
| 59 | `GB1` | Primary | Place of assembly | CoCT MPBL Item 55(a) | | |
| 60 | `GB1` | Primary | Open space | CoCT MPBL Item 55(a) | | |
| 61 | `GB1` | Additional | Home occupation | CoCT MPBL Item 55(b) | | |
| 62 | `GB1` | Consent | Adult entertainment | CoCT MPBL Item 55(c) — Section 42(i) Consent Use | | |
| 63 | `GB1` | Consent | Service station | CoCT MPBL Item 55(c) — Section 42(i) Consent Use | | |
| 64 | `GB1` | Consent | Motor repair garage | CoCT MPBL Item 55(c) — Section 42(i) Consent Use | | |
| 65 | `GB1` | Consent | Rooftop base telecommunication station | CoCT MPBL Item 55(c) — Section 42(i) Consent Use | | |
| 66 | `GB4` | Primary | Business premises | CoCT MPBL Item 58(a) | | |
| 67 | `GB4` | Primary | Restaurant | CoCT MPBL Item 58(a) | | |
| 68 | `GB4` | Primary | Place of instruction | CoCT MPBL Item 58(a) | | |
| 69 | `GB4` | Primary | Flats | CoCT MPBL Item 58(a) | | |
| 70 | `GB4` | Primary | Hotel | CoCT MPBL Item 58(a) | | |
| 71 | `GB4` | Primary | Place of assembly | CoCT MPBL Item 58(a) | | |
| 72 | `GB4` | Primary | Supermarket | CoCT MPBL Item 58(a) | | |
| 73 | `GB4` | Additional | Utility service | CoCT MPBL Item 58(b) | | |
| 74 | `GB4` | Consent | Service station | CoCT MPBL Item 58(c) — Section 42(i) Consent Use | | |
| 75 | `GB4` | Consent | Motor repair garage | CoCT MPBL Item 58(c) — Section 42(i) Consent Use | | |
| 76 | `GB4` | Consent | Adult entertainment | CoCT MPBL Item 58(c) — Section 42(i) Consent Use | | |
| 77 | `GB4` | Consent | Transport use | CoCT MPBL Item 58(c) — Section 42(i) Consent Use | | |
| 78 | `GB7` | Primary | Business premises | CoCT MPBL Item 61(a) | | |
| 79 | `GB7` | Primary | Restaurant | CoCT MPBL Item 61(a) | | |
| 80 | `GB7` | Primary | Place of instruction | CoCT MPBL Item 61(a) | | |
| 81 | `GB7` | Primary | Flats | CoCT MPBL Item 61(a) | | |
| 82 | `GB7` | Primary | Hotel | CoCT MPBL Item 61(a) | | |
| 83 | `GB7` | Primary | Place of assembly | CoCT MPBL Item 61(a) | | |
| 84 | `GB7` | Primary | Conference facility | CoCT MPBL Item 61(a) | | |
| 85 | `GB7` | Additional | Utility service | CoCT MPBL Item 61(b) | | |
| 86 | `GB7` | Consent | Helipad | CoCT MPBL Item 61(c) — Section 42(i) Consent Use | | |
| 87 | `GB7` | Consent | Transport use | CoCT MPBL Item 61(c) — Section 42(i) Consent Use | | |
| 88 | `GB7` | Consent | Adult entertainment | CoCT MPBL Item 61(c) — Section 42(i) Consent Use | | |
| 89 | `MU1` | Primary | Business premises | CoCT MPBL Item 67(a) | | |
| 90 | `MU1` | Primary | Restaurant | CoCT MPBL Item 67(a) | | |
| 91 | `MU1` | Primary | Place of instruction | CoCT MPBL Item 67(a) | | |
| 92 | `MU1` | Primary | Flats | CoCT MPBL Item 67(a) | | |
| 93 | `MU1` | Primary | Dwelling house | CoCT MPBL Item 67(a) | | |
| 94 | `MU1` | Primary | Open space | CoCT MPBL Item 67(a) | | |
| 95 | `MU1` | Additional | Home occupation | CoCT MPBL Item 67(b) | | |
| 96 | `MU1` | Consent | Service station | CoCT MPBL Item 67(c) — Section 42(i) Consent Use | | |
| 97 | `MU1` | Consent | Place of assembly | CoCT MPBL Item 67(c) — Section 42(i) Consent Use | | |
| 98 | `MU1` | Consent | Rooftop base telecommunication station | CoCT MPBL Item 67(c) — Section 42(i) Consent Use | | |
| 99 | `MU2` | Primary | Business premises | CoCT MPBL Item 70(a) | | |
| 100 | `MU2` | Primary | Restaurant | CoCT MPBL Item 70(a) | | |
| 101 | `MU2` | Primary | Place of instruction | CoCT MPBL Item 70(a) | | |
| 102 | `MU2` | Primary | Flats | CoCT MPBL Item 70(a) | | |
| 103 | `MU2` | Primary | Hotel | CoCT MPBL Item 70(a) | | |
| 104 | `MU2` | Primary | Place of assembly | CoCT MPBL Item 70(a) | | |
| 105 | `MU2` | Additional | Utility service | CoCT MPBL Item 70(b) | | |
| 106 | `MU2` | Consent | Service station | CoCT MPBL Item 70(c) — Section 42(i) Consent Use | | |
| 107 | `MU2` | Consent | Motor repair garage | CoCT MPBL Item 70(c) — Section 42(i) Consent Use | | |
| 108 | `MU2` | Consent | Transport use | CoCT MPBL Item 70(c) — Section 42(i) Consent Use | | |
| 109 | `GI1` | Primary | Industry | CoCT MPBL Item 78(a) | | |
| 110 | `GI1` | Primary | Warehouse | CoCT MPBL Item 78(a) | | |
| 111 | `GI1` | Primary | Service station | CoCT MPBL Item 78(a) | | |
| 112 | `GI1` | Primary | Motor repair garage | CoCT MPBL Item 78(a) | | |
| 113 | `GI1` | Primary | Factory shop | CoCT MPBL Item 78(a) | | |
| 114 | `GI1` | Primary | Open space | CoCT MPBL Item 78(a) | | |
| 115 | `GI1` | Additional | Caretaker's quarters | CoCT MPBL Item 78(b) | | |
| 116 | `GI1` | Consent | Scrap yard | CoCT MPBL Item 78(c) — Section 42(i) Consent Use | | |
| 117 | `GI1` | Consent | Abattoir | CoCT MPBL Item 78(c) — Section 42(i) Consent Use | | |
| 118 | `GI1` | Consent | Noxious industry | CoCT MPBL Item 78(c) — Section 42(i) Consent Use | | |
| 119 | `GI1` | Consent | Place of worship | CoCT MPBL Item 78(c) — Section 42(i) Consent Use | | |
| 120 | `GI1` | Consent | Rooftop base telecommunication station | CoCT MPBL Item 78(c) — Section 42(i) Consent Use | | |
| 121 | `GI2` | Primary | Industry | CoCT MPBL Item 81(a) | | |
| 122 | `GI2` | Primary | Warehouse | CoCT MPBL Item 81(a) | | |
| 123 | `GI2` | Primary | Factory shop | CoCT MPBL Item 81(a) | | |
| 124 | `GI2` | Primary | Service station | CoCT MPBL Item 81(a) | | |
| 125 | `GI2` | Primary | Motor repair garage | CoCT MPBL Item 81(a) | | |
| 126 | `GI2` | Additional | Caretaker's quarters | CoCT MPBL Item 81(b) | | |
| 127 | `GI2` | Consent | Noxious industry | CoCT MPBL Item 81(c) — Section 42(i) Consent Use | | |
| 128 | `GI2` | Consent | Scrap yard | CoCT MPBL Item 81(c) — Section 42(i) Consent Use | | |
| 129 | `GI2` | Consent | Abattoir | CoCT MPBL Item 81(c) — Section 42(i) Consent Use | | |
| 130 | `GI2` | Consent | Refuse site | CoCT MPBL Item 81(c) — Section 42(i) Consent Use | | |

**Appendix row count:** 130 across 12 zones. If this number does not match the matrix at review time, regenerate before signing — a stale appendix certifies rows that no longer exist.

---

*End of Worksheet — G-0.1 / G-0.2*
