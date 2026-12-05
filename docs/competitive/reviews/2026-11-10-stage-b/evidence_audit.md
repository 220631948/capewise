<!--
FILE: docs/competitive/reviews/2026-11-10-stage-b/evidence_audit.md
PURPOSE: Evidence audit of the Stage B feature-expansion proposal.
LAST-VERIFIED: 2026-11-10
CHANGE NOTES:
  - 2026-11-10: Initial evidence audit.
-->

# Evidence Audit — Stage B Proposal

All 13 cited `ev_…` IDs resolve. Both 404 captures (`ev_632b95a2`, `ev_735fb64e`) are byte-identical (`sha256 a911f757…`) and appear only at the single site where they are explicitly labelled "**Invalid** — both returned the same 404 page". No finding, table, or recommendation depends on them.

## Findings

| Sev | Line | Finding | Evidence |
|---|---|---|---|
| 🟡 | 87 | **`59,400` is arithmetic presented as observation, and it does not close the sum.** The site renders `59.4K`, never an integer. `925,531 − 866,172 = 59,359`; the proposal's `866,172 + 59,400 = 925,572` — internally off by 41 under an `Observable` label. | `f36836a5` shows "866K / 59.4K without a location"; `a114650a` shows "866 172 properties in view". |
| 🟡 | 31, 198–202 | **The §7.1 "conflict" is partly a namespace collision the proposal does not disclose.** `RES-028` §5 and Doc 08 use incompatible `DATA-00x` IDs: RES-028 `DATA-002`=DMS 2015, `DATA-003`=GV2022, `DATA-004`=heritage; Doc 08 `DATA-002`=GV2025, `DATA-003`=zoning overlay, `DATA-004`=deeds. "These cannot both be operative" compares different items. The recommendation (Doc 08 governs) survives — and is strengthened — but the stated reason is wrong. | `RES-028:73–79` vs `08:25–28`; proposal `198`. |
| 🟡 | 274 | **Revives a claim `docs/planning/02` explicitly marks superseded.** Cites `CAP-026`/`027` as "a route that exists but is unreachable from the client, or reachable without the intended guard". Doc 02's historical block says those absence claims "must not be reported as current vulnerabilities or test-registration gaps"; the current rows say the POST is `requireAuth`-mounted. | `02:62–63` (current) vs `02:68–78` (superseded), esp. `02:70`. |
| 🟡 | 144 | **"The 24 dimensions" is contradicted by the document it cites.** `competitive-matrix.md` §1 lists 28 capability rows; §2 declares a 48-point maximum (= 24 × 2). The proposal repeats the stated max without noticing the grid/max mismatch — a defect that would have *supported* its own thesis. | `competitive-matrix.md:36–80` (28 rows), `:88` (max 48). |
| 🟡 | 330 | **"cannot be copied from either observed competitor" overreaches.** Neither *currently* computes entitlement; both could. The defensible claim is "neither does", not "cannot". | No evidence record; strategic inference in a DoD rationale. |
| 🟡 | 83, 53 | **`/reports` marked "Observed" without disclosing it rendered no analytics.** The only two captures show `Loading…` and then a page headed "analytics not yet built" with every tile dashed and "No data for this selection". The report *taxonomy* and subscriber gating are observable; report *output* is not. §2.2 omits this, and L83 reads as a working surface. | `3474bcd6` (Loading), `2944c518` (empty/"analytics not yet built"). |
| 🟡 | 110 | **"province-level drill-down" is not in the capture.** The 1513px viewport shows the national map, Map/Satellite toggle and two charts; no province-level control is visible. Inference inside an `Observable` paragraph, alongside "because it owns the listing inventory". | `ac58aba4`; record limitation `single_frame`. |
| 🟡 | 42–43 | **Method detail is unverifiable from the ledger.** "Chromium 157 headless" checks out (`Chrome/157.0.8103.38`). "GPU rasterisation via SwiftShader", "Craft Anything ledger", "`analysis_mode: clean-room`" appear in no record; records carry `environment.clean_room: true`, `engine: cdp`. | `6f…:result.browser`; grep of all 20 records + journal returns no match for SwiftShader/analysis_mode. |
| 🟡 | all repo claims | **No repository claim carries `file:line`.** §1, §5, §7 and §9 cite document + section only (`docs/planning/02`, `08`, `RES-028 §3, §5`). `docs/AGENTS.md` requires "cite `file:line` or say ASSUMPTION". No fabrication found — but the citation form the repo mandates is absent. | `docs/AGENTS.md` "Forbidden" §3. |
| 🟢 | 4 | **"nine visitor-level observations" undercounts.** Ten distinct visitor surfaces were captured (7 CTPP + 3 Property24), from 20 records / 19 successful screenshots. | Coverage table L51–60; journal timestamps 10:38–11:05. |
| 🟢 | 68 | **The three `Loading…` attempts carry no evidence IDs**, though the records exist and precede the good capture in the journal. The 6s/18s/25s timings are recorded nowhere in the ledger. | Uncited: `b8a9af59`, `aa83eee3`, `0a76959d`; `a114650a` is the first success. |
| 🟢 | 24 | **Comparative judgement inside an `Observable` bullet:** "more precisely than any document in `docs/competitive/` states CapeWise's". The enumerated limits that follow are all directly observed; the comparison is not measured. | 13 competitor docs unread for this claim. |
| 🟢 | 44 | **Walkthrough refusal is evidenced in the journal, not the evidence dir** — `web_walkthrough_record` refused with `feature_missing`, clean-room message. Claim is true; citation is implicit. | `journal/2026-11-10.jsonl:24`. |
| 🟢 | 87 | **"without a coordinate" vs source "without a location"** — minor drift from the site's wording, which is weaker than the coordinate claim. | `f36836a5`. |
| 🟢 | 217 | **Owner-name handling is stated as a fact about the roll** ("rolls commonly carry owner names") without an evidence record or repository citation. Reasonable, but it is an assumption, not an observation. | No record; `08:72` covers POPIA for deeds only. |

## Numeric Reconciliation

| Claim | Line | Status | Basis |
|---|---|---|---|
| 925,531 properties | 23, 87, 122 | **VERIFIED** | Rendered on homepage tile + header + FAQ roll table |
| 727 suburbs | 23, 54, 84, 87 | **VERIFIED** | Homepage "727 suburbs"; FAQ GV2025 row; suburbs page "727 suburbs" |
| R1.1m median municipal value | 23, 87 | **VERIFIED** | Homepage tile "R 1.1m"; map overlay "median R 1.1m" |
| R2.1tn total roll value | 87 | **VERIFIED** | Homepage tile "R 2.1tn" |
| 866,172 mapped | 87, 122 | **VERIFIED** (scope caveat) | Map panel "866 172 properties in view"; homepage rounds to "866K mapped" |
| 59,400 without coordinate | 87 | **DERIVED** | Source prints "59.4K"; true remainder 59,359; proposal's own sum is 41 high |
| GV2018 913,158 | 87 | **VERIFIED** | FAQ roll table, "730 suburbs, Final" |
| GV2022 939,304 | 87 | **VERIFIED** | FAQ roll table, "729 suburbs, Final" |
| 561 of 577 within 5% | 24, 99 | **VERIFIED** | FAQ verbatim |
| 82 small/farm fallbacks | 24, 99 | **VERIFIED** | FAQ: "A further 82 suburbs — mostly small estates and farm areas" |
| 100-property minimum | 100 | **VERIFIED** | Map panel: "fewer than 100 properties on record are held back" |
| Five-month maturation curve | 24, 94 | **VERIFIED** | FAQ: "approach their final count about five months later"; 4mo≈half, 3mo≈third, 2mo≈nothing |
| ~25 layers / 3 AIT-badged | 82, 89 | **VERIFIED** | Map panel: 11 + 8 + 6 = 25; AIT on Development Focus Areas, New Development Areas, City land sales |
| 15-step onboarding | 82 | **VERIFIED** | Modal "THE MAP · 1 OF 15" |
| ~10 report families | 83 | **VERIFIED** (~11) | Reports page: 11 families; CSV/PDF "SUBSCRIBER FEATURE" |
| R500/mo, R4,000/yr | 23, 85 | **VERIFIED** | AIT page + terms §"What a subscription costs" |
| 2026/470469/07 | 78 | **VERIFIED** | AIT footer + terms header |
| 24 dimensions | 144 | **UNSUPPORTED** | Matrix §1 has 28 rows; §2 asserts 48 = 24 × 2 |
| 13 documents in `docs/competitive/` | 136 | **VERIFIED** | 14 `.md` incl. this file; grep finds no prior CTPP mention |
| 48/48 | 32, 140 | **VERIFIED** | `competitive-matrix.md:92` |
| 9/48 Property24 | 141 | **VERIFIED** | `competitive-research-ledger.md:65` row 2 |
| 11 of 12 zones on SR1 | 361 | **VERIFIED** | `02:75` ("PW-05") |

Spot-check of CAP rows (L156–165, L122–128): all eight match `docs/planning/02` exactly.

**No Blocker.** The evidence chain holds.