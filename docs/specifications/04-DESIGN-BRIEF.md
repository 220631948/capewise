<!--
FILE: docs/specifications/04-DESIGN-BRIEF.md
PURPOSE: The experience layer of the CapeWise specification spine — the visual and interaction
  system as it actually exists in src/index.css and src/components/ui, the screens it produces,
  and the constraints any new screen must satisfy.
LAST-VERIFIED: 2026-10-08 against src/index.css, src/components/ui/** (47 files, 5,232 lines),
  src/layouts/{AppLayout,PublicLayout}.tsx, src/components/layout/**, components.json,
  index.html, public/, src/main.tsx, src/contexts/ThemeContext.tsx, eslint-rules/, dist CSS probe.
CHANGE NOTES:
  - 2026-10-08 (Task #6 factual re-derivation only — no design decision changed):
    `src/components/ui/**` file count corrected 46 → **47** (46 `.tsx` + `index.ts`; the 5,232-line
    total was already right and covers all 47 — `git ls-tree -r --name-only HEAD src/components/ui`,
    lines via `git show HEAD:<file>`). Measured against **HEAD**, deliberately not the working tree,
    because another agent has five `src/components/ui/*.tsx` files open right now.
  - 2026-10-08 §12 barrel re-exports corrected 34 → **35** (`git show HEAD:src/components/ui/index.ts | grep -c '^export'`).
  - 2026-10-08 §6 UX-008 `focus-visible` occurrences corrected 893 → **896** at HEAD
    (`git grep -o -E "focus-visible" HEAD -- src/ | wc -l`); `min-h-[44px]` 343 and `aria-label` 538
    re-verified as correct and left unchanged.
  - 2026-10-08 §8 font-link line pointer corrected `index.html:42-44` → **41-43** (line 44 is blank;
    41 `preload`, 42 `media="print"` stylesheet swap, 43 `<noscript>`).
  - 2026-10-08 §12 component table: the landing/decoration row listed **"three.js"** as a dependency
    for `WebGLBackground` — `three` is not in `package.json` and there is **zero** `from 'three'`
    import anywhere in the repo (`Grep` over `src/`); `WebGLBackground.tsx:42-44` imports only React,
    `@/lib/utils` and `motion/react`, i.e. raw WebGL + motion. Phantom-dependency class defect (TD-09).
  - First version. Owns UX-* identifiers.
  - No brand identity is invented: every value is copied from index.css or a cited component.
  - Two measured WCAG failures (dark-mode inversion guard, /10 status tints) are recorded as defects,
    not as styling preferences.
-->

# Capewise Design Brief

## Document Control

| Field | Value |
|---|---|
| Status | Draft. Existing = cited to source; Proposed = a recommendation, never a claim of implementation |
| Version | 0.1 |
| Audience | Frontend engineers building screens, designers, QA, coding agents, the product owner |
| Last updated | 2026-10-07 (Africa/Johannesburg) |
| Related documents | [01 PRD](./01-PRODUCT-REQUIREMENTS.md) · [02 Technical Requirements](./02-TECHNICAL-REQUIREMENTS.md) · [03 App Flow](./03-APP-FLOW.md) · [05 Backend Schema](./05-BACKEND-SCHEMA.md) · [06 Implementation Plan](./06-IMPLEMENTATION-PLAN.md) |
| ID ranges owned here | `UX-001..014` principles · `UX-101..124` component, state and form requirements · `UX-201..216` screen specifications · `UX-301..309` content rules |

**What this document is not.** It is not a redesign pitch. CapeWise already has a real, coherent,
partially-enforced visual system; the highest-value thing a design brief can do here is state what the
system is, where the code has drifted from it, and what a contributor must do to stay inside it.

## 1. Design Objective

Make a municipal-scale evidence question answerable in under a minute by a professional who is not
thinking about the interface. Concretely, the design must:

1. Let a user go from "which erf is this" to "value, rates, rights, risk, and where that number came
   from" without leaving the map ([03 FLOW-005 → FLOW-007](./03-APP-FLOW.md)).
2. Never let an absent, cached, estimated or synthetic value look like a statutory one — this is the
   product's central trust obligation and it is a *visual* obligation as much as a data one
   ([01 PRD-GOAL-003, PRD-FR-028](./01-PRODUCT-REQUIREMENTS.md)).
3. Keep 59 layers, four panels, a tool strip and an AI rail from becoming noise: density is
   acceptable, ambiguity is not.
4. Survive being used at 3 a.m. on a laptop by a valuer under deadline, and being used on a phone in
   the field by a planner standing on the erf.

## 2. Product Experience Statement

Using CapeWise should feel like operating an instrument, not filling in a form:

| Quality | Concrete meaning in this product | Anti-pattern to avoid |
|---|---|---|
| Spatial-first | The map is the page; panels annotate it rather than replacing it | Turning the workbench into a dashboard of cards |
| Legible provenance | Every figure is adjacent to its source and date, or visibly marked estimated/live/unavailable (`ProvenanceBadge`, `SourceBadge`) | A big number with no attribution |
| Quiet authority | Restrained palette (`#0e98d9` on neutral surfaces), mono for coordinates, display face for headings | Decorative gradients, animated counters, marketing verbs |
| Reversible | Draft, buffer, bookmark and compare affordances are cheap to undo | Confirm-free destructive deletes |
| Honest when degraded | Offline, partial coverage, and missing data are named states with their own UI | Empty-looking screens that actually mean "forbidden" or "failed" |
| Instrument-grade density | Tabular numbers, tight leading in panels, 44 px targets on controls | Padding designed for a landing page applied to a workstation |

The landing/public shell deliberately behaves differently — permanently dark, editorial, promotional
(`PublicLayout.tsx:55`). That is a separate surface with a separate job; §11 explains why the shared
token system makes it fragile.

## 3. Users and Usage Context

Personas are derived from the enforced roles plus the workflow inventory, not invented
([01 §9](./01-PRODUCT-REQUIREMENTS.md)).

| User | Context | Attention | Design consequence |
|---|---|---|---|
| Municipal valuation analyst | Desk, large screen, long sessions, roll data | Divided across records | Tables, sorting, keyboard palette, no animation cost |
| Property/conveyancing analyst | Laptop, deadline-driven, exports to colleagues | High, outcome-focused | Export must be one action and must be defensible |
| Urban planner / valuer | Field or desk; on-site walk-ins | Interrupted | Field observations must survive offline (FLOW-017) |
| Land surveyor | Field, phone or tablet, reading coordinates | Environmental glare | SG26/Lo19 mono display, high contrast, large targets |
| GIS analyst | Desktop, multi-monitor | Deep, sustained | Layer panel and tile diagnostics must expose state, not hide it |
| Tenant admin | Occasionally, settings only | Low familiarity | Admin surfaces must not look like analyst surfaces when unavailable |
| Platform admin (super_admin) | Support/incidents | Divided, high-stakes | Impersonation must be loudly visible (banner exists: `AppLayout.tsx:220`) |
| Guest | Evaluating the product from a link | Three seconds | Public-first map is the right call — but must not offer writes (FLOW-001) |
| External agent (MCP) | No UI | n/a | Output schema is the interface: keep provenance fields machine-readable |

## 4. UX Principles

Each principle is stated with the code that already honours it and the place where it is violated, so
it can be checked rather than admired.

| ID | Principle | Applies here as | Current evidence |
|---|---|---|---|
| UX-001 | Clarity before cleverness | A statutory figure must be readable in one glance; no encoded meaning without a legend | Choropleth layers (zoning intensity, crime, risk) are colour-only — violation |
| UX-002 | Recognition, not recall | Layer names, tool icons and stage names should be re-recognisable without remembering a shortcut | `lucide` icons + labels in the sidebar; tool strip uses icon-only controls with tooltips absent (`Tooltip.tsx` has 0 consumers) |
| UX-003 | Visible system status at three levels | Platform health, per-source freshness, per-operation progress | Shell has offline strip + connectivity badge; `DataStatusBanner` exists but only 10 importers; `'checking'` state unreachable ([03 §16](./03-APP-FLOW.md)) |
| UX-004 | One control, one behaviour | The same action looks and behaves the same everywhere | `Button` has **7** variants incl. both `default` and `primary`, 4 sizes, 96 consumers — the primitive is good; the drift is two theme controls (`ThemeToggle` plus an inline 3-way in `ProfilePage.tsx:573-603`) and two focus conventions (`ring-focus-ring` vs `outline-[var(--focus-ring)]`) |
| UX-005 | Progressive disclosure with a visible next step | Panels collapse; groups expand | Sidebar default expansion is a literal (`CollapsibleSidebar.tsx:106-113`) that hides pipelines/studio/lab from every new user |
| UX-006 | Low cognitive overhead on the primary path | Search → parcel → value must need no explanation | Omnisearch reachable by Cmd/Ctrl+K but undiscoverable; no hint, no menu showing it |
| UX-007 | Forgiving interaction | Nothing destructive is one click from default focus | `ConfirmDialog` is the sanctioned `window.confirm()` replacement and the repo genuinely has zero native alert/confirm/prompt calls — the strongest UX-007 evidence in the codebase |
| UX-008 | Accessible defaults, not opt-in a11y | 44 px targets and focus rings are baseline, not decoration | 343 `min-h-[44px]` occurrences, **896** `focus-visible` (corrected from 893; FACT 2026-10-08 `git grep -o -E "focus-visible" HEAD -- src/ \| wc -l` → 896), 538 `aria-label` — real investment; but `ToastClose` is 32 px and invisible until hover, 19 of 45 primitives unused |
| UX-009 | Density is designed, not allowed to happen | Numerals aligned, tabular figures, consistent panel rhythm | `JetBrains Mono` token exists (`--font-mono`) but tabular-nums is not enforced on tables; `Table.tsx` has no `aria-sort`, sticky header or virtualisation |
| UX-010 | Colour is never the only signal | Status must survive greyscale and colour-vision deficiency | `ConfidenceBadge`, `DataFreshnessPill`, `SourceBadge` pair colour with an icon and text — good; map layers do not |
| UX-011 | Prefer the primitive you already have | New UI reuses `src/components/ui/**` before inventing markup | Deep imports beat the barrel 223:19, so the barrel is not the contract and duplicated markup appears at ~20 floating surfaces (only 10 declare `role="dialog"`) |
| UX-012 | Never present an unearned state | Empty, error, forbidden, offline are different states and must look different | Only 3 of the 10 required states have an adopted reusable primitive; **unauthorized and forbidden have no component at all** |
| UX-013 | Reduced motion is a user setting, respected globally | `prefers-reduced-motion` must reach every animation | `MotionConfig reducedMotion="user"` covers `motion.*` only; CSS `animate-pulse`/`spin`/`bounce`/`ping` keep animating, and 3 files import from sibling `framer-motion` which the provider cannot govern — one of those is `SignInPage.tsx` |
| UX-014 | Design tokens are the contract, and the contract is `src/index.css` | No parallel theme files, no raw hex for surfaces/status | Violated: `AppLayout` shell uses `emerald-*`, `rose-*`, `amber-*`, `sky-400`, `black/80`; `ConfidenceBadge`/`DataFreshnessPill`/`SourceBadge`/`DataStatusBanner` all use raw ramps; `ErrorBoundary` uses four raw hex values |

## 5. Information Architecture

Structure is inherited from the route tree, not invented; the authoritative inventory is
[03 §4](./03-APP-FLOW.md). One-screen-per-object is the existing rule; the brief keeps it.

| Tier | Contents | Rule |
|---|---|---|
| Public | Landing, sources catalogue, sign-in/up, register-tenant | Marketing surfaces carry exactly one CTA each; no data entry beyond credentials |
| Workbench | `/app/map`, `/app/map3d` | The canvas is the primary surface; every panel is an annotator of it |
| Analysis | compare, areas, analytics, planning, heritage, rezoning wizard, library | Each is a *result* surface reachable from the workbench, never a starting point |
| Work objects | projects, project detail, tasks, deals, drawings, annotations, bookmarks, watchlists, saved maps | Each owns one collection in [05](./05-BACKEND-SCHEMA.md); naming on screen must match the entity name |
| Administration | tenant suite (`/app/team*`, `roles*`, `permissions`, `settings`, `tenant-dashboard`) and platform suite (`/app/admin-*`, `workspaces`) | Admin surfaces are visually separated by the browse-mode toggle; they must render an explicit Forbidden state |
| Diagnostics | data-status, verification | Internal-facing; label as such so a fixture run is never read as live evidence |

## 6. Navigation Design

The four orientation questions, answered against the current shell:

| Question | Answer today | Required |
|---|---|---|
| Where am I? | Sidebar active item; no breadcrumb in use (`Breadcrumb.tsx` imported by 0 pages; parcel/area hand-roll `Link` + `ChevronRight`) | Wire the existing `Breadcrumb` primitives on object screens, or delete them — UX-101 |
| What can I do? | Tool strip + panel affordances; sidebar for destinations; per-page primary button | A single visible primary action per screen (§24) |
| How do I move elsewhere? | Sidebar (not on map routes), rail quick-jumps, palette, CompareTray, deep links | Restore a navigation affordance on `/app/map` desktop — it currently has none (UX-102) |
| How do I get back? | Browser back only | Keep browser back; do not add a duplicate in-app back button that fights history |
| What is the system doing? | Splash, offline strip, connectivity badge, impersonation banner, three different Suspense fallbacks | One shared `LoadingFallback` token-identical across boundaries — UX-103 |

## 7. Visual Hierarchy

| Level | Implementation | Rule |
|---|---|---|
| Page title | `--text-display-md` (2.5rem, Space Grotesk) on public; on `/app/*` screens headings are `text-lg`/`text-xl` Tailwind defaults, not the display ramp | Every authenticated screen needs one `h1`; today several have none, which also breaks the AT outline |
| Section | `CardHeader` + `CardTitle` (`p-5 sm:p-6`); `SectionDivider` on landing | Sections are cards, not dividers with labels |
| Group | Sidebar `aria-expanded` group headers; panel sections; tab lists | Max 4 groups deep |
| Primary action | `Button variant="primary"`, exactly one per screen | Never a `variant="default"` next to `variant="primary"` — the two coexist with different styling; collapse to one (`components.json` style is `default`) — UX-104 |
| Secondary | `variant="outline"` or `"secondary"` | One of the two, chosen per surface, not per author |
| Destructive | `variant="destructive"` + `ConfirmDialog variant="destructive"` | Destructive actions are never icon-only; `ConfirmDialog` destructive currently uses raw `bg-red-600` rather than `state-error` |
| Metadata | `--text-meta` (0.75rem) and `text-surface-500` | `surface-500` on `surface-100` computes 4.34:1 — below AA; use `surface-600` (7.24:1) for meaningful metadata — UX-105 |
| Numbers | Municipal values, areas, coordinates | `--font-mono` + `font-variant-numeric: tabular-nums`, ZAR formatted `R 1,450,000`, coordinates `[lng, lat]` with 6 dp — UX-106 |

## 8. Layout System

| Element | Value | Evidence |
|---|---|---|
| App shell | `div.flex h-screen w-screen overflow-hidden bg-surface-50`; header `h-14 sm:h-16`, `px-4 sm:px-6`, `z-20` | `AppLayout.tsx:144,244` |
| Main region | `<main id="main-content" role="main" tabIndex={-1} class="flex-1 … bg-surface-100">` | `AppLayout.tsx:357` |
| Sidebar | Desktop `hidden md:flex`, suppressed on `/map` and `/map3d`; mobile drawer `w-64` `z-50` with `bg-black/80` backdrop | `AppLayout.tsx:158-164,167-207` |
| Tri-panel workspace | `react-resizable-panels` with `Group`/`Separator` and `useDefaultLayout` persistence — **not** the `--spacing-panel-*` tokens, which exist in CSS and are referenced nowhere | `WorkspacePanelLayout.tsx`, `index.css:159-163` |
| Public shell | `min-h-screen flex flex-col bg-surface-950 text-surface-50`; header `max-w-7xl px-6 h-20`, sticky, `backdrop-blur-xl` | `PublicLayout.tsx:55,62` |
| Content width | Public `max-w-7xl`; authenticated screens are fluid with panel constraints; several cards cap at their own `max-w-*` | — |
| Grid | Tailwind default 12-column utilities; landing uses `grid` sections; app screens use flex panels rather than a page grid | — |
| Spacing scale | Tailwind default plus `--spacing-workspace-xs…xl` tokens; card padding `p-5 sm:p-6` | `index.css`, `Card.tsx` |
| Density | Workstation surfaces should use `gap-2/3`, `py-2`; landing uses `gap-6/8` | PROPOSED rule, not yet a token |
| Breakpoints | `sm:` 485 uses, `md:` 226, `lg:` 144, `xl:` 5, `2xl:` 0, no `max-*` variants, and one **nonexistent** `xs:` at `AppLayout.tsx:257` that no-ops | Probe over `src/**/*.tsx` |

## 9. Existing Design Tokens

Everything below is copied from `src/index.css` (`@theme`, `:root`, `.dark`) — no values invented.

**Colour (light `:root` → dark `.dark`).**

| Token | Light | Dark | Note |
|---|---|---|---|
| `primary-500` | `#0e98d9` | same | Canonical brand blue; `indigo-*` aliases this scale |
| `primary-600` | `#006699` | — | Button primary background; **not a neighbour of 500 in the ramp** |
| `fynbos-green` | `#15803d` | — | Regional accent |
| `fynbos-gold` | `#ca8a04` | — | Regional accent |
| `state-success` | `#16a34a` | `#4ade80` | Flips with theme |
| `state-warning` | `#d97706` | `#fbbf24` | |
| `state-error` | `#dc2626` | `#f87171` | |
| `state-info` / `focus-ring` | `#0e98d9` | `#38bdf8` | |
| `surface-50 … surface-900` | light ramp | inverted | Only 50–900 are sanctioned for surfaces |
| `surface-950` | `#020617` | `#ffffff` | Exists but is **not** sanctioned for surface use — and the public shell is built on it (§11) |

**Typography tokens:** `--font-display` (Space Grotesk), sans (Inter), `--font-mono` (JetBrains Mono);
`--text-display-xl` 4rem/1.05, `--text-display-lg` 3.25rem, `--text-display-md` 2.5rem, `--text-body`
1rem/1.6, `--text-small` .875rem, `--text-meta` .75rem. **`body` sets `text-sm` (14 px) at
`index.css:298`, so the `--text-body` token is defined and unused** — the app's actual base size is
14 px.

**Spacing / panel tokens:** `--spacing-workspace-xs…xl`; panel geometry tokens (left 360, collapsed 56,
right 480, min 420, max 520) are **dead** (zero references).

**Radius / border:** Tailwind default radius utilities; borders via `border-surface-*`. No `--radius-*`
token set exists.

**Shadow:** no shadow tokens; components use Tailwind `shadow-*` utilities ad hoc.

**Motion:** no duration/easing tokens. `transition-all duration-300` is baked at `index.css:218`. The
`animate-in/out`, `fade-*`, `zoom-*`, `slide-*` vocabulary is written 92+ times but
`tailwindcss-animate` is not a dependency, so those classes are **no-ops** — the code describes
animations that never play.

**Z-index:** the `@theme` scale defines canvas 0, status-overlays 10, controls 20, tool-strip-rail 30,
dock 40, drawer 50, dialog-modal 100, toast 200 — and generates **zero** utilities (11 dead tokens).
Real stacking therefore uses literal `z-40/z-50/z-[100]`, while components still write `z-modal` and
`z-toast`, which resolve to nothing (`GuidedTour`, `OnboardingModal`, `ToastViewport`).

**Proposed tokens (PROPOSED, not present).** A short list, each with the defect it closes:

| Proposal | Closes |
|---|---|
| `--text-body` actually applied to `body`, or deleted | Two base font sizes (14 px real vs 16 px token) |
| `--radius-*` and `--shadow-*` sets | Ad-hoc card/dialog styling |
| `--z-*` utilities that compile, plus deletion of `z-modal`/`z-toast` usages | Two incompatible stacking systems |
| `--animate-*` tokens with a real motion library, or removal of the dead animate classes | 92 no-op animation class names |
| `--state-*-subtle` (text-on-tint pairs that meet AA) | The systemic 2.75–3.97:1 light-mode status failures in §11 |
| Fix or delete `--spacing-panel-*` | Dead panel geometry tokens that imply a system that is not in use |

## 10. Typography

| Aspect | Reality | Rule (UX-107) |
|---|---|---|
| Families | Inter (body), Space Grotesk (display), JetBrains Mono (numerics/coordinates), weights 300–700 | Never introduce a fourth family |
| Loading | Google Fonts only, via `index.html:41-43` non-blocking `preload` + `media="print"` swap + `<noscript>` (corrected from `42-44` — line 44 is blank; `sed -n '40,46p' index.html`); **no `@font-face`, no self-hosted subset** | PROPOSED: self-host the three families as subsets. Consequences today: offline/PWA sessions fall back to system fonts, and the E2E suite must wait on a third-party origin (`app-map-probe.spec.ts:82`) |
| Base size | 14 px (`text-sm` on `body`) | Raise to 16 px on authenticated screens or restate the token — pick one |
| Numerals | Mono exists but is not consistently applied to money/area/coordinate columns | `tabular-nums` + mono on any column of figures |
| Headings on `/app/*` | Default Tailwind `text-lg/xl` rather than the display ramp | Adopt `display-md` for the screen title only, `text-xl` for sections |
| Line length | Landing prose reads well; panel text runs long in the 480 px drawer | Cap readable text at ~68ch inside panels |

## 11. Colour

**Contrast measured, not asserted** (WCAG relative-luminance probe against the token values):

| Pair | Ratio | AA 4.5:1 |
|---|---|---|
| Button primary, default (`#006699` on white text) | 6.25 | PASS |
| Button primary, **hover** (`#0e98d9` + white) | 3.22 | FAIL |
| `ErrorState` text on `bg-state-error/10` | 3.97 | FAIL |
| `Badge` success / destructive on `/10` | 2.82 / 3.97 | FAIL |
| `Toast` success / warning / info on `/10` | 2.82 / 2.75 / 2.77 | FAIL ×3 |
| `Input` placeholder `surface-400` on `surface-50` | 2.45 | FAIL |
| `surface-500` metadata on `surface-100` | 4.34 | FAIL (borderline) |
| `CardDescription` `surface-600` on `surface-50` | 7.24 | PASS |
| Offline strip `state-error` on white text | 4.83 | PASS |
| Landing white on `surface-950 #020617` | 20.17 | PASS |
| Dark-mode status tints on `/10` over `#121211` | 5.95–9.36 | PASS ×4 |
| **Dark mode: `bg-surface-950` resolves to `#ffffff` under `text-white`** | **1.00** | **Total failure — invisible text** |

Two systemic findings, both P0 for a design brief to own:

- **UX-108 — the light-mode status formula is broken.** Every status surface built as
  `text-state-X on bg-state-X/10` (`ErrorState.tsx:69`, `Badge.tsx:56-57`, `Toast.tsx:74-77`) lands
  between 2.75:1 and 3.97:1 in light mode while the identical formula passes in dark mode. The
  `state-*` migration is dark-safe and light-failing. Fix by introducing `--state-*-subtle` text
  pairs rather than tinting a light value over white.
- **UX-109 — the dark-mode landing guard cannot match.** `index.css:373`
  `.dark main[class*="bg-surface-950"] { --surface-950: #020617; … }` was written to stop
  white-on-white landing text, but every `<main>` in the app uses `bg-surface-50/100` or no background
  class; the dark editorial surfaces are `<div>`s (`PublicLayout.tsx:55`, `Landing.tsx:77`) and 362
  `bg-surface-950` occurrences include none on a `<main>`. In a dark-resolving session `--surface-950`
  becomes `#ffffff`, so the public shell and landing compute to 1.00:1 and the always-dark mobile
  drawer to 1.74:1. Evidence is DOM/CSS-static; **TBD: browser confirmation** — a headless render was
  not run in this session (UX-D1 in §25).

**Semantic use.** Surfaces: `surface-*` 50–900 only. Status: `state-*`. Accents: `fynbos-*`. Brand:
`primary-*`. Raw `slate-*`/`zinc-*`/`white`/`black` are prohibited by AGENTS.md §7 and are still
present in the shell and in four `ui/` components (UX-014).

**Non-colour redundancy (UX-110).** Where colour encodes meaning, pair it with an icon or a text
token. `ConfidenceBadge`, `DataFreshnessPill`, `SourceBadge`/`ProvenanceBadge`
(`LIVE | SOURCE-BACKED | ESTIMATED | UNAVAILABLE`) already do this; the map choropleths do not and
need a legend with pattern or value labels.

**Provenance palette is a product surface, not a decoration.** The four badge statuses are the visual
form of [01 PRD-FR-028](./01-PRODUCT-REQUIREMENTS.md). Any new numeric surface must adopt one of the
four or show "not recorded".

## 12. Component Inventory

`src/components/ui/**` = 47 files (46 `.tsx` + `index.ts`), 5,232 lines; the barrel re-exports **35**
(corrected from 46 files / 34 re-exports; FACT 2026-10-08, measured against **HEAD** because five
`src/components/ui/*.tsx` files are mid-edit by another agent — `git show HEAD:src/components/ui/index.ts | grep -c '^export'` → 35).
"Consumers" counts files
outside `ui/` importing the component. Full detail lives in the component files; this is the
selection contract.

| Component | Purpose | Variants / props | States | Existing location | Consumers |
|---|---|---|---|---|---|
| `Button` | Every action | 7 variants, 4 sizes, `loading`, `asChild` | default/hover/focus/active/disabled/loading | `ui/Button.tsx` | 96 |
| `Input` | Text entry | none | focus ring, placeholder | `ui/Input.tsx` | 20 |
| `Textarea` | Long text | none | focus | `ui/Textarea.tsx` | 5 |
| `Badge` | Status chips | 5 incl. `success`, `destructive` | — | `ui/Badge.tsx` | 10 |
| `Card` | Surface container | 6 parts, no variants | `focus-within` ring | `ui/Card.tsx` | 37 |
| `Dialog` | Modal | — | open/closing | `ui/Dialog.tsx` | 8 |
| `AlertDialog` / `ConfirmDialog` | Destructive confirm | `variant default\|destructive`, `isLoading` | pending | `ui/*.tsx` | 9 |
| `EmptyState` | Zero results | `icon`, `title`, `description`, `action` (+ legacy props) | — | `ui/EmptyState.tsx` | 4 |
| `ErrorState` | Failure with retry | `error`, `onRetry` | retry | `ui/ErrorState.tsx` | 5 |
| `Skeleton` / `SkeletonBlock` | Loading placeholder | size/lines/rounded | pulse (motion-aware in `SkeletonBlock`) | `ui/Skeleton*.tsx` | 7 / 3 |
| `Toast` + `Toaster` + `useToast` | Transient feedback | 5 variants; CVA | viewport responsive | `ui/Toast*.tsx`, `ui/useToast.tsx` | 39 |
| `Tabs` | Sectioned content | Radix | selected | `ui/Tabs.tsx` | **0** |
| `Table` | Data grid | 8 parts | — | `ui/Table.tsx` | **0** |
| `Select`, `Checkbox`, `Switch`, `RadioGroup(via Dropdown)`, `Slider` | Controls | Radix | checked/disabled | `ui/*.tsx` | 0 / 0 / 1 |
| `Sheet`, `Drawer`, `DropdownMenu`, `Tooltip`, `Separator`, `Label`, `Breadcrumb` | Structure | Radix | — | `ui/*.tsx` | **0 each** |
| `Progress` | Task progress | `value` | — | `ui/progress.tsx` | 1 (hand-rolled; `@radix-ui/react-progress` is not a dependency) |
| `Spinner` | Inline loader | 3 sizes | — | `ui/Spinner.tsx` | **0**, and no accessible name |
| `ProvenanceCard`, `SourceBadge`, `ConfidenceBadge`, `DataFreshnessPill`, `DataStatusBanner`, `PermissionToggle`, `ConnectionDashboard` | Domain widgets | see files | live/degraded | `ui/*.tsx` | 1–10 |
| `GuidedTour`, `OnboardingFlow` | Orientation | steps | step dots | `ui/*.tsx` | 1 each (`OnboardingFlow` is a11y-correct, `GuidedTour` is not) |
| `AnimatedSection`, `TiltCard`, `DepthCard`, `FloatingElement`, `ScrollScene`, `MapFlythrough`, `WebGLBackground`, `ObservedChartContainer` | Landing/decoration | motion; **raw WebGL, not three.js** (CORRECTION 2026-10-08: this row named "three.js" as a dependency. `three` is absent from `package.json` and `Grep` for `from 'three'` returns zero hits repo-wide; `WebGLBackground.tsx:42-44` imports only React, `@/lib/utils` and `motion/react`) | — | `ui/*.tsx` | mostly 0 outside landing |

**Inventory health (UX-111).** 19 of 45 primitives have **zero** consumers. The largest unused set is
exactly the set a data-dense app needs (`Table`, `Tabs`, `Select`, `Checkbox`, `Sheet`, `DropdownMenu`,
`Tooltip`, `Separator`, `Label`, `Breadcrumb`). The design-system problem is therefore not absence —
it is non-adoption, which is why 158 `<input>` elements bypass the 58 `ui/Input` usages and four tab
strips re-implement `Tabs` by hand.

**Proposed components (PROPOSED).** `Forbidden` / `Unauthorized` (§18), `SuccessState` (§20),
`FormField` + `ErrorSummary` (§14), `DataTable` with `aria-sort` + virtualisation (§15), and a real
`NotFound` ([03 §3](./03-APP-FLOW.md)).

## 13. Interaction States

| Component | default | hover | focus | active | disabled | loading | success | warning | error |
|---|---|---|---|---|---|---|---|---|---|
| `Button` primary | `bg-primary-600 text-white` | `bg-primary-500` — **3.22:1, fails AA** | `ring-2 ring-focus-ring` | `scale-[.98]` | `opacity-50 cursor-not-allowed` | `Loader2` + `aria-busy`, `pointer-events-none` | not a button state — see §20 | n/a | `variant="destructive"` |
| `Input` | `bg-surface-50 border-surface-200` | — | `ring-2` + `border-primary-500` | — | `opacity-50` (peer-disabled via `Label`, which is unused) | — | `border-state-success` (not implemented) | `border-state-warning` (n/i) | `border-state-error` + message (rarely wired) |
| `Card` | `bg-white border-surface-200` | interactive cards add `hover:border-primary-500` | `focus-within:ring-2` | — | — | skeleton replaces content | — | — | `ErrorState` inside |
| `Tabs` trigger | `text-surface-600` | `text-surface-900` | ring | — | `opacity-50` | — | — | — | — |
| `Toast` | variant tint + icon | close appears | close on focus | dismiss | — | n/a | `variant success` | `variant warning` | `variant destructive` |
| Map tool button | icon, `bg-surface-80/70` | brightens | ring (unverified) | **selected** state is `bg-primary-500` | guest: currently *not* disabled (UX-112) | progress in-panel | result badge | degraded badge | error toast |
| Layer toggle | eye icon | — | ring | — | — | tile reload | — | stale data | source offline |
| Switch / Checkbox | Radix | — | `ring-2` | thumb shift | `opacity-50` | — | — | — | — |

**Cross-cutting rules (UX-113..116).**
- Focus must always be visible with a single convention. Today two exist (`ring-focus-ring` in `ui/`,
  raw `outline-[var(--focus-ring)]` on public surfaces). Pick the ring; document it.
- Any control that triggers a request needs a busy state; `Button` has one, so use it — do not
  invent a spinner (the repo has five hand-written spinners plus a `Spinner` with zero consumers).
- Disabled must never be the only signal that an action is unavailable; pair it with a reason
  (`title`/tooltip/inline note). This is the guest-write case from FLOW-001.
- Selected vs hover vs focus must be three visually distinct treatments on the tool strip.

## 14. Forms

**There is no form infrastructure.** `package.json` contains no form library (`react-hook-form`,
`yup`, `formik` — none present), `useForm` appears in 0 files, and `zod ^4.6.5` is imported in exactly
one place: `src/mcp/capewiseMcpServer.ts:63`, i.e. server-side MCP tool validation only. Everything
else is per-page `useState` plus native HTML validation.

Measured reality across `src/**/*.tsx`:

| Signal | Count | Meaning |
|---|---|---|
| native `<label>` | 229 | Labels exist and are hand-written |
| `htmlFor` | 136 | ~59 % association rate |
| `ui/Label` usage | **0** | The primitive is dead code |
| native `<input` vs `ui/Input` | 158 vs 58 | 73 % bypass the primitive |
| `required` | 88 | Native constraint validation |
| `aria-required` | **0** | Required fields are never announced |
| `aria-invalid` | **1** | Only `ParametricBufferPanel.tsx:233` announces invalidity app-wide |
| `aria-describedby` | 11 | Error↔field linkage is rare |
| error-styled text | 377 | Error copy is everywhere but unassociated with its control |

Requirements:

- **UX-120** Every field: `<label htmlFor>` (or `ui/Label`), `aria-required` where required,
  `aria-invalid` on failure, `aria-describedby` pointing at the message id.
- **UX-121** One submit path per form: pending → success or field errors. No form may show a success
  toast for a write that failed (the seat-allocation case, [03 FLOW-003 E1](./03-APP-FLOW.md)).
- **UX-122** Duplicate submission prevented by disabling during in-flight (`Button loading` exists —
  `ConfirmDialog` already does this correctly and `preventDefault()`s to stay open while pending).
- **UX-123** A form with more than one field renders an error summary at the top on submit failure,
  linking to each field. No such component exists yet (PROPOSED `ErrorSummary`).
- **UX-124** Keyboard: Enter submits single-field search forms and must never submit a
  multi-field form accidentally; Escape closes overlays; focus returns to the trigger.
- Business logic must leave the design system: `PermissionToggle.tsx:86-96` performs its own `fetch`
  POST inside a `ui/` component — move it to a hook.

## 15. Data-Dense Screens

The screens that carry the product: `/app/map` right drawer, attribute table, `DealsPage` grid,
`ComparePage`, `ProjectsPage`, `CadastreDataTableDrawerModal`, `SourcesPage`, `TenantUsersPage`.

| Concern | Today | Requirement |
|---|---|---|
| Table primitive | `ui/Table.tsx` exists with 8 parts and **0 consumers** | Adopt it for the four real grids — UX-125 |
| Sorting | `[&:has([role=checkbox])]:pr-0` styling only; no `aria-sort` | Header buttons must set `aria-sort` and announce the direction |
| Row semantics | No `caption`, no `scope` enforcement | `caption` (may be `sr-only`), `th scope="col"`, `th scope="row"` for erfs |
| Sticky header | None | Required on any grid taller than one viewport |
| Virtualisation | None; lists render fully | >100 rows must virtualise (AGENTS.md §F); attribute grid already carries `AttributeTableColumn` metadata for width/format/sort/filter |
| Pagination | Municipal tile route limits (500), `erfs` limit 500; Firestore lists are unbounded client-side | Offset pagination for bounded tables, cursor for streams (§02) |
| Bulk actions | Deals board select-all + batch advance | Must state the count and the target tenant before applying |
| Filters | Client-side text/status filters over whole collections | Push filters server-side once collections grow; today a filter is a memory operation |
| Numeric alignment | Mixed | `tabular-nums`, right-aligned, mono for coordinates |
| Empty vs forbidden | Both render as blank lists | Distinct (§16, §18) |
| Responsive | Cards on mobile, tables otherwise | Grids need a card fallback under `md`, not horizontal scroll |

## 16. Empty States

`ui/EmptyState.tsx` is correct and accessible (`role="status"`, `aria-live="polite"`, icon/title/
description/action) with 4 consumers out of ~40 authenticated screens.

| Empty kind | Copy pattern | Example to fix |
|---|---|---|
| No data yet (own fault) | "No {objects} yet" + primary action | `/app/drawings`, `/app/saved-maps` already use `EmptyState` ×3 |
| No result from a query | "Nothing matched {query}" + the query echoed + broaden/escape route | Omnisearch, sources catalogue |
| No data connected (system fault) | "This dataset is not connected yet" + source name + last check | `/app/areas` does this well ("No area datasets connected yet.", `AreaIndexPage.tsx:88`) — keep it as the pattern |
| Not permitted | Must **not** be an empty state | §18 — today it is |

Rule **UX-126**: an empty state always names the object, the scope (tenant/project/owner) and the next
action. Never a bare "No results."

## 17. Loading States

| Surface | Current | Requirement |
|---|---|---|
| App boot | Inline boot shell in `index.html:106-116` | Keep; it is the only pre-hydration status |
| Auth not ready | Full-screen spinner in `AppLayout.tsx:112-124` with raw `border-emerald-500` | Token-based; state the wait ("Signing you in…") |
| Route suspense | Three different fallbacks (`App.tsx:132-139`, `AppLayout.tsx:359-366`, `App.tsx:241-245`) | One shared `LoadingFallback` — UX-103 |
| Content blocks | `Skeleton` (7) and `SkeletonBlock` (3); `SkeletonBlock` respects reduced motion but has **no role/aria**, `Skeleton` has both | Merge into one primitive that keeps the accessible name *and* the reduced-motion behaviour — UX-127 |
| Map canvas | Deferred mount (`setTimeout` 50 ms) and basemap reveal 120 ms | Acceptable; must not be perceived as blank-at-first-paint |
| Long operations (agent, tiles, reports) | Spinner or nothing | Progress with `role="progressbar"` + `aria-valuetext`; `ui/progress.tsx` lacks `aria-valuetext` |
| Slow network | Nothing | **No "taking longer than expected" surface exists anywhere** (0 matches) — §25 risk |

## 18. Error States

`ui/ErrorState.tsx` (`role="alert"`, `aria-live="assertive"`, coerces `string | Error`, optional
`onRetry`) is the best-covered of the ten states, with 5 consumers, plus `useToast` at 39 files and a
global `ErrorBoundary` (`main.tsx:92-140`).

| State | Exists? | Gap |
|---|---|---|
| Error (request failed) | Yes | Light-mode contrast fails (§11); retry only where `onRetry` was passed |
| Unauthorized (not signed in) | **No component** | Guards respond with `<Navigate to="/sign-in">`; nothing explains itself in place |
| Forbidden (signed in, not allowed) | **No component** | `RBACGuard` fallback is `null` — denied UI silently vanishes, which is precisely the confusion the admin screens exhibit ([03 §13](./03-APP-FLOW.md)). PROPOSED `Forbidden`, wording per §23 — UX-128 |
| Not found | **No view** | `*` → `/` silently relocates the user; unknown `/app/*` should render an in-shell `NotFound` |
| Offline | Shell strip only | `useNetworkStatus` is used by 2 files; no route-level offline UI |
| Server failure | Toast or nothing | Must map the structured `{code, message}` contract ([02 §18](./02-TECHNICAL-REQUIREMENTS.md)) to a human sentence |
| Boundary crash | Yes | `ErrorBoundary` prints the raw error and full `componentStack` to the end user in a `<details>`, uses four raw hex values, has no `role="alert"` and no focus management — conflicts with AGENTS.md §J. Highest-severity a11y/tonality defect in the shell — UX-129 |

## 19. Destructive Actions

- The sanctioned pattern is `ConfirmDialog variant="destructive"`: controlled `open/onOpenChange`,
  `isLoading` → `aria-busy` + disabled buttons + `preventDefault()` so the dialog survives the
  pending state. It is used on `SavedMapsPage` and drawing/annotation deletes.
- Repo-wide, there are **zero** native `window.alert/confirm/prompt` calls (three grep hits are all
  comments) — this is a genuine, verified strength worth preserving as a lint rule.
- Requirements **UX-130**: a destructive action names the object and the blast radius ("Delete this
  saved map? 3 shared links stop working"); never relies on colour alone; the confirm button is the
  only `state-error` element in the dialog; destructive controls are never icon-only and never the
  default focus target on open.
- Known violations to fix: `WorkspacesPage` seat dialog is a hand-rolled fixed overlay with no
  `role="dialog"`, no focus trap and no Escape (`:331-375`); `DashboardPage`'s create-project modal is
  the same (`:98-154`). Both should be `Dialog`/`ConfirmDialog`.

## 20. Feedback and Notifications

| Channel | Mechanism | Limits / behaviour | Rule |
|---|---|---|---|
| Toast | Radix `react-toast` + `useToast` | `TOAST_LIMIT = 3`, `TOAST_REMOVE_DELAY = 5000`, viewport `md:max-w-[420px]`, mobile full width | Nothing critical may live only in a toast (UX-131) |
| Toast overflow | `slice(0, 3)` in `useToast.tsx:90` | 4th+ toast is silently dropped while its dismiss timer keeps running | Fix the limit or add a "show all" affordance — UX-132 |
| Toast close control | `Toast.tsx:117` | 32 px target and `opacity-0` until hover/focus | 44 px and always visible on touch — UX-130 |
| Inline banner | `DataStatusBanner` (4 variants, `role=alert/status`, `aria-live=polite`) | Colours are raw `rose-*`, `amber-*`, `emerald-*` | Move to `state-*` tokens; `role` per severity |
| Persistent status | Shell connectivity badge + offline strip | The `'checking'` branch is unreachable | Either assign the state or delete the UI |
| Success surface | No `SuccessState` exists | Success = toast, `Badge variant="success"`, or inline `CheckCircle` | PROPOSED `SuccessState` for create/save flows, stating what was written and where — UX-133 |
| Notifications centre | Bell navigates to `/app/watchlists`; badge from a `match_logs` `onSnapshot` | It is an affordance, not a popover | Label it "Watchlist matches" so the icon does not promise a message list — UX-134 |
| Agent stream | SSE steps in the intelligence rail | Each step needs its own status; no announcement contract exists | See §22 and OQ-F10 in [03 Appendix A](./03-APP-FLOW.md) |

## 21. Responsive Design

Verified breakpoint behaviour, and what each viewport class means for the workstation.

| Viewport class | Real width behaviour | What works | What breaks | Requirement |
|---|---|---|---|---|
| Small mobile (~320–390 px) | `sm:` inactive; base styles only. Raw CSS `@media (max-width:390px)` exists for map controls (`index.css:321`) | Skip link, drawer nav, stacked panels, full-width toasts | The right drawer's `min 420` cannot fit; tri-panel collapse is `react-resizable-panels`-driven, so a parcel with a 420 px minimum at 375 px overflows or clips — **TBD: measured behaviour** (same open question as [03 OQ-F11](./03-APP-FLOW.md)) | UX-140: below `sm`, every panel becomes a full-screen sheet with its own close; no horizontal scroll inside the canvas region |
| Large mobile (~414–480 px) | `sm:` engages at 640 px? No — `sm` is Tailwind's 640 px, so 414–480 still renders base styles | Header actions at 44 px | Two-up card grids mis-time their collapse because authors assume `sm` ≈ "phone landscape" | UX-141: treat `sm:` as ≥640 px only; do not use it for "small phone" fixes |
| Tablet (~768–1024 px) | `md:` engages: sidebar appears | Full shell + panels | `md` is also the sidebar threshold, so a portrait tablet gets the desktop chrome with touch input | UX-142: at `md`, verify tool-strip target sizes on touch |
| Laptop (~1280–1440 px) | `lg:` engages in a few places (144 uses) | Primary workstation width; tri-panel comfortable | The right drawer at 480 px + left rail + canvas leaves ~500 px of map at 1280 px — workable, but buffer/measure results can be off-screen | UX-143: canvas must retain ≥50 % of viewport width with both panels open |
| Wide desktop (≥1920 px) | `xl:` used in only 5 files; `2xl:` in none | Everything fits | No max-width on the canvas region means map controls drift far from content; cards stretch | UX-144: introduce a content max-width for non-canvas screens at `xl` |
| `xs:` | 1 use (`AppLayout.tsx:257`) | — | The variant **does not exist** (no `--breakpoint-xs`), so the class is a silent no-op | Delete it or define the breakpoint — UX-145 |

Motion and responsiveness: `prefers-reduced-motion` is honoured by `MotionConfig` and by
`useReducedMotion` in 10 files, but CSS animations (`animate-pulse/spin/bounce/ping`, the landing
shimmer classes, `transition-all duration-300`) run regardless (§9, UX-013).

## 22. Accessibility

**Target: WCAG 2.2 AA as the product baseline (PROPOSED — no explicit target exists in the repo).**
Lighthouse reports accessibility 100 on the landing page and the app map QA report measured desktop
performance against a ≥80 target; neither document states an accessibility conformance level, so this
brief proposes AA rather than describing it as settled.

| Area | Evidence today | Gap to close | Priority |
|---|---|---|---|
| Landmarks | `<main id="main-content" role="main" tabIndex={-1}>` in `AppLayout.tsx:357`; public `<main>` lacks `role` and a background class | Redundant `role="main"` on a native `main` is harmless; the skip-link target has no `:focus` style so focus arrives invisibly | P2 |
| Skip links | 2 (both shells) | — | OK |
| Focus visibility | 893 `focus-visible` uses; one `focus-ring` token | Two competing focus conventions (§7); `ToastClose` invisible until hover | P1 |
| Keyboard operability | Radix dialogs/sheets/menus trap focus and close on Escape | `GuidedTour` and `OnboardingModal` are non-Radix (no `role=dialog`, no Escape); `WorkspacesPage` and `DashboardPage` modals hand-rolled; ~20 floating surfaces vs 10 declaring dialog semantics | P1 |
| Labels | 229 native labels, 136 `htmlFor` | 59 orphan labels; `ui/Label` unused | P1 |
| Required / invalid | `required` 88 | `aria-required` 0, `aria-invalid` 1, `aria-describedby` 11 | **P0 for forms** |
| Error communication | `role=alert` 15, `aria-live` 30 | Errors render adjacent to fields without association; `ErrorBoundary` prints a stack with no `role` and no focus move | P1 |
| Contrast | §11 table: 9 measured failures incl. a 1.00:1 dark-mode case | Light-mode status tints; primary hover; placeholder; **the landing inversion guard that can never match** | **P0** |
| Screen readers | 538 `aria-label`, 84 `sr-only`, roles on 13 kinds of widget | Tabs lack `role="tablist"` pairing on 4 screens (the primitive exists unused); no `aria-live` contract for the agent stream or map results; SVG map canvas has no text alternative | P1 |
| Reduced motion | Three mechanisms, partially redundant | CSS animations escape all three; 3 files import a different motion package the provider cannot govern, including `SignInPage` | P1 |
| Touch targets | 343 `min-h-[44px]`, 97 `min-w-[44px]` | `ToastClose` 32 px; map tool strip and layer toggles unverified on touch | P2 |
| Non-colour signalling | `ProvenanceBadge`, `ConfidenceBadge` pair colour with icon+text | Choropleth layers and status dots are colour-only | P1 |
| Automation | `scripts/qa/axe-diag.mjs` and `scripts/run-map-lighthouse-a11y.ts` exist | **Neither is wired to an npm script or to CI.** CI runs eslint, tsc, build, quality regression — there is no accessibility gate at all | **P0 as a gate** |
| Lint enforcement | `eslint-rules/` has three Firestore-related local rules | Zero token or a11y lint rules; `eslint.config.js` and `eslint.config.ts` are both tracked and divergent | P2 |

## 23. Content Design

CapeWise's content is statutory-adjacent. Wording is a correctness surface, not a cosmetic one
([01 PRD-BR-003/004](./01-PRODUCT-REQUIREMENTS.md)).

| ID | Rule | Wrong | Right |
|---|---|---|---|
| UX-301 | Buttons name the outcome, in the object's noun | "Submit", "OK" | "Add to deal", "Save drawing", "Generate dossier" |
| UX-302 | Never imply a statutory result the system cannot grant | "Compliant with primary rights. Proceed to architectural elevation review." (today emitted from a template at `PlanningScreeningService.ts:163`) | "Indicative rights per DMS2015 SR1 — confirm with a land-use scheme search" |
| UX-303 | Absence is stated, never faked | blank cell, `0`, a default `500` m² | "Not recorded — source: CoCT Open Data, checked 2026-10-07" |
| UX-304 | Every derived figure names its method and date | "Market value R 2,100,000" | "Comparable-adjusted estimate, R 2.1 m, from 3 sales within 800 m, roll value not available" |
| UX-305 | Provenance uses the four fixed labels only | "live-ish", "approx" | `LIVE` · `SOURCE-BACKED` · `ESTIMATED` · `UNAVAILABLE` (the `ProvenanceBadge` vocabulary) |
| UX-306 | Errors: what happened, what it means, what to do — one sentence each | "Failed to fetch" | "The cadastral service did not respond. Your buffer is still on screen. Try again." |
| UX-307 | Confirmations state the blast radius | "Are you sure?" | "Delete this saved map? 2 shared links stop working." |
| UX-308 | Empty states name scope | "No results" | "No erf matches “Cif 1029” in the Western Cape roll. Search by address instead." |
| UX-309 | No marketing claims in the product shell | Footer "100% Online" with no health source (`PublicLayout.tsx:152`) | Derive the copy from `ConnectionHealthContext`, or drop it |

Register: sentence case for headings, `erf` lowercase in prose but `Erf 1029` as an identifier, ZAR as
`R 1,450,000`, coordinates as `[18.4241, -33.9249]` with the order stated once per surface, areas as
`480 m²`, dates ISO `2026-03-31` in tables and `31 March 2026` in prose. Never promise
"Approved", "Guaranteed" or "Compliant".

## 24. Screen-Level Design Specification

One spec per major surface. `Related flow` IDs are defined in
[03 §9](./03-APP-FLOW.md).

### UX-201 — Landing (`/`)

| Field | Specification |
|---|---|
| Purpose | Prove the product in one screen and route to the map or sign-in |
| Primary actor | Guest |
| Primary action | "Open the map" → `/app/map` |
| Secondary actions | Sources catalogue, sign in, register organisation |
| Information hierarchy | Hero claim → live GIS card (the only real data) → workflow strip → personas → pricing → footer |
| Key components | `HeroSection`, `SpatialWorkflowStrip`, `LiveMvpGisCard`, `SectionDivider`, `WebGLBackground`, `DataStatusBanner` |
| States | Static; lazy sections Suspense; no error state (content is hardcoded) |
| Responsive | Dark editorial shell; `md:` nav/desktop header vs mobile nav mirror |
| Accessibility | Skip link present; focus uses raw `outline-[var(--focus-ring)]` (second convention); **dark-mode inversion risk UX-109**; "100% Online" is unverified copy (UX-309); rate factors are hardcoded inline (`LiveMvpGisCard.tsx:105,121,137`) |
| Related flow | FLOW-001 |

### UX-202 — Sign in / sign up (`/sign-in`, `/sign-up`)

| Field | Specification |
|---|---|
| Purpose | Reach a session with minimum friction |
| Primary actor | Guest |
| Primary action | "Sign in" |
| Secondary actions | "Continue with Google", "Forgot password", link to sign-up |
| Information hierarchy | One card, email → password → submit → alternatives |
| Key components | `Button`, `Input`, `Label`(unused), inline alert |
| States | `isLoading`/`isGoogleLoading` disable + busy; credential alert + diagnostics panel; already-signed-in redirects to `state.from` |
| Responsive | Single column, `max-w-md` |
| Accessibility | Errors are field-adjacent but unassociated (`aria-invalid` 0); `SignInPage.tsx:54` imports from `framer-motion` outside the reduced-motion provider |
| Related flow | FLOW-002 |

### UX-203 — Onboarding (`/auth/onboard`)

| Field | Specification |
|---|---|
| Purpose | Attach a tenant or create one, then land in the workbench |
| Primary actor | AU (any signed-in user) |
| Primary action | "Create workspace" / "Join" / "Redeem invite" |
| Secondary actions | Skip to map |
| Information hierarchy | One decision at a time: detected invite → join or create → preferences (optional, and ignored server-side) → progress → done |
| Key components | `OnboardingFlow` (correct `role=dialog`, `aria-modal`, Escape, step dots), `WorkspaceListSkeleton`, `OnboardStepper` (the only file using `xl:`) |
| States | Loading ×3 skeletons, 401/403 screens, error simulation panel gated on dev mode |
| Responsive | Renders outside `AppLayout`, so no shell chrome — deliberate |
| Accessibility | Best-in-repo overlay semantics; form fields still lack `aria-required` |
| Related flow | FLOW-002, FLOW-003 |

### UX-204 — Map workstation (`/app/map`)

| Field | Specification |
|---|---|
| Purpose | The decision unit: parcel, value, rights, risk, provenance |
| Primary actor | Guest → analyst |
| Primary action | Resolve a parcel (search or click) |
| Secondary actions | Toggle/filter layers, draw/buffer/measure, bookmark, add to compare, ask the agent, save map, export |
| Information hierarchy | Canvas (largest, centre of gravity) → left rail (search/layers/filters/bookmarks/projects) → right drawer (parcel detail, tabbed) → bottom dock tool strip → intelligence rail |
| Key components | `WorkspacePanelLayout`, `LeftDiscoveryRail`, `RightDetailDrawer` (301 kB chunk), `DrawControl`, `SiteMeasurementHUD`, `ParametricBufferLayers`, `SelectionHighlightLayers`, `CompareTray`, `UnifiedIntelligenceRail`, 15 lazy drawers |
| States | Deferred canvas mount, WebGL fallback screen, tile loading, offline strip, degraded banner, impersonation banner, guest write refusal (**missing** — currently silent), agent streaming per step |
| Responsive | **No sidebar on desktop map routes** (UX-102); mobile drawer only below `md`; panels min 420 px which breaks small phones |
| Accessibility | Canvas has no text alternative; tool strip is icon-only without tooltips (`Tooltip` unused); z-index stack uses `z-40/z-50` literals because the token scale does not compile |
| Related flow | FLOW-001, FLOW-005, FLOW-006, FLOW-007, FLOW-014 |

### UX-205 — Parcel dossier (`/app/parcel/:parcelId`)

| Field | Specification |
|---|---|
| Purpose | A single defensible record for one erf |
| Primary actor | Analyst |
| Primary action | Add to compare / bookmark |
| Secondary actions | Print PDF, jump to map, create project, add note/observation/lead |
| Information hierarchy | Identity → valuation & rates → zoning → environmental/risk → comparables → transactions → notes → provenance |
| Key components | 9 tab buttons (not `Tabs`), `ProvenanceCard`, `ValuationExplainPanel`, `EnvironmentalSummaryCard`, hand-rolled breadcrumb, `ErrorState`, 7 skeleton groups |
| States | Loading, error (`ErrorState:306`), missing-field ("Not available from source"), fixture-mode notice, transaction list empty |
| Responsive | Tabs wrap; cards stack below `md` |
| Accessibility | Tab semantics missing (UX-125); `transactions: []` renders as an empty table instead of "no transactions available (source TBD)" (UX-303) |
| Related flow | FLOW-007, FLOW-011 |

### UX-206 — Compare (`/app/compare`)

| Field | Specification |
|---|---|
| Purpose | Rank ≤4 candidates on weighted criteria |
| Primary actor | Analyst |
| Primary action | Adjust weights → read ranking |
| Secondary actions | Remove item, clear, export CSV, jump to map |
| Information hierarchy | Item columns → weight controls → per-criterion rows → totals |
| Key components | `CompareTray` (global), `LiveCompareColumn` (calls the legacy `calculateValuation` — a known divergence), `EmptyState` ×3 |
| States | Empty tray, partial data, weight change recompute |
| Responsive | Columns need horizontal space; on narrow screens must become a stacked per-item card list |
| Accessibility | No `aria-sort`; weight sliders need value announcements; composite score has no v1 definition ([01 §7](./01-PRODUCT-REQUIREMENTS.md)) |
| Related flow | FLOW-008 |

### UX-207 — Deals pipeline (`/app/deals`)

| Field | Specification |
|---|---|
| Purpose | Track acquisition from lead to close |
| Primary actor | Analyst / acquisition lead |
| Primary action | Advance a deal's stage |
| Secondary actions | Batch advance, locate on map, export CSV/JSON/GeoJSON, select all |
| Information hierarchy | Stage columns → deal cards → aggregates → demo-fixture banner |
| Key components | Kanban board + grid toggle, `Button`, `Badge`, `ConfirmDialog`, `useDeals` |
| States | Loading, empty, fixtures banner (labelled, excluded from totals — the repo's disclosure model), 13 error refs |
| Responsive | Board horizontal scroll below `lg`; grid view is the mobile fallback |
| Accessibility | Drag reorder must have a keyboard alternative (dnd-kit supports it — verify it is enabled); stage changes need announcements |
| Related flow | FLOW-008 |

### UX-208 — Projects and project detail (`/app/projects`, `/app/projects/:projectId`)

| Field | Specification |
|---|---|
| Purpose | Container for a team's evidence and tasks |
| Primary actor | AU |
| Primary action | Add evidence |
| Secondary actions | Upload image, delete project, switch tab, open on map |
| Information hierarchy | Project name + status → tabs (overview, evidence, findings, attachments) → member activity |
| Key components | `useProjects`, `useProjectEvidence`, `useStorage`, `ErrorState` ("Project not found"), skeleton set |
| States | Loading, not found, empty evidence, upload progress, forbidden (missing) |
| Responsive | Tabs collapse to a select on small screens |
| Accessibility | Findings tab currently binds a hardcoded `propertyId="wcgp-1029"` — a content-correctness defect visible to the user (UX-304) |
| Related flow | FLOW-011, FLOW-016 |

### UX-209 — Planning observatory (`/app/planning`)

| Field | Specification |
|---|---|
| Purpose | Ten/eleven planning analyses over a selected geography |
| Primary actor | Planner |
| Primary action | Choose geography → read studio result |
| Secondary actions | Tune weights, simulate infrastructure, upvote/verify observation, generate/cancel report, print |
| Information hierarchy | Geography selector → studio tabs → result panel → provenance |
| Key components | 11 numbered tab buttons, `services/planning/*`, `DataStatusBanner` |
| States | `isLoadingStudios`, `studiosError`, in-tab empties, synthetic-fixture fallback (6 records) presented as a top-25 ranking |
| Responsive | Tab strip scrolls; result panels stack |
| Accessibility | Fixture-vs-live distinction is not visible to the user here (UX-305); stale-closure effect can display metrics for the previous geography (UX-304) |
| Related flow | FLOW-018 |

### UX-210 — Market analytics (`/app/analytics`)

| Field | Specification |
|---|---|
| Purpose | Area-level price and trend context |
| Primary actor | Analyst / investor |
| Primary action | Select region → read bands |
| Secondary actions | AI insight, run BigQuery, dry-run Python, export |
| Information hierarchy | Region → charts → insight → sandbox tabs |
| Key components | 11 skeletons, charts in `ObservedChartContainer` (unused elsewhere), terminal simulation |
| States | Loading, `data.simulated` surfaced (good), error strings in 12 places |
| Responsive | Charts need explicit container sizes; tab strip scrolls |
| Accessibility | Charts need text summaries/alternatives; a "simulated" flag must be visible, not only in the payload |
| Related flow | FLOW-009 |

### UX-211 — Library (`/app/library`)

| Field | Specification |
|---|---|
| Purpose | One entry point to five saved-object types |
| Primary actor | AU |
| Primary action | Switch tab (drawings, annotations, bookmarks, saved maps, watchlists) |
| Secondary actions | Search, deep link into each route |
| Information hierarchy | Tab counts → filtered list → item actions |
| Key components | 5 hooks, `EmptyState`, `?tab=` param |
| States | `isLoading` as an OR of five; **hook errors are never surfaced** — a silent failure surface |
| Responsive | Table→card fallback |
| Accessibility | Tabs lack semantics; `?tab=` must move focus to the panel |
| Related flow | FLOW-015, E-11 |

### UX-212 — Sources catalogue (`/sources`, `/sources/:sourceId`)

| Field | Specification |
|---|---|
| Purpose | Show where every number can come from |
| Primary actor | Guest, all |
| Primary action | Search sources |
| Secondary actions | Open detail, jump to map |
| Information hierarchy | Search → cards with status/freshness → detail (metadata, coverage, links) |
| Key components | `useSourceCatalog` (Firestore + local seed), `SkeletonBlock` ×3, local `EmptyState`, `ProvenanceCard` |
| States | Loading, empty, console-only fallback to seed |
| Responsive | Two-column list → single column |
| Accessibility | Status uses `emerald-*` raw rather than `state-*` |
| Related flow | FLOW-001 |

### UX-213 — Profile and preferences (`/app/profile`)

| Field | Specification |
|---|---|
| Purpose | Identity, avatar, map defaults, notifications, theme |
| Primary actor | AU |
| Primary action | Save |
| Secondary actions | Upload avatar, sign out, switch theme |
| Information hierarchy | Identity → map preferences → notifications → appearance → session |
| Key components | `useProfile`, `useLayerPreferences`, inline 3-way theme control (duplicate of `ThemeToggle`), `Input`/`Button` |
| States | `isSaving`, no initial `isLoading`, 20 error refs |
| Responsive | Form single column |
| Accessibility | Three-write fan-out (auth profile, `users/{uid}`, `user_profiles`) means a partial failure shows success (UX-121); avatar upload targets Firebase Storage which cannot work (§12, FLOW-016) |
| Related flow | FLOW-004, FLOW-011 |

### UX-214 — Tenant administration (`/app/team*`, `/app/roles*`, `/app/permissions`, `/app/settings`)

| Field | Specification |
|---|---|
| Purpose | Members, roles, permissions, org settings, consent |
| Primary actor | TA |
| Primary action | Invite member |
| Secondary actions | Change role, create/edit role, save settings, revoke key |
| Information hierarchy | Members → roles → permissions catalogue → settings tabs (general, security, privacy, API, customization) |
| Key components | `RBACGuard` (1 call site, `fallback=null`), `PermissionToggle`, `ConfirmDialog`, hand-rolled dialogs |
| States | Loading, empty, **Forbidden missing** (a `standard_user` sees admin screens as empty, not denied — UX-128), inline gate errors |
| Responsive | Settings tabs collapse |
| Accessibility | Silent-hide guards mean a keyboard user tabs into nothing; API-key mock trains users to trust a fake credential |
| Related flow | FLOW-012 |

### UX-215 — Platform administration (`/app/admin-*`)

| Field | Specification |
|---|---|
| Purpose | Operate every tenant |
| Primary actor | SA |
| Primary action | Impersonate user (support path) |
| Secondary actions | Create tenant, sync roles, allocate seats, read audit |
| Information hierarchy | KPIs → user/tenant tables → audit → diagnostics panels |
| Key components | `CreateUserModal`, `UserAuthSqlMismatchPanel`, `SoftDeleteManager`, `AuditTrail`, `ImpersonationBanner` |
| States | Infinite-spinner path for non-SAs on tenants, fabricated fallback rows on three screens, KPIs as static literals |
| Responsive | Wide tables; needs a card fallback |
| Accessibility | Numbers presented as facts with no source (UX-304); `Forbidden` absent |
| Related flow | FLOW-013, FLOW-015 |

### UX-216 — Diagnostics and source health (`/app/verification`, `/app/data-status`)

| Field | Specification |
|---|---|
| Purpose | Show what the platform believes about its own data and rules |
| Primary actor | AU (nav-hidden), engineer |
| Primary action | Run checks |
| Secondary actions | Recompute tiles, export role mask |
| Information hierarchy | Check groups → per-check status → last run → affected sources |
| Key components | `CheckCircle` list, static `SOURCES` manifest, `POST /api/recompute-tiles` |
| States | Pending checklist, pass, fail — no loading; "Run Validations" button has no `onClick` |
| Responsive | Single column |
| Accessibility | Fixture runs must never look like live checks — the pattern to copy is `NeighborhoodProfile.tsx:164`'s fixture notice |
| Related flow | FLOW-017 |

## 25. UX Risks

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| UX-D1 | Dark-resolving sessions may render the public shell white-on-white (guard selector can never match) | High (deterministic from CSS) | Critical — the marketing surface is unreadable | Browser-confirm, then fix the selector or the surface token — UX-109 |
| UX-D2 | Status colour system fails AA in light mode across `ErrorState`, `Badge`, `Toast` | Certain (measured) | High — the app's trust signals are unreadable | `--state-*-subtle` token pairs, then sweep — UX-108 |
| UX-D3 | A user acts on a synthetic or default value believing it statutory | High (five documented defaults) | Critical — reputational and decision risk | Provenance badges everywhere; kill the defaults ([05 §23](./05-BACKEND-SCHEMA.md), [06 §13](./06-IMPLEMENTATION-PLAN.md)) |
| UX-D4 | Guests press save-like controls that silently fail | High | Medium — trust lost before signup | Intercept with a sign-in prompt (UX-112) |
| UX-D5 | Admin screens read as "empty" when they mean "forbidden" | High | Medium | `Forbidden` component (UX-128) |
| UX-D6 | Success toasts for writes that failed | Medium (2 confirmed) | High — data believed saved | Truthful submit state (UX-121) |
| UX-D7 | Navigation unreachable on the default landing route (`/app/map`) | Certain | Medium | Restore a nav affordance (UX-102) |
| UX-D8 | No accessibility gate: axe scripts exist but run nowhere | Certain | High — regressions invisible | CI a11y step ([06 §15](./06-IMPLEMENTATION-PLAN.md)) |
| UX-D9 | 19 unused primitives → per-page reinvention → inconsistent states | Certain (already visible) | Medium | Adopt `Tabs`/`Table`/`Label` before adding surfaces (UX-111) |
| UX-D10 | Reduced-motion intent escapes CSS animations and a second motion package | High | Medium — vestibular harm | Single motion package + CSS media block |
| UX-D11 | Fonts unavailable offline/PWA (no `@font-face`) | Medium | Low–Medium | Self-host subsets |
| UX-D12 | Social preview image 404s and favicon/manifest colours contradict the brand token | Certain | Low (brand only) | Add the asset, align `manifest.json` to `#0e98d9` |

## 26. UX Validation Plan

Lightweight methods, ordered by cost. The design-system evidence in this brief came from static
analysis; the items marked "needs render" cannot be closed without a browser.

1. **Heuristic review** against §4 (UX-001..014) and §12–§20 — 90 minutes per major screen; record
   violations with file:line. This is how §25 was built.
2. **Task walkthrough** of the five primary loops: FLOW-005+007 (identify → value), FLOW-006 (buffer),
   FLOW-008 (compare/deal), FLOW-010 (dossier), FLOW-014 (agent). Count clicks and note every silent
   failure. Acceptance: no loop contains a step where the screen asserts something the data does not.
3. **Accessibility testing**: keyboard-only pass on FLOW-020; axe-core over 8 representative routes
   (`/app/map`, parcel, deals, compare, projects, settings, admin, sources); manual screen-reader pass
   on the agent rail and one form. **Needs render.**
4. **Contrast sweep** recomputing §11 after the token change; both themes, five viewport classes.
5. **Lighthouse** already has a baseline (landing P33/A100/BP100/SEO100, map P58); re-run as part of
   the existing `lighthouse-ci.yml` workflow rather than inventing a new harness.
6. **Analytics review** — only after consent gating is verified ([01 §19](./01-PRODUCT-REQUIREMENTS.md)
   records that no product KPIs exist, so this step is currently vacuous).

## 27. Design Acceptance Criteria

A screen or component is done when **all** of the following are observable, not asserted:

1. **Tokens**: surfaces use `surface-*` 50–900, status uses `state-*`, brand uses `primary-*`; zero raw
   hex, `slate-*`, `zinc-*`, `white`/`black` in the diff (UX-014). CI lint must fail otherwise —
   currently no such rule exists, so this criterion is aspirational until [06 §15](./06-IMPLEMENTATION-PLAN.md)
   lands.
2. **Contrast**: every text-on-background pair in the new or touched surface computes ≥4.5:1 in
   **both** themes; report the numbers, not a pass claim (UX-108/109).
3. **States**: the screen explicitly implements Loading, Empty, Error, and — where access is
   restricted — Forbidden, using `Skeleton`/`EmptyState`/`ErrorState`/`Forbidden` rather than bespoke
   markup (UX-012/128).
4. **Forms**: label association, `aria-required`, `aria-invalid` + `aria-describedby`, error summary,
   in-flight disabled submit, truthful success (UX-120..124).
5. **Overlays**: built on `Dialog`/`Sheet`/`Drawer`/`AlertDialog` — never a hand-rolled fixed div — so
   focus trap, Escape and return-focus come free (§19).
6. **Keyboard**: the screen's primary flow completes with keyboard only, with a visible focus ring on
   every step (UX-004/008).
7. **Motion**: nothing animates under `prefers-reduced-motion: reduce`, including CSS keyframes
   (UX-013).
8. **Provenance**: every number the screen shows is labelled `LIVE` / `SOURCE-BACKED` /
   `ESTIMATED` / `UNAVAILABLE`, or explicitly "not recorded" (UX-303..305).
9. **Language**: no statutory promise words; no unverified claims (UX-302/309).
10. **Targets**: 44 px minimum on every interactive control, including toast closes.
11. **Responsive**: verified at 375, 768, 1280 and 1920 with both panels open; canvas keeps ≥50 %
    width (UX-143).
12. **Evidence**: the PR/commit lists which of the twelve criteria were checked how, and names what
    could not be checked and why — per this repo's own governance
    (`AGENTS.md §10`, §18.6: an unrun check is never a pass).


## Appendix A — UX requirement register

Every `UX-*` identifier used in this document or referenced from [01](./01-PRODUCT-REQUIREMENTS.md),
[03](./03-APP-FLOW.md) and [06 §13](./06-IMPLEMENTATION-PLAN.md). `Existing` = already true in code;
`Rule` = a requirement this brief imposes; `Proposed` = not yet built.

| ID | Requirement | Kind | Section |
|---|---|---|---|
| UX-001 | Clarity before cleverness | Rule | §4 |
| UX-002 | Recognition, not recall | Rule | §4 |
| UX-003 | Visible system status at three levels | Rule | §4 |
| UX-004 | One control, one behaviour | Rule | §4 |
| UX-005 | Progressive disclosure with a visible next step | Rule | §4 |
| UX-006 | Low cognitive overhead on the primary path | Rule | §4 |
| UX-007 | Forgiving interaction | Rule | §4 |
| UX-008 | Accessible defaults | Rule | §4 |
| UX-009 | Density is designed | Rule | §4 |
| UX-010 | Colour is never the only signal | Rule | §4 |
| UX-011 | Prefer the primitive you already have | Rule | §4 |
| UX-012 | Never present an unearned state | Rule | §4 |
| UX-013 | Reduced motion is a user setting | Rule | §4 |
| UX-014 | Design tokens are the contract | Rule | §4 |
| UX-101 | Object screens use the existing Breadcrumb primitives or delete them | Rule | §6 |
| UX-102 | A navigation affordance exists on desktop map routes | Proposed | §6, §21 |
| UX-103 | One shared LoadingFallback across all three Suspense boundaries | Proposed | §6, §17 |
| UX-104 | Exactly one primary button variant per action | Rule | §7 |
| UX-105 | Metadata text uses surface-600, not surface-500 | Rule | §7, §11 |
| UX-106 | Monetary, area and coordinate values in mono with tabular figures | Rule | §7, §10 |
| UX-107 | Typography contract: three families, one base size, self-hosted | Rule | §10 |
| UX-108 | Status text-on-tint pairs reach 4.5:1 in light mode | Proposed | §11 |
| UX-109 | The dark-mode landing guard actually applies | Proposed | §11 |
| UX-110 | Colour never carries meaning alone | Rule | §11, §22 |
| UX-111 | Adopt existing ui/ primitives before adding markup | Rule | §12 |
| UX-112 | Guest write controls are disabled with a reason and offer sign-in | Proposed | §13 |
| UX-113 | One focus convention across shells and components | Rule | §13, §22 |
| UX-114 | Request-triggering controls use Button loading, never an invented spinner | Rule | §13, §17 |
| UX-115 | Disabled state always carries an explanation | Rule | §13 |
| UX-116 | Selected, hover and focus are distinct on the tool strip | Rule | §13 |
| UX-117 | Canvas interaction has a text alternative for its result | Proposed | §13 |
| UX-118 | No surface asserts a status it cannot observe | Rule | §20 |
| UX-119 | Provenance vocabulary is the four badge labels, everywhere | Rule | §11, §23 |
| UX-120 | Every field has label, aria-required, aria-invalid and aria-describedby | Rule | §14 |
| UX-121 | Submit states are truthful | Rule | §14 |
| UX-122 | Duplicate submission prevented by in-flight disabling | Rule | §14 |
| UX-123 | Multi-field forms render an error summary | Proposed | §14 |
| UX-124 | Keyboard behaviour defined per form | Rule | §14 |
| UX-125 | Real grids use ui/Table with aria-sort, caption, sticky header, virtualisation | Proposed | §15 |
| UX-126 | Empty states name object, scope and next action | Rule | §16 |
| UX-127 | One skeleton primitive with an accessible name and reduced-motion behaviour | Proposed | §17 |
| UX-128 | Forbidden and Unauthorized exist as components | Proposed | §18 |
| UX-129 | ErrorBoundary is token-styled, alerting, focus-managed, stack-free | Proposed | §18 |
| UX-130 | Destructive actions name object and blast radius | Rule | §19 |
| UX-131 | No critical information lives only in a toast | Rule | §20 |
| UX-132 | Toast overflow is not silent | Rule | §20 |
| UX-133 | SuccessState exists for create/save flows | Proposed | §20 |
| UX-134 | Bell is labelled as the watchlist destination | Rule | §20 |
| UX-140 | Below sm, panels become full-screen sheets | Proposed | §21 |
| UX-141 | sm: is treated as 640px and up only | Rule | §21 |
| UX-142 | Touch targets verified at md | Rule | §21 |
| UX-143 | Canvas keeps at least half the viewport width with panels open | Rule | §8, §21 |
| UX-144 | Content max-width for non-canvas screens at xl | Proposed | §21 |
| UX-145 | Remove the nonexistent xs: variant or define the breakpoint | Rule | §21 |
| UX-201 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-202 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-203 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-204 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-205 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-206 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-207 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-208 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-209 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-210 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-211 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-212 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-213 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-214 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-215 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-216 | Screen-level specification (§24 entry) | Rule | §24 |
| UX-301 | Buttons name the outcome | Rule | §23 |
| UX-302 | No implied statutory result | Rule | §23 |
| UX-303 | Absence is stated, never faked | Rule | §23 |
| UX-304 | Derived figures name method and date | Rule | §23 |
| UX-305 | Four fixed provenance labels only | Rule | §23 |
| UX-306 | Errors: what happened, what it means, what to do | Rule | §23 |
| UX-307 | Confirmations state the blast radius | Rule | §23 |
| UX-308 | Empty states name scope | Rule | §23 |
| UX-309 | No marketing claims in the product shell | Rule | §23 |
| UX-D1 | Dark-resolving sessions may render the public shell white-on-white | Existing | §25 |
| UX-D2 | Light-mode status colour system fails AA | Existing | §25 |
| UX-D3 | A synthetic or default value is acted on as statutory | Existing | §25 |
| UX-D4 | Guests press save controls that silently fail | Existing | §25 |
| UX-D5 | Admin screens read as empty when they mean forbidden | Existing | §25 |
| UX-D6 | Success toasts for writes that failed | Existing | §25 |
| UX-D7 | No navigation on the default landing route | Existing | §25 |
| UX-D8 | No accessibility gate in CI | Existing | §25 |
| UX-D9 | Unused primitives drive per-page reinvention | Existing | §25 |
| UX-D10 | Reduced-motion intent escapes CSS and a second motion package | Existing | §25 |
| UX-D11 | Fonts unavailable offline | Existing | §25 |
| UX-D12 | Brand and social-preview assets contradict the tokens | Existing | §25 |
