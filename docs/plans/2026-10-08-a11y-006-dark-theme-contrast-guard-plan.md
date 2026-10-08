<!--
FILE: docs/plans/2026-10-08-a11y-006-dark-theme-contrast-guard-plan.md
PURPOSE: Implementation-ready plan (NOT executed) for OPT-016 / A11Y-006: the dark-theme colour-contrast
  failure cluster across public pages, whose root cause was measured on 2026-10-08 to be a dead CSS guard.
LAST-VERIFIED: 2026-10-08
CHANGE NOTES:
  - Written under the planning-only campaign directive: no application code was changed to produce it, and
    a trial fix applied during diagnosis was reverted. Execute in a separate, code-authorised campaign.
-->

# OPT-016 / A11Y-006 — Repair the dark-editorial colour guard (implementation plan)

## Document control

| Field | Value |
|---|---|
| Status | **PLANNED** — not started, not approved for execution in this campaign |
| Priority | **P1** (accessibility, WCAG 1.4.3 AA, all public pages, one theme) |
| Complexity | S for the guard repair, L if the component-token route is chosen instead |
| Owner lanes | WEB/GIS (markup + tokens), QA/SEC (both-theme gate), AGENT (execution) |
| Sources | [03 §11.1](../performance/03-ACCESSIBILITY-AUDIT.md), [09 OPT-016 Correction 2](../performance/09-PERFORMANCE-IMPLEMENTATION-PLAN.md), `.ai-memory/performance/2026-10-08T080500+0200-qoder-a11y006-theme-dependent-dead-css-guard.md` |

## 1. Objective

Make text legible on public pages when the user's selected theme is **Dark**, and keep it legible in Light,
without inventing new colour tokens.

## 2. Measured current state (FACT, 2026-10-08)

Seed theme, run `a11y-assert.mjs --forbid color-contrast` against a production preview build:

| theme | `/` | `/sources` | `/sign-up` | `/sign-in` | `/register-tenant` | `/app/map` |
|---|---|---|---|---|---|---|
| `--theme light` | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 1 |
| `--theme dark` | 30 / 25 | 9 / **104** | 11 / 12 | 2 / 3 | 3 / 4 | 10 / 21 |

(mobile / desktop nodes, axe-core 4.13.0, system Chrome.) Measured colour pairs at
`--theme dark --viewport desktop --settle 8000`, **120 nodes across three public routes**:

| fg | bg | ratio | node |
|---|---|---|---|
| `#fcfcfb` | `#f8f7f4` | **1.04:1** | `/sign-up` `span.text-[10px].font-mono` |
| `#ffffff` | `#faf9f4` | **1.05:1** | `/sources` card `h3.text-white` (×14) |
| `#ffffff` | `#f9f8f3` | **1.06:1** | `/register-tenant` `h2.text-xl.text-white` |
| `#00d492` | `#ffffff` | **1.93:1** | `/register-tenant` `span.text-emerald-400` |
| `#ffa1ad` | `#f9f7f2` | ≈1.9:1 | `/sources` `text-rose-400` (×14) |

All required ratios are 4.5:1 except the 20 px bold heading, which needs 3:1.

## 3. Root cause (FACT, code-grounded)

- `src/index.css:187` `:root` defines the dark-navy editorial ramp (`--surface-950: #020617`, `:198`).
- `src/index.css:259` `.dark` **inverts** it (`--surface-900: #f8f6f0`, `--surface-950: #ffffff`, `:269-270`).
- `src/index.css:373` `.dark main[class*="bg-surface-950"]` exists to restore the navy ramp for
  dark-editorial pages (its own comment block, `index.css:353-355`, states that intent for the landing).
- **That selector matches nothing in the app.** `src/layouts/PublicLayout.tsx:138` is the public `<main>`
  and its class list has no `bg-surface-950`; `src/App.tsx:133` is `bg-surface-50`;
  `src/layouts/AppLayout.tsx:363` is `bg-surface-100`. The elements carrying the class are `<div>`s,
  deliberately — `src/pages/Landing.tsx:81-82` records that nesting a second `<main>` inside
  `PublicLayout`'s confuses AT navigation.
- Net effect: under `.dark` the page background resolves to near-white while components hardcode light text
  (`text-white`, `text-rose-400`, `text-emerald-400`, `text-cyan-400`), producing 1.0–1.9:1 pairs.

An accessibility fix (de-duplicating `main` landmarks) silently invalidated a colour guard that was keyed
on that markup.

## 4. Options

**Option A — repair the guard with an explicit hook (recommended).**
Add `.dark .dark-editorial` alongside the existing selector and put `dark-editorial` on the public page
roots that already carry `bg-surface-950`.

- Files: `src/index.css` (one selector line + header note) and the roots at
  `Landing.tsx:84`, `SourcesPage.tsx:141`, `SourceDetailPage.tsx:65,75`, `SignInPage.tsx:200`,
  `SignUpPage.tsx:156`, `RegisterTenantPage.tsx:121,150`.
- Why A: it restores behaviour the guard was written to provide, changes no token values, and cannot affect
  `/app/*` (no app page root gets the class).
- Cost: the class must be added to each new dark-editorial root; forgetting it re-opens the defect.
  Mitigate with the assertion in §6 step 4 and a note in the `index.css` header.

**Option B — stop hardcoding light text in components.**
Replace `text-white` / `text-rose-400` / `text-emerald-400` / `text-cyan-400` with theme-adaptive tokens.

- Why not first: it touches far more components (≥14 repeated card offenders per route), and the correct
  token pair differs per branch, so it needs a per-component design decision rather than one repair.
  Keep it as the follow-up for components that are not on a dark-editorial root.

**Option C — broaden the existing attribute selector** (`.dark [class*="bg-surface-950"]`).
Rejected: it also matches nested surfaces and app pages, so it would restyle `/app/*` panels in dark mode
with no measured justification. Do not choose C for convenience.

## 5. Schema / API / UI impact

No schema, API, routing, auth or entitlement impact. Visual impact is confined to the **dark** theme on
public pages: near-white backgrounds become the navy editorial ramp they were authored against. Light
theme must be pixel-identical before/after (the guard is `.dark`-scoped).

## 6. Ordered implementation steps (for the future execution campaign)

1. Baseline: record the §2 table afresh for the current commit; keep the `a11y-*.json` artifacts.
2. Add `.dark .dark-editorial` to the selector list at `index.css:373` and update that file's header
   `CHANGE NOTES`/`AI AGENT NOTES` (§8 requires the header to stay truthful).
3. Add `dark-editorial` to the seven public page roots listed in Option A; update each file's `FILE:` header
   only where the change is non-obvious.
4. Guard the regression that caused this: add to `index.css` header the assertion
   `document.querySelector('.dark .dark-editorial') !== null` as a manual check, and note that a guard keyed
   on `main[class*=...]` must never be reintroduced without a matching element.
5. Build; verify with the both-theme gate (§7); screenshot `/`, `/sources`, `/sign-up`, `/register-tenant`
   in **both** themes at mobile and desktop and review them as a design check, not only as axe numbers.
6. Re-run the four repo gates (§7) plus `npm run build`.
7. Update `03 §11/§12`, `09 OPT-016` (status → VALIDATED with numbers), `11-BEFORE-AFTER.md`, and write the
   `.ai-memory` completion record.

## 7. Validation

```bash
node scripts/qa/a11y-assert.mjs --url <preview>/sources        --forbid color-contrast --theme dark  --settle 8000   # expect 104 -> 0
node scripts/qa/a11y-assert.mjs --url <preview>/sources        --forbid color-contrast --theme light --settle 8000   # expect 0, must not change
node scripts/qa/a11y-assert.mjs --url <preview>/sign-up        --forbid color-contrast --theme dark  --settle 8000   # expect 12 -> 0
node scripts/qa/a11y-assert.mjs --url <preview>/register-tenant --forbid color-contrast --theme dark --settle 8000   # expect 4 -> 0
node scripts/qa/a11y-assert.mjs --url <preview>/app/map        --forbid color-contrast --theme dark  --settle 8000   # expect 21 -> 21 (untouched; proves scope)
node scripts/qa/contrast-probe.mjs --base <preview> --routes /sources,/sign-up,/register-tenant --theme dark --viewport desktop --settle 8000
npx tsc --noEmit && npx eslint "src/" --quiet && npm run test:quality && npm run security:scan && npm run build
```

A one-theme pass is not evidence: the whole defect is invisible in light mode.

## 8. Risks and rollback

| Risk | Mitigation |
|---|---|
| A `/app/*` panel visually relies on `.dark` near-white surfaces | Option A cannot reach app pages (class is opt-in); step 5 screenshots confirm |
| A future dark-editorial page omits the class and silently regresses | §6 step 4 assertion + `index.css` header note |
| Some node still fails after the ramp is restored (e.g. a genuinely low-contrast accent on navy) | the `--theme dark` gate is run per route; leftovers become their own A11Y item with measured pairs |
| Token-contract drift (AGENTS.md §7) | no new tokens; only existing `surface-*`/`state-*` and one utility class |

Rollback: remove `dark-editorial` from the roots (or revert the selector line). One-token-scale revert.

## 9. Definition of Done

- Both-theme gate green on all four public routes and unchanged on `/app/map`, with artifacts retained.
- Screenshots reviewed in both themes by a human, not only axe counts.
- All five repo gates pass with pasted tails.
- `03`, `09 OPT-016`, `11-BEFORE-AFTER.md` updated; the withdrawn "203 nodes" figure must not reappear.
- `.ai-memory` record written. No commit unless the owner instructs one.

## 10. Not in scope

The `/app/map` 10/21 dark nodes (different container, unexamined), the unmeasured share of
`dark:text-cyan-300` uses listed in 09, and any light-theme redesign. None of this file was executed: the
campaign that produced it forbids code edits.
