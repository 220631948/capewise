<!--
FILE: docs/planning/2026-11-11-map-drawer-visual-and-s13quat-truth-fix.md
PURPOSE: Implementation plan for the right-detail-drawer visual defects reported in the 2026-11-11 map
  screenshots, plus the s13quat statutory schedule correction surfaced by the same investigation.
LAST-VERIFIED: 2026-11-12 (implemented on fix/map-drawer-visual-s13quat; gates + browser pass at 1440/1024/390, light and dark)
AUTHORITY: APPROVED — implemented per the 14 interview decisions in §1
CHANGE NOTES:
  - 2026-11-11: Drafted from a 3-scout code investigation, a sourced statute research pass, and a
    14-question user interview. No production evidence claimed.
  - 2026-11-12: Implemented. D2 labels stack icon-over-text with "Enviro" at the 390px floor;
    D3 KPI grid is 2-col at text-base; acquisition/parameter grids moved to container queries
    after the browser pass showed 3-up collisions at drawer width; D9 gated by an acknowledgement
    checkbox with disabled→enabled asserted in TC-1A-3.
  - 2026-11-12 (docs sync): §3 D3 now records the shipped grid (`@container` + 2 columns at
    `text-base`, no 4-up step) instead of the planned `@2xl:grid-cols-4`; §5 marks its
    "CapeWise today" column as the 2026-11-11 pre-fix state so the 5% schedules read as the
    corrected defect, not current behaviour. Numbers audited against the branch, not re-run.
-->

# Plan — Map Drawer Visual Defects + s13quat Statutory Truth Fix

> **Status:** IMPLEMENTED on `fix/map-drawer-visual-s13quat` (2026-11-12).
> **Branch:** `fix/map-drawer-visual-s13quat`, cut from `origin/master`, rebased before push.
> **Trunk check:** `git rev-parse --abbrev-ref origin/HEAD` at run time (a `main` branch also exists —
> do not assume the rename completed).

---

## 1. Decisions already fixed by the user interview

| # | Decision |
|---|---|
| 1 | Land on a fresh `fix/*` branch from trunk in the current checkout (not u1/u2/u3 worktrees, not `main`) |
| 2 | Loading pill: relocate below the search strip **and** prune stale entries |
| 3 | Tab strip: icons + short labels, share the width, ellipsis + `title` tooltips |
| 4 | KPI grid: container-query grid + `whitespace-nowrap tabular-nums` values |
| 5 | Money: whole-Rand, consolidate on the shared formatter |
| 6 | Scroll architecture: single scroll owner + `scroll-padding-top` |
| 7 | 13quat classification: full radiogroup semantics |
| 8 | Contradictory statute numbers: research and correct (see §5) |
| 9 | Verification: full gates + browser pass at 1440/1024/390, light **and** dark |
| 10 | Statute + visual fixes in the **same branch** (user-override, see RISK-1) |
| 11 | R199 checkout: required acknowledgement checkbox |
| 12 | Mobile tabs: 5 compact tabs, delete the `MOBILE_VISIBLE_TABS` dropdown branch |
| 13 | Load progress: `aria-live` polite announcement |

---

## 2. Defects already fixed at HEAD (no action — screenshots predate the code)

| Reported defect | Reality at HEAD |
|---|---|
| `EPSG:4326 (WSG84)` | `ViewportStatusBar.tsx:110` reads `WGS84` correctly |
| Tab strip clips with no scroll affordance | `DrawerTabBar.tsx:153` has `overflow-x-auto` since `71b0213d` |

Both are verified by source at `8d4d089`; the deployed build the screenshots came from is older. No edit
is planned for either, and no commit is claimed for them.

---

## 3. Visual defects to fix (each target carries file:line evidence)

### D1 — Loading pill covers the map search bar

- **Cause:** `MapCanvas.tsx:329` renders the pill at `z-[var(--z-tool-strip,30)]` — the same z-index as
  `MapSearchZone.tsx:80` — and paints later in DOM order, so it straddles the search label. It is
  `pointer-events-none` (undismissable); `statusByLayer` (`MapCanvas.tsx:281-301`) is never pruned
  against `activeLayers`, so the count inflates; aborted (`useVectorLayer.ts:484-487`) and deactivated
  (`:568-578`) layers never emit a terminal `loading:false`, which is why it sticks.
- **Fix:**
  1. `MapCanvas.tsx:329` — `top-3` → `top-16` (the convention already used by the sibling pills at
     `:387`/`:399`).
  2. Prune `statusByLayer` entries whose id is no longer in `activeLayers`.
  3. `useVectorLayer.ts` — emit terminal `loading:false` on `AbortError` and on unmount/deactivate.
  4. Add an `aria-live="polite"` region announcing load start and completion (decision 13).
- **Note:** the 10s watchdog error banner (`MapCanvas.tsx:347-380`) reuses the same slot — relocated in
  step 1, so it inherits the fix.

### D2 — Tab strip: 5 tabs can never fit, no affordance

- **Cause:** `DrawerTabBar.tsx:51-57` registry labels are long; `:128` uses `shrink-0` with
  `max-w-[140px]` truncation at `:135`; ≈950px of tabs in a 320–576px drawer; `scrollbar-none` at `:153`
  is an **undefined class** in the Tailwind v4 config (no fade/snap affordance exists).
- **Fix:**
  1. `CANONICAL_DRAWER_TABS` (`:51-57`) — add a `short` label and a lucide icon per tab.
  2. `:128` — `shrink-0` → `flex-1 min-w-0`; label cap → ellipsis with the existing `title`.
  3. `:153` — delete `scrollbar-none` (dead class).
  4. `:80`, `:101-104`, `:161-193` — delete the `MOBILE_VISIBLE_TABS` branch and overflow dropdown
     (decision 12).

### D3 — KPI cards cramped, values break mid-number

- **Cause:** `UdzTaxSimulatorStudio.tsx:551` uses `sm:grid-cols-4`, a **viewport** query, inside a
  ~336px drawer (4 × ~75px cards). Value `<p>`s (`:557`, `:570`, `:583`, `:596`) lack
  `whitespace-nowrap`/`tabular-nums`, so `R 2 047` breaks. Local `formatZar` (`:161-167`) duplicates the
  shared `src/utils/formatters.ts:33-53`.
- **Fix (as shipped):**
  1. `:551` — container query (`@container` + `grid-cols-2`) so the grid reads the drawer's real
     width, not the window's; values at `text-base`. The draft planned
     `@md:grid-cols-2 @2xl:grid-cols-4`; the browser pass shipped two columns with no 4-up step.
  2. Value paragraphs — `whitespace-nowrap tabular-nums`, drop the `sm:text-xl` step-up.
  3. Delete the local `formatZar`, call the shared formatter (decision 5, whole-Rand).

### D4 — "Present Value (NPV)…" sentence floats outside the grid

- **Cause:** `UdzTaxSimulatorStudio.tsx:544-546` renders inside the Discount Rate **input** card
  (`:522-547`), a sibling of the KPI grid — not inside the NPV card (`:591-602`).
- **Fix:** move the sentence into the NPV card, between value and sublabel.

### D5 — 13quat card description overflows its border

- **Cause:** `UdzTaxSimulatorStudio.tsx:274` uses `sm:grid-cols-3` (viewport query) in a ~90–130px
  column; `:293` has no clamp; the header row `:284` has no `flex-wrap`/`min-w-0`, and Card 1 carries the
  longest description.
- **Fix:** `min-w-0` + `flex-wrap` on the header rows (`:284`, `:307`, `:330`); `line-clamp-3` on the
  descriptions (`:293`, `:316`, `:339`); the same container query as D3 where applicable.

### D6 — Clipped statutory notice / nested duplicate scroll containers

- **Cause:** `DrawerShell.tsx:136` renders the scroll container, then `RightDetailDrawer.tsx:784` passes
  its own identical `overflow-y-auto p-4` div as children — duplicate scroll containers + double 16px
  padding (≈32px of stolen content width, a contributor to D3), with no `scroll-padding-top`, so the
  notice at `UdzTaxSimulatorStudio.tsx:249-251` straddles the viewport edge.
- **Fix:** delete the inner `overflow-y-auto`/`p-4` at `RightDetailDrawer.tsx:784`; `DrawerShell.tsx:136`
  becomes the single scroll owner; add `scroll-padding-top` (decision 6).

### D7 — Single-select cards with no radio semantics

- **Cause:** `UdzTaxSimulatorStudio.tsx:125` is one exclusive `projectType` state, but the cards are
  plain `<button>` with no `role`, no `aria-checked`, no arrow-key handling; selected state is
  colour/ring only, and the selected border lacks a dark-mode variant.
- **Fix:** `role="radiogroup"` wrapper + `role="radio"` cards with `aria-checked`, arrow-key navigation,
  a non-colour check (icon), and a dark-mode border variant (decision 7). Same treatment for the
  acquisition-mode row (`:352-398`).

### D8 — "Overview MAP 220x188" debug text in product UI

- **Cause:** `OverviewMiniMap.tsx:238-242` renders raw `{size.width}x{size.height}` next to the
  `Overview Map` label; `size` state (`:80`) must stay because the resize handle (`:159-182`, `:221-229`)
  and the `style` at `:215-217` depend on it.
- **Fix:** delete the dimension span only.
- **Verify live:** `MapStatusZone.tsx:264-279` mounts it **bottom-right** (`hidden lg:block`), while the
  screenshot reads centre-left. The browser pass (decision 9) resolves this before we call it fixed.

### D9 — No acknowledgement before the R199 payment

- **Cause:** no consent checkbox exists in `UdzTaxSimulatorStudio` or
  `CommercialSnapshotCheckoutModal`; the "indicative boundaries / not tax advice" caveats are display-only.
- **Fix:** required acknowledgement checkbox in `CommercialSnapshotCheckoutModal`, gating payment
  (decision 11).

---

## 4. Banked finding: the WGS84 and scroll-affordance "defects" are closed

See §2. Nothing in §3 touches them.

---

## 5. s13quat statutory correction (decision 8 + 10)

**Research verdict (sourced):** the law is **20% in year 1 + 8% in each of the 10 succeeding years
= 100% over 11 years** — s13quat(3)(a). Before this branch, CapeWise's code implemented
**20% + 5% × 16 (17 years)**, which exists nowhere in the Act. The correct schedule survives only in
`docs/competitive/competitive-evidence.md:92`.

> **Post-implementation note (2026-11-12):** the third column below records the **pre-fix state
> measured on 2026-11-11** and is kept as the defect record. The correction landed in commit
> `5f6e25eb` (engine `ebc99b4c`), so the current schedules are the statutory ones in the middle
> column. Do not read the right-hand numbers as current behaviour.

| Case | Statutory schedule (sourced) | CapeWise before the fix (2026-11-11) | Correct? |
|---|---|---|---|
| New building erection (UDZ) | 20% + 8% × 10 = 100% over 11 yrs | 20% + 5% × 16 = 100% over 17 yrs | **WAS WRONG — now statutory** |
| Improvement / refurbishment (UDZ) | 20% × 5 yrs (s13quat(3)(b)) | 20% × 5 yrs | correct, unchanged |
| Low-cost residential (UDZ) | 25% + 13% × 5 + 10% yr 7 = 7 yrs | 25% + 5% × 15 = 16 yrs | **WAS WRONG — now statutory** |

**Citations:** Income Tax Act 58 of 1962 s13quat(3)(a)/(b)/(3A) (amendments through the 2026 Amendment
Acts); SARS "How to work out what to claim" (updated 17/06/2026); SARS IT12 UDZ Guide (Issue 10);
Forvis Mazars UDZ insight (27 Mar 2025).

**Files to correct (not just the card text — the math):**

| File | Change |
|---|---|
| `src/data/coctUdzBoundaries.ts:152-164` | new erection 8%/10 yrs; low-cost 13%×5 + 10%/y7 |
| `src/services/tax/UdzTaxService.ts:221-233` | same schedules in the calculator |
| `src/components/tax/UdzTaxSimulatorStudio.tsx:294/317/340` | card copy + badges ("11 Years", "7 Years") |
| `scripts/test-udz-tax.ts:132-149` | **rewrite assertions that currently enforce the wrong rates** |
| `src/agent-core/planner/deterministicPlanner.ts:192`, `src/agent-core/tools/taxUdzSimulator.ts:85` | verify routing picks up corrected service output |
| `src/data/` UDZ metadata note ("SARS Interpretation Note No. 68" — **unverified citation**) | replace with the IT12 guide / SARS page citation, or delete the claim |

**Existing correct text, left alone:** `DealsTab.tsx:414` (8% × 10) and the refurbishment card.
The dossier illustration (`src/services/dossierModel.ts:296-307`) uses the refurbishment path, which is
already correct.

---

## 6. Verification

1. `npx tsc --noEmit`
2. `npx eslint "src/" --quiet`
3. `npm run test:quality` (plus the UDZ script tests after §5 rewrites)
4. `npm run security:scan`, `security:gate`, `compliance:check`, `docs:links`, `governance:gate`
5. Browser pass at **1440 (drawer at 30%), 1024, 390**, **light and dark**, capturing the drawer: tabs,
   KPI grid, 13quat cards, statutory notice, reload pill, mini-map.
6. Completion protocol: `docs-writer` agent dispatch + one completion note in `.ai-memory/`.

---

## 7. Risk register

| ID | Risk | Disposition |
|---|---|---|
| RISK-1 | Mixing a statutory correctness change with visual fixes in one branch violates root AGENTS.md git workflow ("one branch per task, never mix unrelated work") | **Accepted by explicit user instruction** (decision 10); recorded here so the reviewer can see the deviation |
| RISK-2 | `scripts/test-udz-tax.ts` asserts the wrong rates → CI red until rewritten | In scope (§5); tests are rewritten before the service change is called done |
| RISK-3 | `UdzTaxSimulatorStudio` is mounted in three places (ValuationTab, PlanningPage, PropertyDetailPage); the browser pass covers the drawer only | Known gap — user declined sibling-mount verification. Planning/Property pages get the corrected schedule automatically; their **layout** is unverified |
| RISK-4 | Statutory corrections reach the paid R199 dossier and the agent tool | Container-query layout and corrected schedules are verified by gates; the dossier PDF path uses the already-correct refurbishment schedule |
| RISK-5 | Mini-map label position discrepancy (code: bottom-right; screenshot: centre-left) | Resolve in the browser pass before claiming D8 closed; the span deletion itself is position-independent |
| RISK-6 | Consolidated money formatter changes rendering in three mounts of the studio | Whole-Rand is SA dashboard convention and `UdzTaxService` already rounds to integers — no cents are lost anywhere |

## 8. Explicit non-goals

- No z-token redesign, no token migration, no change to the u1/u2/u3 worktrees.
- No new npm scripts. `npm test` does not exist and is not invented.
- No registration in `15-NEXT-WORK-QUEUE.md` or `13-TRACEABILITY-MATRIX.md` in this branch — the UDZ
  capability correction should be traced separately (flagged for the user after approval).
- No refactor of `MapCanvasStatusOverlay` beyond the four scoped changes in D1.
