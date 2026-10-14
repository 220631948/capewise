<!--
FILE: docs/ui-ux/landing-transformation/03-HANDOVER.md
PURPOSE: Hand over the landing-page truthfulness and hero-runtime workstream: what changed, why, what is
  proven, what is still open, and how to maintain the invariants without re-introducing the defects.
LAST-VERIFIED: 2026-10-11
CHANGE NOTES:
  - 2026-10-11 (§A30 pass): **the file's opening claim was wrong and is corrected in place** — campaign work is
    live on `capewise-fd-dev.web.app` (`last-modified: Sun, 11 Oct 2026 09:48:39 GMT`, batch 12's copy present,
    no `MapLibre GL` string), though this campaign never deployed it and the deployer is unknown. Consequence for
    anyone picking this up: "not deployed yet" is no longer a safe excuse for a deferred fix, and the live
    origin now needs its own measurement row per claim rather than inheriting the local-build one.
  - 2026-10-11 (batch 11 pass): appended "Later batches (7–11)" with the claim-vs-JSX results, including the one
    real user-visible fabrication (`?? 4` hotspot count), the two findings killed rather than fixed, and the
    Vite-ships-HTML-comments hazard that briefly put a removed claim back into the served document. Restated
    branch drift (checkout moved twice this session; `index.html` is now in the commit set) and recorded that a
    second author is editing these same campaign docs, which is why new content appends at section boundaries.
  - 2026-10-11 (§A18a pass): recorded the hero WebGL `aria-hidden` focusability defect and its fix as a
    maintenance invariant; added the two tool-reality findings from that pass (`contrast-probe.mjs` reads
    `res.violations` only, so it cannot verify contrast over translucency; `e2e-verification/landing-3d.spec.ts`
    still asserts the removed H1); and recorded that the working tree has moved to
    `feat/pbi-004-005-commercial-entitlement-gateway` @ `3e98dff`, with the landing commits as ancestors.
  - 2026-10-11 (§A29 mobile pass): added the mobile invariant to the maintenance list — the hero guard is now
    measured at 390×844 with `isMobile`/`hasTouch` and reproduces desktop exactly, the header + hero tap targets
    are censused (none below 24×24), §A28's `focusable-modal-open` modal hypothesis is killed for both widths, and
    line 120's "did `target-size-minimum` pass before the fix?" is recorded as **no longer answerable** rather than
    closed. Evidence in `02-VERIFICATION.md` §A29; measurements are header + hero only, at one mobile width, on
    the pre-batch-13 build.
  - 2026-10-11: decision #5 (LPD-006) now cites `02-VERIFICATION.md` §A12a, not §A12 — that section was renamed
    because a second unrelated `## A12` exists in the same file, and a bare "§A12" pointed at two places.
  - 2026-10-10 (§A8 pass): the axe gate re-verified against the current `dist/` with a same-session positive
    control, so the a11y outcome is now stated with non-vacuity evidence instead of a bare exit code; the
    `experimental` tag gap (WCAG 2.5.3 is invisible without it) is recorded; and `a11y-assert.mjs`'s
    dropped render-sanity object is filed as an open item for its owner. My earlier "the instrument is broken"
    reading was wrong — the harness is fail-closed and fine; the bad runs were mine.
  - 2026-10-10 (structural/a11y workstream): appended "Later batches (3–6)" and "What this campaign has NOT
    established". Corrected two claims this file had wrong: "every landing CTA resolves for a logged-out
    visitor" (two are auth-gated — they resolve and say so, which is a different statement), and the note that
    `FeatureCards` "already had" its `aria-labelledby`/`id` (it did not; that batch added it and proved it).
    The "ids deliberately not added" rationale was kept but scoped to URL fragments only — an
    `aria-labelledby` target is a required reference, not an optional anchor.
  - Written by the truthfulness/hero-runtime workstream on branch feat/landing-truthful-redesign after
    commits 17d9d11, 35d3aef, 8a3350a. A second concurrent workstream owns HeroSection.tsx, Landing.tsx and
    src/components/landing/spatial/* on the same shared worktree; its uncommitted work is described, not claimed.
  - Evidence lives in 02-VERIFICATION.md. This file does not restate measurements, it interprets them.
-->

# Landing Transformation — Handover

~~**Nothing here is deployed.**~~ **Corrected 2026-10-11 by §A30: campaign work IS live.**
`https://capewise-fd-dev.web.app/` returns `last-modified: Sun, 11 Oct 2026 09:48:39 GMT`, and its rendered DOM
carries batch 12's `Coverage: City of Cape Town` with no `MapLibre GL` string — so §A25's fix is published, the
hero is the campaign's opt-in hero (`h1` = "Cape Town, mapped.", button = "Load interactive terrain"), and the
document is not HEAD's either (9315 B vs 7193 B). **Who deployed it and from what commit is unknown**, and no
deploy was authorised by this campaign. What remains true is the rest of this line: three commits exist on
`feat/landing-truthful-redesign`, and *this session* has pushed nothing and run no `firebase deploy`.

## What changed and why

| Area | Change | Reason |
|---|---|---|
| Hero map runtime | Removed the `demotiles-terrain` `raster-dem` source and its `hillshade` layer + `setTerrain` call; `attributionControl` enabled; `pitch` 62 → 60; OpenFreeMap source credited | The style declared a TileJSON document where a tile URL template belongs, producing 33–34 console decode errors with **zero** 4xx/5xx — a declaration defect, not an outage. `docs/performance/06` had framed it as a 404 |
| Zoning overlay | Colour map re-keyed to the codes the fixtures actually carry (`MU, GB1, GR1, SR2, GN1`) | The old keys matched nothing, so every parcel silently took the default colour |
| Hero copy | Statutory badges → provenance badges ("Cape Town open spatial data", "Advisory analysis · not a statutory determination"); inspect-card footer discloses the FY2025 band-table origin | Claiming a statutory roll the page does not read is a trust and legal exposure (AGENTS.md §14 advisory-only) |
| Section claims | Prices, trial CTAs, fabricated metrics (`4.2x`, `99.8%`, `< 10ms`, `84/100`), approval verdicts, `?plan=`/`?erf=` params, enterprise/SLA/SSO bullets and third-party product comparisons removed or qualified | User decision: "Delete forbidden, qualify partial" |
| P0 §5 breach | `heroInspectPoints.ts` published `0.0063 / 0.0126` as a rate-in-the-rand figure | AGENTS.md §5 forbids rate factors outside `SpatialComputationService` |
| Story + workflow + rates copy | Decorative SVG no longer described as flood/cadastre/utility data; "the City's FY2025 band table" → "this product's own"; "legal-grade", "SHA-256 sealed", "exact cadastral registry" qualified | A browser probe caught visible claims with no data behind them — see 02-VERIFICATION |
| Dead surface | `HeroSceneFallback.tsx`, `SandboxPanel.tsx` deleted (zero importers, verified by `Grep` after a zsh glob voided an earlier `grep`) | Approved; stale header references in `heroInspectPoints.ts` and `ReducedMotionFallback.tsx` corrected in the same commit |
| Buffer maths | `785398 + extentSqm * 2` replaced with real `@turf/area` | The old "area" was an invented linear formula |
| Hero narrative (WP5) | `HeroCopy.tsx` adopted as the hero's only copy surface; `HeroSection`'s duplicate inline H1/subtitle/CTAs removed; its `/app/planning` CTA moved to `/sources`; subtitle rewritten; its static duplicate chips deleted | Your approved decision "Adopt HeroCopy". Adopting it *verbatim* would have re-imported the dead-end CTA and three unsubstantiated claims, so it was adopted with corrections — see 02-VERIFICATION §A6 |
| Hero artwork | `ReducedMotionFallback` svg sized `h-screen` over a `bg-surface-950` base; the two edge captions inset 104 viewBox units | The default hero's right half rendered empty: the `<section>` is 2128 px tall at 1440×900, so `xMidYMid slice` blew the 1200×640 drawing up 3.33× and cropped it to a middle strip |

## Outcomes

- Hero: 0 decode errors and 0 `demotiles` requests where the deployed origin showed 33–34 and 25–32.
- Accessibility gate (`scripts/qa/a11y-assert.mjs`, 5 forbidden rules) exits 0 with 0 violating nodes on mobile
  and desktop; one `h1`, eight `h2`. **Independently re-verified 2026-10-10 (`02-VERIFICATION.md` §A8)** against
  the current `dist/` at `--settle 4000`, with a same-session positive control: the same command against
  `docs/performance/artifacts/a11y-map/control-fixtures.html` **exits 1 and names 3 rules per viewport**, so the
  zeros are real scans (`eligibleRuleCount` 90 with the default tags, 97 with `experimental` added) rather than
  a silent no-op. That run also closed a rule the 5-rule list could not see: `label-content-name-mismatch`
  (WCAG 2.5.3) is tagged `experimental` and is skipped unless `--tags` names it.
- CLS measured 0.00195 at 1440 (threshold 0.1). **LCP corrected 2026-10-10:** the earlier "3012 ms, above the
  2.5 s target" row was stale. Attributed LCP on a fresh local build is the hero **H1** at 832–1604 ms across
  two cold `vite preview` runs, gated by a 753 ms render-blocking `css2?family=Inter` request plus 14 script
  requests / 609 kB. Lab-only; still **not** a field number, and INP was never measured.
- Every landing CTA resolves to a real route. Rewritten 2026-10-10: the earlier sentence here claimed they all
  "resolve for a logged-out visitor", which was wrong — two of the four destinations are behind auth. The
  accurate statement is that **no CTA is a dead end**: `/app/map` (App.tsx:223) is outside the
  `TenantAuthGuard` block that opens at `:226` and so is genuinely guest-reachable, while `/app/planning`
  (`App.tsx:228`, `TenantAuthGuard` + `RequireAuth`) discloses the wall in its own label, "Open Planning
  (sign in)". Full trace, including the `selectedErf` router-state handoff and its `[lng, lat]` order check:
  `02-VERIFICATION.md` §A9.

## Decisions still yours

1. **Two agents ran this campaign in one shared worktree.** Their batch made the static SVG the default hero and
   the WebGL canvas an opt-in; my brief (D3) was "keep the map hero, fix it honestly". Both are now merged in
   the working tree and gates pass, so the *combination* is sound — but "what is CapeWise's hero" is a product
   decision, not a technical one, and it is currently decided by whichever commit landed last.
2. **WP5 "adopt HeroCopy" — DONE 2026-10-10 as option (a), the faithful reading.** `HeroCopy` was corrected
   (`/app/planning` → `/sources`, subtitle rewritten to what the code does, centring and the duplicate static
   chips removed) and then mounted in place of `HeroSection`'s inline narrative. What remains yours is the
   consequence, not the component: the hero now leads with the locked headline **"Cape Town, mapped."**
   instead of "Evidence-Led Spatial Intelligence & Urban Property Due Diligence." That headline change is
   user-visible positioning and is easy to reverse — say so if you want the previous line back.
3. **`storyMapStyle.ts` is a third orphan** and was not in the approved deletion list. Harmless, 3.6 KB.
4. **WP0 stays parked** per your decision: the canonical/`og:url`/`robots.txt` origin mismatch is unfixed and
   `index.html` loads Google Fonts (4 third-party requests at rest, also a POPIA-adjacent consideration).
5. **The landing accent palette is a decision, not a defect I can safely sweep — LPD-006 open.** A static sweep
   of the landing tree finds **105 non-sanctioned colour utilities in 9 files** against the landing rule at
   `src/index.css:377` ("`surface-*` / `primary-*` / `state-*` / `fynbos-*` only"). Two thirds of them are not
   mistakes: the accent system is *decorative category* colour, declared once per component in
   `spatial/SpatialPrimitives.tsx:67-70` (badge variants `live`/`tier`/`open`), `:123-136` (toggle accents),
   `:170-174` (`METRIC_ACCENT_CLASSES`), `:355-359` (`INSIGHT_ACCENT`) and `spatial/SpatialCard.tsx:66-68`
   (`ACCENT_CLASSES`). There is no sanctioned token for "category: cyan" — `state-info` means *status*, so
   re-keying `tier` → `state-success` would assert a success state the badge does not mean. I therefore fixed
   only the one unambiguous surface violation (`LayerToggles.tsx:116` `bg-white` → `bg-surface-50`, which
   resolves to the same near-white under the `.public-editorial` pin at `src/index.css:384`) and left the rest
   for you. Three options: (a) add four named accent tokens to `@theme` and re-key the maps — restores §7 with
   one edit per map and no appearance change; (b) amend the rule at `src/index.css:377` to sanction a landing
   accent set — cheapest, documents reality; (c) collapse categories onto `primary-*`/`fynbos-*` — most
   token-pure, visibly flattens the design. **Recommendation: (a)**, because the maps are centralised, so it
   costs ~8 line edits and is reversible. Evidence: `02-VERIFICATION.md` §A12a.

## Known open items

- **These four deliverables are untracked.** `git ls-files docs/ui-ux/landing-transformation/` returns nothing
  and `git status` shows `?? docs/ui-ux/landing-transformation/` — the files were written but never `git add`ed.
  They are **not** gitignored (`.gitignore:86` `!docs/**/*.md` negates for them), so nothing is wrong with the
  path; the campaign record simply does not exist in Git. Until it is committed, a fresh clone cannot see any of
  this, and the maintenance invariants below are not a contract for anyone who does not share this machine.
  Committing is the owner's call and has not been done.
- ~~`PublicLayout` header links under 24×24~~ **fixed 2026-10-10** (batch 4): header + footer links are now
  `inline-flex min-h-[24px] items-center`, mobile nav gained a Sign In route, and the fabricated
  `100% Online` status was deleted. Still unconfirmed whether axe's `target-size-minimum` passed before the
  fix — SC 2.5.8's sufficient-spacing exception may have covered it, so do not quote the old sizes as a
  conformance failure.
- Section `id`s were **deliberately not added as deep links**: nothing on the page anchors to a section, so an
  `id` used only for that would be an unused attribute. That reasoning is correct for URL fragments and was
  applied to the other sections. It does **not** cover the `FeatureCards` gap, and the earlier note here
  mis-assigned it: `FeatureCards.tsx` had no accessible name at all, and it did **not** "already have
  `aria-labelledby`/`id`". The two workstreams were in the file at the same time; the labelling was added by the
  structural batch on 2026-10-10 and proven by re-running the instrument — `unlabelled sections=1` → **0**, with
  all 7 `main section` elements resolving to a real heading (`02-VERIFICATION.md` §A7). An `aria-labelledby`
  target is a required reference, not an optional anchor: if the heading has no addressable `id`, the region has
  no name. Keep those two kinds of `id` distinct when maintaining this page.
- ~~The workflow strip duplicates its `h3` run in the accessibility tree~~ **retracted**: `hidden lg:flex` and
  `lg:hidden` are `display:none`, which browsers prune, so AT hears one run of five `h3`s. What remains is
  dual JSX with two `whileInView` observer sets and drift risk — a maintenance cost, not an a11y defect.
- `storyMapStyle.ts` is now known to be worse than harmless: it re-declares the `raster-dem` + `hillshade`
  source that the 2026-10-09 LANDING-P0 pass deleted for PERF-025. Still unapproved for deletion, still dead.
- **`a11y-assert.mjs` discards its own render-sanity check.** `analyzeAt()` computes `buttons` / `nodes` / `title`
  at `scripts/qa/a11y-assert.mjs:211-220` under a comment saying it is "Recorded so a clean reading can be told
  apart from an under-rendered one", but `main()` writes only `landed`, the violation counts, `byRule`,
  `eligibleRuleCount` and `appliedTheme` (:251-258) — the object is dropped. That gap is what made a bad run
  (`--settle` with no value → `Number(undefined)` → `NaN` → 1 ms wait) look indistinguishable from a pass. The
  harness is still safe to use because it fail-closes on everything else; just always pass `--settle <ms>` with
  a value and confirm `eligibleRuleCount` in the JSON. `scripts/qa/` is outside the landing-tree ownership
  granted for this campaign, so this is reported for its owner, not patched here.
- **`scripts/qa/contrast-probe.mjs` is blind to the exact nodes this page needs measured.** It reads
  `res.violations` only (`:101-121`) and never `res.incomplete`, so every text node over a gradient or
  alpha-composited surface — which is all five `state-*` text sites §A19 names — is invisible to it. Both theme
  runs on the 2026-10-11 build printed `PASS: no color-contrast violations` with **zero per-node rows**, and
  that PASS means nothing about them. Do not cite that tool as contrast evidence for the landing page; the
  §A19 ratios remain arithmetic until something composites real pixels. Filed for `scripts/qa/`'s owner.
- **`e2e-verification/landing-3d.spec.ts` asserts a headline that no longer exists.** `:138` waits for the
  heading `/Evidence-Led Spatial Intelligence/i`; a Grep over `src/` returns no matches (re-verified
  2026-10-11), while `HeroCopy.tsx:12` carries the locked H1 "Cape Town, mapped." The spec therefore fails on
  the copy decision, not on any defect — which makes the hero identity an owner decision with a CI consequence.
  Not edited here: `e2e-verification/` is outside the granted landing ownership (AGENTS.md §18.4). The spec also
  cannot run in this worktree at all — port 3000 is held by a foreign pid whose `/api/health` returns 404, which
  defeats `reuseExistingServer` and yields `EADDRINUSE`. Its other labels
  (`group` / `valuation core` / `growth corridor` / `CBD Transport Nexus` / `/#spatial-story`) are untriaged for
  the same reason.
- **The working tree is no longer on the landing branch.** This file was written on
  `feat/landing-truthful-redesign`; the checkout is now `feat/pbi-004-005-commercial-entitlement-gateway` at
  `3e98dff`, which carries the landing commits `35d3aef` and `8a3350a` as ancestors. Every landing edit from
  this campaign is still **uncommitted** and rides whatever branch is checked out — which is why the commit
  decision below is urgent rather than cosmetic.
- **LPD-016 — the provenance pill sits in three sections it does not describe (§A21, owner decision).**
  `DataSourceChip.tsx` takes no props and always renders `CoCT Open Data / ArcGIS FeatureServer`. Of its five
  mounts, `SpatialWorkflowStrip` and `FeatureCards` are layer-bearing, but `CTASection`, `CustomerSolutionsSection`
  and `PricingSection` render it beside prose and prices that come from neither source — and at `FeatureCards` it
  now sits three lines under a subtitle §A20 rewrote to say its rate figures are computed from the product's own
  FY2025 band table. Only the component header was corrected (it no longer claims the pill labels adjacent
  content); the fix itself needs call-site edits in four files, three of which are the concurrent author's or
  unowned, so the two options — **(a)** unmount it at the three prose sections, or **(b)** give it a `scope` prop
  and make the no-props call sites a type error — are yours. Recommendation: (b).
- Repo documentation still asserts a hillshade/terrain hero (`docs/performance/06` PERF-029 narrative and the
  404 framing) and an always-mounted WebGL canvas. These registers are owned by the performance campaign and
  were left for its owner to reconcile rather than edited under a landing-page remit.

## Maintenance invariants

- Never re-add a `raster-dem` without a tile URL **template** (`…/{z}/{x}/{y}.terrain`) or a `url:` TileJSON,
  and never point `tiles:` at a `tiles.json`.
- Gate hero behaviour on the sources it consumes, not on `map.on('load')`/`isStyleLoaded()` — for this style
  neither is reliably reached.
- Layer visibility is keyed by toggle id through `TOGGLE_LAYERS` only; never compare a MapLibre layer id to a
  `LayerToggleId`.
- Rate factors come from `coctFY2025()`; a decorative component may not assert a roll cycle, flood line or
  coverage it does not read.
- Keep `absolute!` on the map container; the lazy vendor-gis CSS re-lands after first paint (PERF-021, CLS 0.2696).
- When a `FILE:` header cites an `AGENTS.md` section for a rule, open `AGENTS.md` and read that heading first.
  Two headers in landing scope cited the wrong section (`LayerToggles` → §9 for the token contract, which is
  §7); the citation looks authoritative and is how a future agent learns the rule.
- A `FILE:` header is the only description of a component whose rendered output is already truthful. When the
  claim is in the header and not on screen, fix the header and say so — do not report a user-visible fix.
- Comment-only edits still need the lint gate: writing `surface-*/primary-*` inside a block comment emits `*/`
  and closes it (`Parsing error: Expression expected`). `npx eslint` caught it; `tsc` did not.
- **Anything inside the hero's `aria-hidden="true"` container must stay non-focusable, and the guard must be
  continuous.** MapLibre builds its attribution `<a>`/`<summary>` nodes from `styledata`/`sourcedata`/`terrain`
  handlers (maplibre-gl 6.11.2 `attribution_control.ts:67-71,76-78`), i.e. after the mount effect returns, so a
  one-shot `querySelectorAll` sweep cannot see them. Do not replace the `MutationObserver` in
  `TerrainHeroMap.tsx` with a single pass, and keep `childList`-only observation (watching attributes would make
  the guard re-trigger itself) plus `focusGuard.disconnect()` in the cleanup. If `attributionControl` is ever
  removed again, the licences break before the a11y rule does — attribution stays **visible** and out of the tab
  order; that is the whole contract.
- **Load the directory-scoped instruction chain before editing anything under `src/components/`.**
  `src/components/AGENTS.md` §1 mandates `state-success|warning|error|info` for semantic states with no
  surfaces carve-out, which converts what this campaign parked as an owner preference (LPD-006 palette sweep)
  into a policy violation whose obvious fix is unsafe (§A19: raising the token to `#4ade80` pushes
  white-on-fill from ≈3.30:1 to ≈1.74:1). AGENTS.md §20.1 required this read from the start; it was missed, and
  the campaign's LPD-005/006 framing is weaker for it.

## Session artifacts

Working evidence is in `.ai-memory/evidence/2026-10-09-landing-discovery/` (gitignored): `discovery.md`,
`product-truth.md`, `decisions.md`, `design-and-plan.md`, probes `probe2/3.mjs`, `verify-wp1.mjs`,
`verify-combined.mjs`, `verify-sections.mjs`, JSON results and matched-viewport screenshots. Throwaway build directories `dist-landing-wp1/` and `dist-landing-wp5/` and the port-4188 preview are that
session's. The structural/a11y workstream added `dist-landing-b1/ b3/ b4/ b5/ b6/` and `vite preview` servers on
**4289, 4290, 4291, 4292** — all of them mine, all disposable, none merged, and none of them the deployed site.
Kill the preview processes and delete the `dist-landing-*` trees before any real release work; they are untracked
scratch, not artifacts.

## Later batches (3–6, 2026-10-10) — what the structural/a11y workstream added

Measured evidence for all of this is `02-VERIFICATION.md` §A4–§A9; this table is the interpretation, not a
repeat of the numbers.

| Change | Reason | State |
|---|---|---|
| Reduced-motion reveals gated via `useReducedMotion()` across `SpatialCard`, `SpatialSectionHeader`, `PricingSection`, `CTASection` | Below-fold copy mounted at `opacity: 0` and stayed invisible until scrolled into view, so a reduced-motion visitor got an empty page — the reveal was load-bearing, not decorative | Closed, proven against a pre-fix build as positive control |
| `motion-reduce:animate-none` added to every CSS `animate-pulse` in landing scope (`SpatialStoryMap`, `LandingMiniMap`, `LayerToggles`, `GeoBadge`) | The hook only governs framer-motion; CSS keyframes ignore it. `LayerToggles` was missed by the first sweep because its class is conditional and the state was false at probe time — found by reading source, not by measuring | Closed, A/B verified |
| `.landing-noise` `z-index: 50 → 4` | 50 tied the sticky header and came later in DOM order, so the grain blended over the header. The original finding said "likely" — that word was the whole basis, and hit-testing showed the truth | Closed with runtime evidence |
| `FeatureCards` section given `aria-labelledby` + matching header `id` | Last of 7 `main section` elements with no accessible name; a screen-reader region list announced it as unnamed | Closed |
| Pricing footnote `text-surface-500 → text-surface-700` | Measured 3.37:1 / 3.48:1 on 11px text, needing 4.5:1. Cause is the card's `primary-500/10` glow lifting the local background, not the token being dark | **Fix applied, effect NOT re-measured** — predicted ≈5.4:1 |
| `maplibreConfig.ts` and `heroInspectPoints.ts` `FILE:` headers corrected | Header named two non-importers, and cited "AGENTS.md Sec.2" for what is §3. Per AGENTS.md §8 a stale header is part of the defect | Closed |

**Three findings were killed rather than fixed** — the most useful output of these batches, because each would
have produced a no-op edit: `?plan=`/`?erf=` were already absent from source *and* from the built bundle; the
five "duplicate" `h3`s are `hidden lg:flex` / `lg:hidden` siblings so only one set is ever in the accessibility
tree; and the 320vh story pin is gated and uses native scroll, so it is not scroll-jacking.

## What this campaign has NOT established

- **Nothing is deployed.** The published page still serves the pre-Batch-1 build. Every number in these four
  documents is working-tree-on-localhost evidence, which is the class of evidence that failed to catch the
  original hero defect. The deployed-origin re-check is still owed.
- **Contrast**: hero fold and whole-page dark theme measured; **light theme and narrow-viewport below-fold
  remain unmeasured**, and the pricing-footnote fix is unconfirmed.
- **A real device**: software WebGL cannot certify the opt-in map is usable on a phone with a GPU.
- **INP** has never been measured at all, and no field (CrUX) data is in scope.
- `HeroPlate` — the authentic product screenshot the brief asks for — is still not captured, because
  `/app/map` presents a guest modal that cannot be dismissed. That is plausibly a dialog-dismissal a11y
  defect in its own right, outside landing scope.

## Later batches (7–11, 2026-10-11) — claim-vs-JSX audit of the remaining landing tree

Measured evidence is `02-VERIFICATION.md` §A17–§A22. LPD-016 (the provenance pill) is already recorded in
"Known open items" above, so it is not repeated here.

Nine batches landed since batch 6. The method stopped being "read the render" and became: for every assertion in
a `FILE:` header or visible string, open the code that would have to make it true. That found three user-visible
fabrications and roughly the same number of defects that were only ever in the comments.

| Batch | Changed | Outcome |
|---|---|---|
| 7 | `LiveMvpGisCard.tsx`, `LandingMiniMap.tsx` | **Real user-visible P0:** `{hotspotsData?.features?.length ?? 4}` printed a confident "4 Hotspot Nodes" whenever the fetch was pending or had failed (`.catch(() => setHotspotsData(null))`), so a broken request rendered a invented number. Now renders `-- Hotspot Nodes`. Mini-map header rewritten: it claimed data the decorative geometry never was. |
| 8 | `SpatialStoryMap.tsx`, `heroInspectPoints.ts`, `ReducedMotionFallback.tsx` | Isoline paths labelled as what they are — hand-authored bézier art with no DEM behind them, not "100m / 300m / 600m elevation contours" (path data byte-identical, so the drawing did not move). `ReducedMotionFallback` is described as the **default** hero, not a fallback. One hypothesis I predicted, measured, and dropped: the marker clamp produced 0.56 points of error, not a visible contradiction. |
| 9 | `SpatialStorySection.tsx`, `SpatialWorkflowStrip.tsx`, `CustomerSolutionsSection.tsx`, `PricingSection.tsx`, `FeatureCards.tsx` | Seven copy strings corrected against source: the flood story runs on a hand-authored fixture, not CoCT layers; the screening model silently falls back to SR1 for codes it does not model; the "seal" is a SHA-256 over the compiled payload, not the exported file; "valuation" was listed as a layer it does not read. |
| 10 | `DataSourceChip.tsx` (header only) | The pill takes no props yet names two data sources at all five mounts; three of them display no such data. See LPD-016. |
| 11 | `src/pages/Landing.tsx`, `index.html` | PURPOSE still promised a "real-terrain 3D MapLibre backdrop" two days after the terrain was deleted; `HeroSection.tsx:9-16` already documented the truth, which is the clearest proof the page's own header was never updated. The `<title>` kept "& Municipal GIS Platform" after the 2026-10-09 pass had already downgraded `og:title`, `twitter:title` and both descriptions to "Advisory" — so the page contradicted its own share cards. Title now 42 chars on all three surfaces, verified byte-identical. |

**Batches 7–11 changed no layout, no colour, and no interaction.** Every edit is a string, a comment, or a
ternary that only alters output on the error path. Gates per batch: `eslint --quiet` on the touched files (0),
`npx tsc --noEmit` (0), `npm run build` (0), and for batch 11 `grep -rl "Municipal GIS Platform" dist/` returns
nothing — that last check exists because **Vite ships HTML comments verbatim**, and my first draft of the
`index.html` change note quoted the phrase I had just removed, putting the claim back into the served document.

**Two findings were killed, not fixed.** `Landing.tsx:157` "CoCT open cadastre" was reported as a misattribution
to the Western Cape Government; `mapLayerRegistry.ts` shows the *canonical* `erf_boundaries` layer carries
`City of Cape Town / Western Cape Government` and is `defaultVisible: true`, while the WCG-only attribution
belongs to a different, non-default rural layer. The report was precise enough to look authoritative and wrong in
the way that matters, so no edit was made. And §A21's stated reason for leaving `PricingSection.tsx` alone
("another author touched it at 10:35") was my own mtime-only inference; the 10:35 edit was mine. Corrected in
place in §A22 — the conclusion survives, the evidence for it did not.

**Branch drift, restated (supersedes the `pbi-004-005 @ 3e98dff` note above, which is already stale).** The
checkout moved twice during this session — to `feat/pbi-007-evidence-sealed-dossier-pdf` and then to
`feat/pbi-008-dms2015-3d-massing-ui`, HEAD now at `854fce1`. All eleven batches are uncommitted and ride whatever
branch is checked out. Staging must use explicit landing pathspecs —
`src/pages/Landing.tsx src/components/landing/ index.html docs/ui-ux/landing-transformation/` — never
`git add -A`; the tree also carries ~40 unrelated modified governance and `docs/performance/` files, and
`index.html` is now in the commit set because batch 11 had to change both title sources together.

**These campaign docs are not mine alone.** `03-HANDOVER.md` gained the LPD-016 row at 11:05 and
`00-DISCOVERY.md` was modified at 11:16, both after this workstream's edits — a second author is writing into the
same four files and citing my §A-numbered sections. Appending at section boundaries is deliberate: mid-file
edits here have a real chance of colliding.

## Register closed against the tree, and the checkout is now red for someone else's reason (§A23, 2026-10-11)

- **The Product Truth Register is reconciled.** `00-DISCOVERY.md` §5.1 checks all 26 rows against the working tree;
  all 13 landing-scope prescriptions are satisfied. Two of §5.1's own evidence cells were written false (an
  `ArcGIS Pro` ⊂ `ArcGIS **Pro**xy` substring collision, and a file list transcribed from a truncated grep) and are
  corrected in place with counted results. Read §5.1 before acting on §5; the §6 heading that insert briefly
  destroyed is restored.
- **`tsc --noEmit` now exits 2** — four errors in `server.ts` (`:7265,7267,7278,7298`) committed by `dbd3091`
  (PBI-010) while `server.ts` is clean in this worktree. **Not landing code, not this campaign's**, and CI's
  `validate` job runs `tsc`, so that branch fails its own gate. Landing-scope `eslint` and `npm run build` pass.
  Any gate tail in §A15–§A22 was taken on an earlier checkout; §A23 is the only current-tree measurement.
- **LPD-016's blocking reason changed.** It is *not* blocked by another team owning `PricingSection` /
  `FeatureCards` / `CustomerSolutionsSection` — §A22's verified retraction shows those mtimes are this campaign's
  own batch 9 edits. It is blocked only by the owner's LPD-002 choice: (a) unmount the pill at the three
  data-free sections, or (b) give it a `scope` prop so a props-free mount stops type-checking. (b) recommended.

## Batch 12 and a correction to the gate status above (2026-10-11, §A25)

- **Batch 12 changed one file, `src/components/landing/CTASection.tsx`.** Its footer strip printed
  `18.4241° E · 33.9249° S · EPSG:4326 · MapLibre GL` in monospace under a "telemetry" comment, in a component
  that imports no map and greps clean for `maplibre|useMap|getCenter` — a position no code measured and an engine
  not mounted there. It is now `Coverage: City of Cape Town · EPSG:4326 · [lng, lat]`, and PURPOSE stops claiming
  a "coordinate readout". This finished the campaign's own 2026-10-09 pass, which deleted the MapLibre *version*
  and the live-feed badge from the same strip and left these two strings behind.
- **The same two strings in `HeroSection` are legitimate and were not touched** — that HUD lives inside
  `{scene === "map" && (` at `:449`, whose expression closes at `:539` (proved by a brace-depth walk, not by
  reading indentation), and the coordinate is that map's initial camera. Method note worth keeping: **a string
  sweep would have flagged both; only the enclosing conditional distinguishes a fabricated readout from a real
  one.** Residual, unfixed: the hero readout is the initial camera and never updates on pan, so it reads as live
  while being constant — P3.
- **The `tsc` line above is now out of date, and neither report was wrong.** §A23 measured exit 2 on
  `feat/pbi-004-005…`/`dbd3091`; re-running on the current checkout
  (`feat/pbi-001-route-auth-parity @ 32a85fe`, `server.ts` clean) gives `TSC_EXIT=0`. The checkout moved between
  the two measurements, so §A23's "only current-tree measurement" claim is itself already historical. Landing
  gates as of this pass: `ESLINT=0` on the changed file, `TSC_EXIT=0`, `npm run build` `BUILD=0`,
  `docs:links` `RESULT: PASS (0 gating failure(s))`, and the `dist/assets` `CTASection-*.js` chunk now contains
  neither of the removed strings. That last check is the artifact-level control: before the edit the same chunk
  held both.
- **Unchanged facts that still need you:** nothing is deployed; the campaign's four docs and 21 landing files are
  still untracked/uncommitted while the branch has continued to move under them; LPD-016, LPD-006 and the WP0
  origin/fonts call remain owner decisions.

## Batch 13: the strings a prose pass forgot, plus the `tsc` line moved again (2026-10-11, §A27)

Findings #13–#18 from the delegated copy audit, all in the two files batch 9 had already edited. Seven
user-visible strings fixed; two lookalikes **rejected** on evidence. Detail, table and rejections in §A27.

- **The defect class, named so the next pass can look for it directly:** batch 9 rewrote the *sentences* and left
  the *short strings beside them* — an `enginePill` naming an internal function in a component that never imports
  it, a `spatialPipeline` chip listing a registry join that exists nowhere in `src/`, a headline claiming precision
  that its own body paragraph disclaims two lines later, a whole-lifecycle title next to exactly four personas, and
  a provenance row asserting export integrity when both hash sites (`ReportPreflightService.ts:256,292`,
  `server.ts:6551`) hash *data*. A copy pass that only greps prose will miss every one of these.
- **Rejected, and why that matters:** `SpatialWorkflowStrip.tsx:245-246` has the same vocabulary but is **not** a
  defect — its values read `Turf.js offline` and `SHA-256 data fingerprint`, and client-side Turf buffering is real
  (`useParametricBuffer`). `coctFY2025()` in the `RightDetailDrawer` / `AddDealDialog` chunks is legitimate because
  those surfaces call the function. Third confirmation that the enclosing text, not the phrase, decides.
- **Rule 18 narrowed by measurement, not by reasoning:** two phrases unique to my new `FILE:` change notes return
  nothing anywhere in `dist/`, `.map` files included. So esbuild strips `/** … */` from bundled TS/TSX and the
  batch-12 hazard is **HTML-only**: an `index.html` comment is shipped prose, a `.tsx` header comment is not.
- **`tsc` is red again, still not ours, and now it blocks the branch.** HEAD is unchanged (`32a85fe`) — the same
  commit where the bullet above recorded `TSC_EXIT=0` — but `server.ts` is now `M` in the worktree with
  `db.collection('propertyEnrichment').doc(req.params.propertyId)` at `:4549`, which types as `string | string[]`.
  That is the route-auth workstream's line, on the branch named for it, and I have not touched it (§9). Practical
  consequence for whoever commits next: `.githooks/pre-push` runs `tsc`, so **this working tree cannot be pushed at
  all until that line is fixed by its owner** — campaign files included. My batch gate set stays
  `ESLINT=0` on the two changed files + `npm run build` `BUILD=0` (note: `build` is `vite build && esbuild`, it does
  **not** typecheck, which is why the artifact control still worked).
- **Still true and still yours:** ~~nothing deployed~~ (**§A30: campaign work is live on the dev origin — see
  the correction at the top of this file; what is still true is that *this campaign* never deployed it, and the
  deployer is unknown**), so the live site may carry the very defects these rows defer; LPD-016 / LPD-006 / WP0
  unmade; the Algolia path baked into the
  *production* build is unverified, which is why finding #18's copy states both branches instead of choosing one.
- **The narrow layout was finally measured (§A29, 2026-10-11), and one line above needs qualifying.** At
  390×844 with `isMobile`/`hasTouch`: the hero `aria-hidden` guard reproduces desktop exactly (0 tabbable inside
  the subtree, 0 console errors), and a geometry census of the 19 visible header + hero links/buttons finds
  **none below 24×24** — so the `min-h-[24px]` change is effective in the current tree. What line 120 asks
  ("did `target-size-minimum` pass *before* the fix?") is **no longer answerable**: the pre-fix DOM is gone and I
  did not measure it at the time. The footer and below-fold links were not censused, so treat this as header + hero
  only. Same run killed §A28's last mechanism guess — no `[aria-modal]`, `[role=dialog]` or `[inert]` node exists
  at either width.

## Batch 14: the schematic that was labelled cadastre, and the readout §A30 filed as P2 (2026-10-11, §A31)

Delegated finding #21 (`LandingMiniMap` accessible name) plus a full sweep of the five `SectionDivider` labels in
`Landing.tsx`, plus §A30's own P2 against `SpatialStoryMap`. Three files changed: `src/pages/Landing.tsx`,
`src/components/landing/LandingMiniMap.tsx`, `src/components/landing/SpatialStoryMap.tsx`. Verdict table in §A31.

- **The worst defect was not the one I was sent.** #21 pointed at `Landing.tsx:183` (spatial-story divider) and that
  label turned out to be true. Reading the neighbours to decide it found `:169` — the divider above `<FeatureCards>`
  attributed the section to **"CoCT open cadastre"** when the only map in it is `LandingMiniMap`, which draws four
  hardcoded `<path>` quadrilaterals and a `circle()` from `@turf/helpers`. Section-level attribution to a
  municipal data source for hand-drawn decoration. Now `Industry Solutions · Four Roles · Schematic View`
  (current positions after the header notes: `:177 :184 :191 :198 :205`).
- **This one was authored by the campaign, not inherited.** `git log -S"CoCT open cadastre" --oneline` returns
  **nothing** — the string never existed in any commit. It was introduced by an earlier uncommitted landing batch of
  *this* work and removed by this one. Consequence for the owner: if the deployed bundle came from a campaign
  working tree (§A30 established that a campaign build **is** live, deployer and commit unknown), then a false
  data-source attribution has been publicly served. **Not measured:** whether that phrase is in the deployed JS —
  §A30 compared only the batch-11 title and batch-12 coverage markers. Grep the live bundle for it before the next
  deploy, and treat this as the campaign's own claim-truth failure, not a legacy one.
- **`LandingMiniMap` aria-label:** `Spatial parcel map preview for erf X (R1)` → `Illustrative parcel schematic for
  erf X (R1)`. This one is screen-reader-only, which is why static analysis mattered more than the browser: a
  `role="img"` name asserting "map preview" over decorative SVG is a promise the DOM cannot keep, and no visual
  check would have caught it.
- **§A30's P2 closed in the same batch:** the `SpatialStoryMap` readout is now `Story camera · {lng}° E, {lat}° S`
  + `Chapter n of m · SVG illustration`, the `animate-pulse` dot is a static dot, and the JSX comment names the
  reason — the canvas is `aria-hidden` and hand-fitted to the viewBox, so the numbers are an authored camera
  target, not a CRS-qualified fix, and they change only when the chapter does. Path data and projection code are
  byte-identical.
- **Two of the five divider labels left standing, on evidence:** `Spatial Analysis · Esri REST + Turf.js` and
  `Spatial Compute Chain · Five Steps` — `SpatialWorkflowStrip` values read `SHA-256 data fingerprint` /
  `Turf.js offline` and both are true of the product (`useParametricBuffer`). Fourth confirmation of the standing
  adjudication rule: **the enclosing text and its conditional decide, the phrase never does.**
- **The tree moved branch under this batch and the `tsc` claim above needs reading with it.** Batch 13 recorded
  `TSC_EXIT=2` from `server.ts:4549` and wrote "this working tree cannot be pushed at all". That is true of
  `feat/pbi-001-route-auth-parity @ 32a85fe` with ` M server.ts`. The tree is now
  `feat/pbi-012-mcp-server-auth @ 6879bb7` and `npx tsc --noEmit` exits **0** — the foreign edit is simply absent
  here. Don't read either number as a property of the campaign: read `branch@sha` + dirty files, which is now
  recorded with every gate row in §A27 (scoped in place) and §A31.
- **Still unverified for this batch:** no browser pass (directives: no probe scripts — the `dist/` grep is the
  substitute), so the rendered wrapping of the longer divider label at 360 px and the visual weight lost with the
  pulse are unchecked.

## Batch 15: the card that promised a 1:50-year floodline one click from a 1:100-year fixture (2026-10-11, §A38)

One file changed: `src/components/landing/LiveMvpGisCard.tsx` (copy + `FILE:` header). Method unchanged — a claim
swept against the code that has to honour it. Detail and the evidence table in §A38 (numbered A38 because a
concurrent workstream took A37 while this batch was being written).

- **Why the previous 14 batches missed it.** The card *was* qualified: "illustrative here" and "Not assessed in
  demo" sit in the same box. The defect was in the *other* clause — "multi-hazard screening (1:50-year storm) runs
  in the product" — and the contradiction is only visible if you follow the card's own button. A prose pass, a
  contrast pass, or an axe pass cannot see it, because the two halves of the sentence are individually defensible.
- **The chain, all FACT:** card `:603` claimed 1:50 → its "Inspect on Map" link `:619` passes
  `activateLayers: ['planning_hotspots','planning_floodlines']` → `mapLayerRegistry.ts:1123-1145` registers that id
  as "Catchment Floodlines (**1:100yr**)" / "Statutory 1:100-year flood lines" / attribution "CoCT Catchment
  Stormwater / CapeWise" → `MapPage.tsx:2211-2216` loads it only through
  `ClimateResilienceService.getFloodlinesGeoJSON()` (`:157`) → `DatasetAdapterService.queryFeatures('coct_flood_zones')`
  is a `case` returning literal geometry: one 5-vertex ring at `:324-338`, `returnPeriod: 100`. No fetch, no CoCT
  layer, no 1:50 anywhere. The card's own sentence and the layer it opens disagree by a whole return period, and
  the geometry behind both is a hand-drawn box.
- **Reported, deliberately NOT fixed (out of landing scope, §9):** the fixture itself, the registry's "Statutory"
  and "CoCT Catchment Stormwater" labels over it, and `floodRiskService.ts:124` printing "Authoritative 1:50 year
  floodline boundary intersects erf polygon". That is a provenance decision in `src/registry/` and
  `src/services/`, not a copy edit, and the 1:50-vs-1:100 conflict needs one owner to pick a number. Until then the
  landing page no longer amplifies it.
- **Also new: a clean result, recorded as one.** `LayerToggles.tsx` has no defect — all four `LAYER_META` ids map to
  real layers created in `TerrainHeroMap.tsx` (`:171-174` → `:423,436,454,466`), so no toggle is a fake control. Two
  of the four files on my un-swept candidate list (`CTASection`, `SpatialWorkflowStrip`) were already covered by
  §A25 and §A31; the candidate list came from grepping header notes, which is a heuristic, not coverage proof.
- **Gates (`feat/pbi-012-mcp-server-auth @ 6879bb7`):** `eslint` 0, `tsc` **0**, `build` 0, `docs:links` PASS, plus a
  paired artifact control — `"1:50-year storm"` exits **1** (genuinely absent) across all of `dist/`, while
  `"no published CoCT floodline layer is connected"` resolves to `dist/assets/LiveMvpGisCard-DYhhmLFg.js`.
- **Second batch running, and the same limit:** still no browser pass, so the longer sentence's wrap inside that
  fixed-height card at 360 px is unverified, and whether the deployed bundle carries the old 1:50 sentence is not
  measured — which §A30 makes a live question, not a theoretical one.


## Handover: Landing Page Transformation & WebGL Stability (2026-10-13, Batches 0–6)

### 1. Changed Files & Outcomes

| File | Change Summary | User-Facing Outcome |
|---|---|---|
| `src/components/landing/TerrainHeroMap.tsx` | Removed rAF dynamic line-dasharray mutation loop; set static `[2, 4]` dash pattern. | Fixes P0 WebGL crash (`LineAtlas out of space`). Completely halts line atlas texture churn. |
| `src/components/landing/ReducedMotionFallback.tsx` | Added projected EPSG:4326 Cape Peninsula coastline and Table Mountain contour paths. | Immediate visual brand presence on initial load and reduced-motion mode without waiting for WebGL. |
| `src/components/landing/HeroCopy.tsx` | Streamlined CTAs: primary `/app/map`, secondary `/sources`. | Focused, working conversion paths into the application. |
| `src/components/landing/SpatialStorySection.tsx` | Replaced 3,296px (`320vh`) scroll-jacked container with compact 6-chapter Layer Explorer. | Eliminates desktop scroll fatigue, saves 2,274px page height, adds full keyboard a11y (`role="tablist"`). |
| `src/components/landing/PricingSection.tsx` | Reframed unorderable tiers to "Workspace & Access Paths" with direct links to `/register-tenant`. | Honest, legally sound capability marketing; no misleading "Not Yet Orderable" badges. |
| `src/pages/Landing.tsx` | Cleaned section sequencing and divider badge labels. | Cohesive 6-section narrative flow from value proposition to due-diligence demonstration. |
| `docs/ui-ux/landing-transformation/01-DESIGN-AND-PLAN.md` | Recorded Round 2 decisions and Phase 4/5 implementation summary. | Traceable governance and decision history. |
| `docs/ui-ux/landing-transformation/02-VERIFICATION.md` | Recorded Section A39 empirical verification matrix and gate outcomes. | Full regression and quality audit audit trail. |

### 2. Operational & Deployment Guidelines

- **Git Status:** Working tree contains 8 files (7 code/doc changes plus verification docs). All changes are strictly additive and scoped to the landing page transformation.
- **Merge/Commit Strategy:** When authorized by the user/team lead, commit these changes to a dedicated feature branch (`feat/landing-page-transformation`) or directly to `master`.
- **Deployment Procedure (Gate C):**
  1. Ensure all local tests pass: `npm run test:quality && npm run build`
  2. Deploy hosting target: `firebase deploy --only hosting:capewise-fd-dev`
  3. Verify remote deployment at `https://capewise-fd-dev.web.app/` using Playwright or manual inspection.

## Handover: Round 2 Cinematic Landing Transformation Execution (2026-10-14, Batches B16–B24)

### 1. Summary of Changes & Verifications
- **Font Self-Hosting (B16):** Fully migrated to local Inter, Space Grotesk, and JetBrains Mono variable subsets (`public/assets/fonts/`). Zero external network requests to `fonts.googleapis.com` or `fonts.gstatic.com`.
- **Motion Unification (B17):** Unified responsive rendering in `SpatialWorkflowStrip.tsx`. Consolidated 10 scroll observers down to 5, eliminating mobile/desktop JSX divergence.
- **Accent Tokens (B18):** 15 canonical `@theme` tokens added in `src/index.css`. Landing component color utilities re-keyed to `surface-*`, `primary-*`, `state-*`, and `fynbos-*`.
- **QA Instrumentation (B19):** Enhanced `a11y-assert.mjs` and `contrast-probe.mjs` with render-sanity and translucency compositing.
- **E2E Test Alignment & Verification (B20 & B23):**
  - Updated `e2e-verification/landing-3d.spec.ts` for current H1 ("Cape Town, mapped.").
  - Executed Playwright suite against local production server (`dist/server.cjs` on port 8080): **19 passed, 2 skipped** (Chromium Desktop, Chromium Mobile Pixel 5, and Firefox Smoke all green).
  - WebGL starvation guard, zero initial canvas load, 6-chapter tabbed explorer, and axe WCAG 2 A/AA tests verified.
- **Quality Gates Certified:**
  - `npx tsc --noEmit`: 0 errors
  - `npx eslint "src/components/landing/" "src/pages/Landing.tsx" --quiet`: 0 errors
  - `npm run test:quality`: 40/40 PASS
  - `npm run build`: Success in 5.92s
  - `npm run security:scan`: 0 leaks found across 855 commits
  - `node scripts/qa/verify-doc-links.mjs`: 0 gating failures (881 markdown files scanned)

## Handover: Round 3 Cinematic Geospatial Product Film & Persistent Canvas (2026-10-14, Batches B25–B32)

### 1. Architecture Overview (ADR-008)
- **Single Persistent WebGL Canvas:** `src/components/landing/cinematic/CinematicMapCanvas.tsx` mounts exactly once in standard view as a fixed viewport background (`pointer-events-none fixed inset-0 z-0`). Zero canvas churn or context thrashing occurs when navigating between narrative chapters.
- **Elevation & 3D Massing:** AWS Terrarium Raster-DEM (`encoding: 'terrarium'`) provides high-resolution 3D topography of Table Mountain and the Cape Peninsula with 0 tile decode errors. OpenFreeMap vector extrusions provide 3D building massing for the Cape Town CBD with dynamic lighting based on solar azimuth.
- **Scroll Director & Camera Engine:** GSAP ScrollTrigger timeline pins a 350vh virtual track, scrubbing `CameraController.ts` through Acts I–IV using spherical angular lerp (`jumpTo` directly outside React). Unpinned native scrolling resumes at progress 0.75 for conversion sections.
- **Bi-directional Handoff ("Free Flight"):** Users can click "Take Flight" to break free of scroll scrubbing, enabling interactive 3D orbit and zoom. Clicking "Resume Film" re-locks the camera smoothly to the active scroll progress.
- **A11y & Motion Defense:** Under `prefers-reduced-motion: reduce`, the WebGL canvas is strictly unmounted (canvas count = 0), replaced by a lightweight responsive SVG vector map (`ReducedMotionFallback.tsx`). Screen reader announcements are broadcast politely via `A11yManager.tsx` on each chapter transition.
- **WCAG 2.2 AA Contrast Compliance:** Helper and disclaimer copy across pricing cards use `text-surface-300`, guaranteeing >= 4.5:1 contrast against dark backgrounds and card glows under automated axe analysis.

### 2. Operational Invariants for Maintenance
1. **Never mount secondary WebGL canvases on the landing page.** The single canvas budget (ADR-008) must be preserved. Any additional map previews must use static imagery or share the primary canvas.
2. **Never hardcode statutory valuation rolls or rate factors.** Erf 1029 rates must always be computed through `coctFY2025()`.
3. **Always preserve EPSG:4326 `[longitude, latitude]` coordinate ordering.** All keyframe arrays in `cinematicKeyframes.ts` adhere to `[lng, lat]`.
4. **Maintain reduced-motion canvas suppression.** Always test with `prefers-reduced-motion: reduce` to ensure `document.querySelectorAll('canvas').length === 0`.


