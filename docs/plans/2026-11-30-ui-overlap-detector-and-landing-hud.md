<!--
FILE: docs/plans/2026-11-30-ui-overlap-detector-and-landing-hud.md
PURPOSE: Evidence-based plan for the three public-UI overlap findings from live-ux-baseline run 2026-11-30, plus the detector measurement bugs they exposed. Corrects the round-1 verdicts in docs/qa/UI_UX_TEST_FINDINGS.md.
LAST-VERIFIED: 2026-11-30 (runtime, Playwright 393x844 / 1920x1080 probes + baseline.jsonl)
STATUS: APPROVED FOR IMPLEMENTATION
RELATED: docs/qa/UI_UX_TEST_FINDINGS.md (round-1 verdicts to correct), kanban t_e138f251 / t_bd34e07c / t_09775e8f
-->

# Overlap Detector Accuracy + Landing HUD Occlusion — Plan

## 1. Intent & the why

Three public-route "UI overlaps" were logged as P1 in the round-1 audit. Runtime measurement shows **only one is a real defect**, and it is **worse than recorded** — the landing HUD also occludes the hero CTA at 1440×900, a common laptop size the detector missed entirely. Two others are measurement artifacts in the detector itself.

The user impact of the detector bugs is not cosmetic: the same detector drives the authenticated app-route audit (phase 2, ~35 routes). If it emits phantom overlaps from wrapping inline links and misses real occlusions, that audit is noise. **Fixing the detector is a prerequisite for phase 2, not a distraction.**

## 2. Measured reality (all VERIFIED; probes + `baseline.jsonl`)

### 2.1 Finding 1 — `/sign-in` password toggle: detector FALSE POSITIVE
```
INPUT   rect={x:793,y:556,w:334,h:50}  pos=static
BUTTON  rect={x:1083,y:565,w:32,h:32}  pos=absolute
```
The 32×32 toggle is 100% contained in the 334×50 input, but `SignInPage.tsx:288` gives the input `pr-12` (48px reserved) so text never runs under it. **Industry-standard reveal-toggle pattern, not a collision.**

### 2.2 Finding 2 — `/support` link pair: detector FALSE POSITIVE
```
/privacy link: display=inline, fragments=2  → union {16,441,319,40}
/verify  link: display=inline, fragments=1  → union {226,464,87,17}
```
The `/privacy` link (`SupportPage.tsx:147`) **wraps across two lines**. `getBoundingClientRect()` returns the *union* of all line fragments — a tall box that geometrically swallows the sibling `/verify` link on the lower line. `document.elementFromPoint` at the `/verify` centre returns the link itself (`centreHitIsSelf=true`): both links are clickable.

### 2.3 Finding 3 — Landing HUD vs hero CTA: REAL DEFECT, broader than recorded
`InteractionHUD.tsx:55` is `fixed inset-x-0 bottom-6 z-30`; its inner bar (`:98`) is `pointer-events-auto`. `HeroCopy.tsx:69` is `relative z-10`. z-30 beats z-10.

| Viewport | CTA rect (y) | HUD bar rect (y) | CTA samples landing on CTA |
|---|---|---|---|
| 1920×1080 | 931–985 | 990–1056 | **6/6** ✅ (clears by 5px) |
| **1440×900** | 841–895 | 810–876 | **0/6** ❌ occluded |
| 1280×720 | 751–805 (below fold) | 630–696 | below fold |
| **768×1024** | 929–983 | 934–1000 | **0/6** ❌ occluded |
| 1024×768 / 390×844 / 360×800 | below fold | — | below fold |

The round-1 baseline flagged only 768×1024 because it compares interactive-element rects, and the occluding HUD *bar* is a non-interactive `<div>` — invisible to the detector. **1440×900 was a missed detection, only surfaced by `elementFromPoint` sampling.**

### 2.4 Detector bugs (VERIFIED by the same probes)
1. **Union-rect on wrapping inline content** — `getBoundingClientRect()` on a multi-line inline link returns a union box that ghosts overlaps. Causes Findings 1 & 2's false positives' *shape* (1 is containment, not union — see 2.4.2).
2. **No adornment exclusion** — an interactive control 100% contained inside a form field's padding region reads as a collision. Cause of Finding 1.
3. **No occlusion-layer detection** — a `pointer-events:auto` overlay covering an interactive element is invisible, because only interactive elements are collected. Cause of the missed 1440×900.

### 2.5 HISTORICAL (superseded — do not re-litigate)
- Round-1 verdicts in `docs/qa/UI_UX_TEST_FINDINGS.md` §3.1 marked all three as P1 product defects. Findings 1 & 2 are downgraded to detector artifacts; Finding 3 is confirmed P1 and widened to 1440×900.

## 3. Decisions

### Inherited (closed)
- **AGENTS.md → "Design System & Token Contract"**: design tokens only (`surface-*`, `primary-*`, `state-*`); no raw hex / `indigo-*` / `white` / `black` / `slate-*` / `zinc-*`. Any new classes in `InteractionHUD.tsx` must comply.
- **AGENTS.md → "File Documentation Headers"**: every source file created/edited carries the `FILE:` header.
- **AGENTS.md → "Quality gates"**: tsc / eslint / test:quality before push.
- **src/components/AGENTS.md → §1**: `surface-950` is sanctioned only inside `.public-editorial` (LPD-005) — `PublicLayout` root carries it, so landing-page work is compliant.
- **InteractionHUD.tsx:23 CHANGE NOTES**: the `<640px` hide already exists for this exact collision class. **Owner decision (this plan): extend that precedent to `<lg` (1024px).**

### Open decisions for the owner — ALL ANSWERED
| # | Decision | Answer |
|---|---|---|
| D-1 | Fix strategy for HUD/CTA collision | **A — hide "Take Flight" below `lg` (1024px)**, following the documented `sm` precedent |
| D-2 | Scope for this turn | **Detector first, then product fix** |
| D-3 | Write plan doc before implementing | **Yes**, compact |

## 4. Interfaces that must not change
- **`live-ux-baseline.spec.ts` output contract**: `Capture.overlappingPairs` stays `Array<{a: string; b: string; frac: number}>` — same field names, same JSONL path, same file name. Only the *measurement geometry* inside the probe changes. Downstream consumers (`docs/qa/UI_UX_TEST_FINDINGS.md`, kanban tasks) keep parsing the same shape.
- **`InteractionHUDProps`**: no prop additions or signature changes. The fix is CSS-only (Tailwind responsive visibility).
- **Landing routes & hero copy**: no route or copy changes; `HeroCopy.tsx` is NOT edited.
- **`frontend-responsive.spec.ts` / `frontend-primitives.spec.ts` / `map-webgl-startup.spec.ts`**: already green (36/36, 16/16, 2/2) — must remain green; detector changes live in `live-ux-baseline.spec.ts` only.

## 4b. S1 RESULT + S2 SCOPE CORRECTION (evidence, 2026-11-30 after re-run)

**S1 detector fix — VERIFIED, 56 captures:**

| Route | Before | After |
|---|---|---|
| `/sign-in` | 7/7 viewports flagged | **0** ✅ |
| `/support` | 6/7 viewports flagged | **0** ✅ |
| `/` @ 1920×1080 | sr-only skip-link phantom frac=1 | **0** ✅ (new exclusion, see below) |
| `/` @ 1440×900 | **0 (missed)** | **1 — occluded** ✅ new detection |
| `/` @ 768×1024 | 1 pair | **3 pairs** ✅ both CTAs occluded |
| `/sign-up`, `/register-tenant`, `/sources`, `/verify`, `/privacy` | 0 | 0 (no regression) |

A **fourth** detector bug surfaced during S1 verification: `sr-only` elements (`clip-path: inset(50%)`, `A11yManager.tsx:67`) have a non-zero box because `min-h-[44px]` overrides `height`, so size alone cannot detect them — measured `34×44` while painting zero pixels. Fixed via a `clip-path`/`clip` check in the visibility filter. Size-based heuristics were explicitly rejected as the signal.

**S2 scope correction — Option A as approved is INSUFFICIENT.** The approved fix (hide the "Take Flight" button below `lg`) does not resolve the defect. Measured occluders are the **HUD bar itself**, not the button:

- `/` @ 1440×900 → occluder = `"Table Bay Macro OrbitEPSG:4326·18.4241° …"` = the HUD bar's act-label + coordinate block (`InteractionHUD.tsx:101-117`).
- `/` @ 768×1024 → both `"Search a parcel on the live map"` (frac=1) and `"Data Catalog & Provenance"` (frac=1) are covered by that same bar.

The bar is `pointer-events-auto` (`InteractionHUD.tsx:98`) inside a `pointer-events-none fixed inset-x-0 bottom-6 z-30` wrapper (`:55`), and the hero CTAs are `relative z-10` (`HeroCopy.tsx:69`) — so the bar wins at both viewports regardless of the button. **Hiding only the button leaves 3 of 4 real pairs flagged.**

**Revised S2 (requires owner approval — broader functional change than Option A):** hide the **entire** `InteractionHUD` below `lg` — one class on `InteractionHUD.tsx:55` (`hidden lg:flex`). Removes act label, EPSG/zoom telemetry, progress bar and free-flight entry from <1024px; makes both hero CTAs clickable there. Alternative B (lift the HUD clear of the CTA band) preserves telemetry but couples hero and HUD layout.

## 5. Files touched

| File | Stage | Change |
|---|---|---|
| `e2e-verification/live-ux-baseline.spec.ts` | S1 | probe: fragment boxes, adornment exclusion, occlusion sampling |
| `src/components/landing/cinematic/InteractionHUD.tsx` | S2 | hide "Take Flight" `hidden lg:inline-flex`; CHANGE NOTES entry |
| `docs/qa/UI_UX_TEST_FINDINGS.md` | S3 | correct §3.1 verdicts; add detector-bug section |
| `.ai-memory/2026-11-30T181050+0200-terminal-ui-ux-test-findings.md` | S3 | completion note |
| kanban `t_e138f251`, `t_bd34e07c`, `t_09775e8f` | S3 | disposition comments |

## 6. Performance constraints
- The occlusion sampling adds at most a few `elementFromPoint` calls per interactive element. Baseline run was 4.6m for 56 captures; expect no material change. **Measurement:** compare run wall-clock before/after; flag if it grows >10%.

## 7. Security & tenancy constraints
None. Public routes, no auth, no tenant data, no server calls. No change to any fail-closed gate.

## 8. Test strategy & acceptance gates

**G1 — Detector correctness (probe-based, run manually before the suite):**
- A wrapping inline link produces fragment-level rects, not a union ghost.
- A form-field adornment contained within the field's padding is excluded.
- The HUD bar covering an interactive element is reported as an overlap pair.

**G2 — Suite green (must not regress):**
```bash
npx playwright test e2e-verification/frontend-responsive.spec.ts --project=chromium-desktop   # expect 36/36
npx playwright test e2e-verification/frontend-primitives.spec.ts --project=chromium-desktop   # expect 16/16
npx playwright test e2e-verification/map-webgl-startup.spec.ts --project=chromium-desktop     # expect 2/2
```

**G3 — Baseline re-run (the proof this plan worked):**
```bash
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/live-ux-baseline.spec.ts --project=chromium-desktop -g "public routes"
```
Accept when, reading the regenerated `baseline.jsonl`:
- `/sign-in` — **no** overlapping pairs (was 7/7 viewports flagged)
- `/support` — **no** overlapping pairs (was 6/7 viewports flagged)
- `/` — **no** overlapping pairs at 1440×900 **and** 768×1024 (was 768×1024 only)
- `/sign-up`, `/register-tenant`, `/sources`, `/verify`, `/privacy` — still no pairs
- No new pair appears on any route (regression check)

**G4 — Gates:** `npx tsc --noEmit` (expect exactly the 4 pre-existing baseline errors, zero new); `npx eslint` on every touched file (exit 0).

**G5 — Old guards still hold:** the public-route reflow suite (`frontend-responsive.spec.ts` public block, 15 tests) still passes — the detector change must not touch it.

## 9. Rollout
- **S1** detector fix → G4 lint/tsc → G2 suites still green → re-run baseline → confirm G3 partial (false positives cleared)
- **S2** HUD fix → G4 → G2 → re-run baseline → confirm landing pair cleared at both viewports (G3 complete)
- **S3** docs + kanban dispositions + completion note

Rollback per stage: both stages are single-file CSS/JS edits with no persistence or route contract — `git checkout` of the affected file restores the prior state.

## 10. Explicit non-goals
- Do **not** "fix" the `/sign-in` input/toggle interaction — it is correct.
- Do **not** relax the 40% overlap threshold; only its measurement geometry changes.
- Do **not** edit `HeroCopy.tsx` or hero markup.
- Do **not** run the authenticated baseline in this turn — it follows phase 2 once these fixes land.
- Do **not** modify `frontend-responsive.spec.ts` / `frontend-primitives.spec.ts` / `map-webgl-startup.spec.ts` further; they are green.
- Do **not** convert `/support`'s inline links to block-level markup to appease the detector — the defect was the measurement, not the markup.

## 11. Appendix — commands
```bash
# Full verification sequence for this plan
cd /home/mr/Desktop/capewise
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3000/api/health   # expect 200
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/frontend-responsive.spec.ts --project=chromium-desktop --reporter=list
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/frontend-primitives.spec.ts --project=chromium-desktop --reporter=list
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/map-webgl-startup.spec.ts --project=chromium-desktop --reporter=list
PLAYWRIGHT_BASE_URL=http://localhost:3000 npx playwright test e2e-verification/live-ux-baseline.spec.ts --project=chromium-desktop -g "public routes"
npx tsc --noEmit
npx eslint e2e-verification/live-ux-baseline.spec.ts src/components/landing/cinematic/InteractionHUD.tsx --quiet
```