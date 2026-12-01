<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/consolidated_review_report.md
PURPOSE: Consolidated cross-stage review report with traceability matrix for the Stage B proposal.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial consolidated report.
-->

# Consolidated Review Report — Stage B Feature-Expansion Proposal

**Target:** `docs/competitive/2026-11-10-stage-b-feature-expansion-proposal.md` (370 lines)
**Review scope:** FeatureRange lines 1–325, DetailedRange lines 326–370
**Review bar:** External citation (Q1)
**Owner decisions fixed:** Q1–Q8 recorded in REVIEW-PLAN.md §2.1

---

## 1. Executive Summary

Eight independent Goldfish reviews were conducted across five EGM stages plus three domain reviews. **Total findings: 91** (12 🔴 Blocker, 37 🟡 Major, 42 🟢 Nit).

**Approval gate status: NOT MET.** Six conditions from REVIEW-PLAN.md §7 remain open:

1. ❌ Stage 9 has open Blockers (3) and Majors (3)
2. ❌ Domain reviews have open Blockers (evidence: 0, legal: 7, strategy: 2) and Majors
3. ❌ Licensing note (DAR artefact) does not exist — free public display is redistribution
4. ❌ Non-commercial pilot override not recorded in planning decision register
5. ❌ Pilot suburb list and 100/90 threshold not in §12 DoD
6. ❌ User has not approved the reviewed slice in chat

**Top cross-cutting risk:** The proposal recommends a slice whose prerequisites are explicitly unmet in the same document (licensing clearance, DATA-012 scheme text, server file path, drawer tab system, undefined thresholds). Proceeding to implementation will cause rework.

---

## 2. Findings by Severity (Deduplicated)

### 🔴 Blockers (12)

| ID | Source | Line | Finding |
|---|---|---|---|
| B1 | Zoom Out A | 31, 194–202, 326–340 | Licensing conflict unresolved; first slice proposes public endpoint serving derived stats that inherit RES-028 vs Doc 08 contradiction. No DAR artefact. |
| B2 | Zoom Out A | 156–158, 210, 361 | Capability matrix self-contradiction: CAP-005 treated as CURRENT differentiator; Doc 02 records CAP-026/027 PARTIAL with 11/12 zones on SR1 fallbacks, DATA-012 BLOCKED. |
| B3 | Evidence Audit | 31, 198–202 | §7.1 "conflict" is partly a namespace collision: RES-028 and Doc 08 use incompatible DATA-00x IDs (different items). Stated reason is wrong. |
| B4 | Legal/Security | 261, 265, 268 | Gate trigger wrong: "before any paid surface" / "before charging" — free public display is redistribution. DAR must precede public deployment. |
| B5 | Legal/Security | 206–213 | Suburb extent unregistered: "Parcels in suburb" is string-match count; footer denominator is not a suburb population. Register DATA-019 or field-level provenance. |
| B6 | Legal/Security | 287, 294 vs 170, 338 | Tile 4 (median municipal value per buildable unit) is a per-unit claim banned by CAP-025 MISSING. Will be read as valuation-adjacent. |
| B7 | Legal/Security | 293, 316, 330 | Tile 3 is a rule claim; DATA-012 blocks it. 11/12 zones on SR1 fallbacks = false precision wearing legal appearance. |
| B8 | Legal/Security | 298, 334 | Owner's 100/90 thresholds absent from document. Insufficient-evidence trigger is "suburb has no parcels" — 101 parcels + 12 classified renders a distribution. |
| B9 | Legal/Security | 224 vs 232, 334 | "No schema change" contradicts "persists aggregate plus audit sample". Audit sample is a PI store (erf + value = financial attribute). |
| B10 | Legal/Security | 259–268 | §9.1 omits Planning Profession Act (s13(2) reserves work "whether for reward or otherwise"). Paid tier blocked on RES-027/SRC-052. |
| B11 | Critic B1 | §12–13, §8 | First-slice approval option contradicts codebase: `src/server.ts` does not exist (repo root has `server.ts`). Architecture targets non-existent file. |
| B12 | Impl Readiness A | §12 332–338 | DoD states what must exist, not what to change. Missing: file paths, data schema, endpoint contract, drawer tab composition, provenance data source. |

### 🟡 Major (37 — selected cross-cutting)

| ID | Source | Line | Finding |
|---|---|---|---|
| M1 | Legal/Security | 296 | Mandatory DATA-002 disclaimer missing from provenance footer; "provisional, subject to objection" missing from tile 1. |
| M2 | Legal/Security | 267 | Rendering RES-028 §6 block verbatim misattributes: credits GV2022/CD:NGI/CSG but DATA-001 is CoCT Corporate GIS + GV2025. |
| M3 | Legal/Security | 247, 273 | Enumeration = bulk export (727 single-slug requests). No list-all endpoint forbidden; no limiter named. |
| M4 | Legal/Security | 247 | "Added to route-auth parity test" not implementable as stated — test regex-scans inline server.ts only. |
| M5 | Legal/Security | 247 | "Guest-readable to match CAP-001" is stale — map data routes are auth-gated. |
| M6 | Legal/Security | 272–275 | No slug validation stated; reuse PLANNING_ID_RE. |
| M7 | Legal/Security | 238 | No artefact location/cache contract — if JSON lands in public/ or src/, it ships to every browser and git. |
| M8 | Legal/Security | §9.2, §12 | No rollback/kill switch. Artefact hash in completion note required. |
| M9 | Legal/Security | 285, 287 | Suburb aggregate in parcel drawer = re-identification path. Suppress parcel value while aggregate shows. |
| M10 | Legal/Security | 264 | Disclaimer covers valuation only; tile 3 asserts a right. Add "screening indicator, not determination." |
| M11 | Legal/Security | 214–296 | Biased denominator: if only non-sectional parcels classify, tile 1's median is over biased subset. |
| M12 | Legal/Security | 42–43, 108 | Observation corpus may hold PI (Property24 owner names in screenshots). Redact before ledger leaves machine. |
| M13 | Legal/Security | 82–89 | §3.1 reproduces competitor's full layer inventory — more than "small number of pages". Cut to positioning support. |
| M14 | Legal/Security | 23 | "sells arithmetic on City's own numbers" disparages named competitor. Quote competitor's self-description. |
| M15 | Legal/Security | 21 | "CapeWise cannot win product category" unlabelled in exec summary; L70 concedes no revenue/traffic data. |
| M16 | Legal/Security | 265 | Consumer-protection row is one line; paid tier needs 7 controls (ToS, VAT price, delivery, refund, ECTA cooling-off, support). |
| M17 | Evidence Audit | 87 | 59,400 is arithmetic as observation; doesn't close sum (925,531 − 866,172 = 59,359; proposal sums to 925,572). |
| M18 | Evidence Audit | 274 | Revives superseded CAP-026/027 claim — Doc 02 historical block says "must not be reported as current vulnerabilities". |
| M19 | Evidence Audit | 144 | "24 dimensions" contradicted by cited doc — competitive-matrix.md §1 has 28 rows, §2 asserts 48 = 24×2. |
| M20 | Evidence Audit | 330 | "Cannot be copied" overreaches — neither competitor currently computes entitlement; both could. |
| M21 | Evidence Audit | 83, 53 | /reports marked "Observed" without disclosing it rendered no analytics ("analytics not yet built"). |
| M22 | Evidence Audit | 110 | "province-level drill-down" not in capture — inference inside Observable. |
| M23 | Evidence Audit | 42–43 | Method detail unverifiable: "SwiftShader", "Craft Anything ledger", "analysis_mode: clean-room" not in records. |
| M24 | Evidence Audit | all repo claims | No repository claim carries file:line — AGENTS.md requires it. |
| M25 | Comprehension | 31 | CAP-005 used before definition (defined at L158). |
| M26 | Comprehension | 32 | CAP-008 used before definition; 48/48 score undefined. |
| M27 | Comprehension | 27 | "what that costs / what worth" asserted but CAP-006/007 only CURRENT (historical), no cost/worth evidence. |
| M28 | Comprehension | 99 | "comparable suburbs" undefined; 82 excluded called "small or farm" without threshold. |
| M29 | Comprehension | 125 | Table claims CAP-005 CURRENT for "what may be built"; L361 says DMS not established current; CAP-026 = 11/12 SR1 fallbacks. |
| M30 | Comprehension | 173 | Scoring method "Value × defensibility with licence safety as gate" — no 1–5 definitions. |
| M31 | Comprehension | 177 | EXP-01 gate cites "DATA-002/003 reuse confirmation" but §7.2 shows both unreviewed/uncleared. |
| M32 | Comprehension | 198 | RES-028 claims "PERMITTED_WITH_ATTRIBUTION" but target never shows actual text. |
| M33 | Comprehension | 202 | RES-028 "should be downgraded from closed" but target never shows status field. |
| M34 | Comprehension | 217 | "rolls commonly carry owner names" asserted as general knowledge, not evidenced. |
| M35 | Comprehension | 268 | Copyright in derived stats marked "Unknown — obtain advice" but EXP-01 publishes derived stats. |
| M36 | Comprehension | 294 | "classification coverage" and "buildable unit" never defined in UX spec. |
| M37 | Comprehension | 330 | "needs no deeds licence" but DATA-004 separate from DATA-002; no evidence EXP-01 uses zero deeds. |
| M38 | Comprehension | 334 | "bounded pilot set" — no criteria, number, or geographic scope defined. |
| M39 | Critic A | §10 283–308 | Ten UI states listed but not mapped to component behavior — state-to-component matrix required. |
| M40 | Critic A | §10 296–297 | Provenance footer design token does not exist in src/index.css (single token source). |
| M41 | Critic A | §8 222–252 | "Reuse-first" claims no new infra/schema/deps but build script, endpoint, artefact schema, drawer tab are net-new. |
| M42 | Critic A | §10 294 | Coverage threshold for tile 4 not specified; tile vanishes silently. |
| M43 | Critic A | §10 302 | Suburb selection trigger undefined (map click? search? URL param?). |
| M44 | Critic B | §6→§11→§12 | Traceability broken: EXP-07/08 "explicitly declined" in §6 vanish from §11 backlog. |
| M45 | Critic B | §13 | "Five decisions (§13) are the only gates" but §13 truncated in 325-line scope. |
| M46 | Critic B | §7.2 | "Rule claims per zone not defensible until DATA-012 closes" — derived judgement not in Doc 08. |
| M47 | Critic B | §4 | Reconciliation row 143 cites competitive-research-ledger.md §3 not in context pack. |
| M48 | Critic C | §1 21–27 | Promotional adjectives: "uncomfortable conclusion", "cannot win", "should stop implying". |
| M49 | Critic C | §3.1 104 | Subjective: "deliberately fenced", "monetises transparency", "trained its users". |
| M50 | Critic C | §3.3 130 | Uncalibrated: "wins/loses/proposal to lose slowly" vs table showing 3 CURRENT planning capabilities. |
| M51 | Critic C | Throughout | Governance markers (CAP-XXX, DATA-XXX, PBI-XXX) in user-reachable text — AGENTS.md §7 forbids. |
| M52 | Intermediate | §7.2, §12 | DoD requires DATA-002/003 clearance but §7.2 rates them unpinned/unreviewed. |
| M53 | Intermediate | §8, §12 | Offline build + endpoint — server/client boundary ambiguity (CADASTRE_PARCELS_STORE in client module). |
| M54 | Intermediate | §10, §12 | "Insufficient evidence" threshold undefined; DoD requires demonstrated but spec omits value. |
| M55 | Intermediate | §11, §13.2 | Backlog lists EXP-01 as first slice; §13.2 offers EXP-03 as alternative but EXP-03 depends on blocked DATA-012. |
| M56 | Intermediate | §13.4 | Corpus correction requested but no owner/timeline assigned. |
| M57 | Strategy A | §12–13 | First-slice gate (§13.2) duplicates PBI-R200 (R200 concierge wedge) already in NOW READY. |
| M58 | Strategy A | §7.1 | RES-028 vs Doc 08 conflict blocks paid surface; no mechanism to clear item-level terms. |
| M59 | Strategy B | §12 | "Estimated shape: small" assumes DATA-12 not needed for rule claims; but §7.2 says rule claims not defensible until DATA-12 closes. |
| M60 | Strategy B | §10 | Provenance footer specified but no design token/component exists in codebase. |
| M61 | Strategy B | §3.1 | Competitor's AIT badge runs through planning layers (dev focus areas, new dev areas, city land sales) — EXP-01 misses this. |
| M62 | Impl Readiness A | §12 334–335 | Build script timing/storage/retention/versioning unspecified; endpoint route/caching/ETag unspecified. |
| M63 | Impl Readiness A | §12 336 | Drawer tab system: suburb panel needs new tab ID in CANONICAL_DRAWER_TABS + new SuburbScanTab.tsx. |
| M64 | Impl Readiness A | §12 336 | Tile props mismatch: existing tabs receive feature/valuationResult; suburb panel needs different props. |
| M65 | Impl Readiness A | §12 337 | Provenance data must come from artefact; server.ts has no pattern for dated artefacts with source timestamps. |
| M66 | Impl Readiness B | §12 332 | No artefact store/build script for per-suburb data; pilot suburbs not in any config. |
| M67 | Impl Readiness B | §12 335 | New endpoint must be added to endpoints.tsv with guard class; route-auth parity test will fail until registered. |
| M68 | Impl Readiness C | §12 330 | Subjective justification; replace with factual comparison. |
| M69 | Impl Readiness C | §12 343 | Prescriptive tone; use "If scope exceeds shape, reduce scope." |
| M70 | Impl Readiness C | §13 351–354 | Inline recommendations, undefined refs (EXP-01/03, RES-028, Doc 08), vague corpus correction. |

### 🟢 Nit (42 — summary)

Inconsistent label usage (Observable/Derived/Hypothesis/Unknown), tool names without explanation, undefined terms (map rankings, CAP-026, target personas, provenance-footer token), passive constructions, repetitive structure, defensive caveats in wrong section, header governance markers. Full list in source reports.

---

## 3. Traceability Matrix

| Review ID | Source Report | Finding Category | Target Section | Resolution Path |
|---|---|---|---|---|
| B1, B4, B5, B6, B7, B8, B9, B10 | Legal/Security, Zoom Out | Licensing & Data Rights | §7, §12, §13.3 | Create DAR artefacts; gate public launch on DAR; register suburb extent; drop tiles 3–4 or badge with SR1 fallback; add 100/90 to DoD; audit sample as build-time artefact; add Planning Prof Act row. |
| B2, B11, M12, M13, M14, M15, M16, M17, M18, M19, M20, M21, M22, M23, M24 | Evidence Audit, Legal/Security, Critic, Intermediate | Evidence Hygiene & Corpus | §2, §3, §4, §6, §8, §13.4 | Fix 59,400 arithmetic; correct CAP-026/027 citation; fix 24-dimension claim; reword "cannot be copied"; disclose /reports empty state; fix province drill-down label; correct method detail; add file:line to all repo claims; cut §3.1 to positioning support; quote competitor self-description; label exec summary Derived; expand consumer-protection row. |
| B3, M25, M26, M27, M28, M29, M30, M31, M32, M33, M34, M35, M36, M37, M38 | Evidence Audit, Comprehension | Labeling & Definitions | §1, §3, §6, §7, §10, §12 | Disclose DATA-00x namespace collision; define CAP-005/008 at first use; define 48/48 dimensions; define "what costs/worth" or drop; define "comparable suburbs" threshold; resolve CAP-005 contradiction; define 1–5 scores; correct EXP-01 gate vs §7.2; show RES-028 text/status; evidence owner-name claim; resolve copyright unknown; define "classification coverage", "buildable unit"; evidence zero-deeds claim; specify pilot selection criteria. |
| B12, M39, M40, M41, M42, M43, M62, M63, M64, M65, M66, M67 | Critic, Intermediate, Impl Readiness | Implementation Readiness | §8, §10, §12 | State-to-component matrix; add provenance footer token to src/index.css; list net-new artefacts with test reqs; specify tile 4 coverage threshold; specify suburb selection trigger; add build script timing/storage/versioning; add endpoint route/caching/guard to endpoints.tsv; define drawer tab ID + SuburbScanTab; define suburb tile props; add artefact source-date pattern. |
| M44, M45, M46, M47, M55, M56, M57, M58, M59, M60, M61 | Critic, Intermediate, Strategy | Traceability & Planning | §6, §11, §12, §13, §14 | Show EXP-07/08 as Rejected in backlog; verify §13 exists and matches 5 gates; justify counts vs rule claims split or label Hypothesis; include competitive-research-ledger.md in context; assign corpus correction owner/timeline; sequence concierge → automate; add mechanism to clear item-level terms; resolve DATA-12 dependency; add provenance footer token/component; include planning layers in EXP-01 or justify exclusion. |
| M48, M49, M50, M51, M68, M69, M70 | Critic, Impl Readiness | Style & Governance | Throughout | Recast promotional language; remove governance markers from external-facing version; add header notice; consolidate §14 bullets; define "Headroom" at first use. |

---

## 4. Open Findings by Severity (Approval Gate)

### Blockers Remaining (gate fails)
1. **B1** — Licensing conflict unresolved; no DAR artefact for public launch
2. **B2** — Capability contradiction: CAP-005 claimed CURRENT but Doc 02 shows 11/12 zones SR1 fallback
3. **B11** — Architecture targets `src/server.ts` (does not exist); repo root has `server.ts`
4. **B12** — DoD lacks executable detail (file paths, schema, endpoint contract, drawer tab, provenance source)

### Major Remaining (gate fails)
All 37 Majors above; cross-cutting clusters:
- **Data rights**: B3, B4, B5, B6, B7, B8, B9, B10, M1–M16
- **Evidence hygiene**: M17–M24
- **Definitions & labels**: M25–M38
- **Implementation readiness**: M39–M43, M62–M67
- **Traceability & planning**: M44–M47, M55–M61
- **Style & governance**: M48–M51, M68–M70

---

## 5. Required Actions Before Approval

| # | Action | Owner | Evidence of Completion |
|---|---|---|---|
| 1 | Create `Display & Attribution Record` (DAR) for each source item in `docs/planning/08` | Legal/data owner | DAR rows signed, per-item, with exact attribution sentence, licence basis, reproduction scope |
| 2 | Record non-commercial pilot override in planning decision register (`docs/planning/15-NEXT-WORK-QUEUE.md` or new decision log) | Product owner | Dated entry linking to Q3b decision |
| 3 | Add 100-parcel / 90%-classified thresholds to §12 DoD items 1, 3, and per-tile contract | Spec author | DoD lines show both numbers with per-tile independence |
| 4 | Fix server file path: change `src/server.ts` → `server.ts` in §8 and §12 | Spec author | Diff shows correct path |
| 5 | Add provenance footer design token to `src/index.css` or mark as design-system dependency gate | Design/Eng | Token exists or gate documented |
| 6 | Define suburb extent (DATA-019 or field-level provenance on DATA-001) with slug-collision detection | Data/Eng | Suburb source registered; count relabelled "attribute-matched" |
| 7 | Drop tiles 3 & 4, or badge every rule-derived tile with "SR1 fallback / gazette not verified" + gate on DATA-012 | Spec author | Tiles 3/4 removed or badged; DATA-012 gate in §12 DoD |
| 8 | Add corpus correction owner + timeline to §13.4 | Product owner | §13.4 names owner, target date, files to correct |
| 9 | Resolve all 12 Blockers and 37 Majors listed above | Various | Each finding shows CONTEST/ESCALATE/PROPOSE FIX/DECLINE in `goldfish_review_report.md` |

---

## 6. Review Artifacts (All in `docs/competitive/reviews/2026-11-10-stage-b/`)

| File | Stage | Reviewers |
|---|---|---|
| `REVIEW-PLAN.md` | Plan | — |
| `zoom_out_report.md` | 5 | zoom_out, inventive_catalyst |
| `evidence_audit.md` | Domain | dexter-researcher |
| `legal_security_review.md` | Domain | courage-security |
| `comprehension_report.md` | 6 | comprehension |
| `strategy_review.md` | Domain | lelouche-strategist, eddie-hustler |
| `critic_report.md` | 7 | design_critic, structural, style |
| `intermediate_zoom_out_report.md` | 8 | zoom_out |
| `implementation_readiness_report.md` | 9 | implementation_readiness, codebase_details, style |
| `consolidated_review_report.md` | Synthesis | — |

---

**Approval gate held.** The six conditions in REVIEW-PLAN.md §7 are not met. No implementation planning may begin until they are.

---

**Risk you must know:** The proposal's own §7.2 explicitly rates the slice's data inputs as unclear, yet §12 DoD assumes they are clearable. The architecture targets a file that doesn't exist. The drawer tab system requires a new tab not in the spec. The provenance footer needs a design token that doesn't exist. These are not minor gaps — they are structural mismatches between the proposal and the codebase it claims to reuse. Proceeding without resolving them will cause the implementation to drift from the spec, requiring re-review or rework.