<!--
FILE: docs/specifications/evidence/evidence/09-design-system.md
PURPOSE: Forensic evidence pack from the 2026-10-07 repository audit that underpins the docs/specifications/ suite.
LAST-VERIFIED: 2026-10-07 (imported verbatim from the /tmp/capewise-spec forensic scratch tree on 2026-10-07; secret values redacted at import, nothing else altered.)
CHANGE NOTES: No secret patterns found; unchanged.
-->

# 09 — DESIGN SYSTEM / UI PRIMITIVES / ACCESSIBILITY / RESPONSIVE

FILE: /tmp/capewise-spec/evidence/09-design-system.md
PURPOSE: Forensic evidence pack for the design-system domain of CapeWise.
LAST-VERIFIED: 2026-10-07 (all probes run this session, READ-ONLY)
METHOD: direct file reads + grep probes + WCAG contrast computed in node + verification against
the compiled Tailwind v4 stylesheet in `dist/assets/index-*.css`.
CAVEAT: `dist/` was being rebuilt by a concurrent process during this session (three different
hashes observed: `index-CfCjbMLm.css` 10:36, `index-Do1fXg2r.css` 11:39, `index-CUyNMpDI.css`).
All compiled-CSS probes were re-run on the newest artefact and results agreed.

Evidence tags: **FACT** (file:line or command run) / **INFERRED** (chain shown) / **TBD**.

---

## 1. SCOPE

Covered: `src/index.css` (510 lines, in full), `src/components/ui/**` (46 components + barrel),
`components.json`, `index.html`, `public/` brand assets, `src/layouts/AppLayout.tsx` (378 L),
`src/layouts/PublicLayout.tsx` (158 L), `src/contexts/ThemeContext.tsx`, `src/components/ThemeToggle.tsx`,
form infrastructure repo-wide, overlay/toast implementations, a11y attributes, responsive breakpoints,
and the AGENTS.md §9 "10 core UI states" adoption matrix.
Not covered (other domains): auth semantics, map rendering internals, server API.

---

## 2. TOKEN LAYER — `src/index.css` IN FULL

### 2.1 Structure (literal, with line numbers)

| Block | Lines | Content |
|---|---|---|
| `FILE:` doc header | 1–58 | claims enumerated in §10 below |
| `@import "tailwindcss";` | 59 | only import |
| `@custom-variant dark (.dark &);` | 61 | class-strategy dark mode |
| `@theme { … }` | 63–185 | all token definitions |
| `:root { … }` | 187–214 | surface + state + elevation light values |
| map component styles | 216–258 | `#layers-toggle-btn`, `#map-canvas`, `.maplibregl-*`, `.maplibre-ctrl-group` |
| `.dark { … }` | 259–283 | surface + state + elevation dark values |
| `@utility style-text-balance` | 285–287 | `text-wrap: balance` |
| `@utility style-text-glow` | 289–291 | `text-shadow: 0 0 40px rgba(255,255,255,0.3)` |
| `body` | 293–299 | `font-family: var(--font-sans)`, `@apply text-sm` |
| MapLibre control sizing + focus | 301–348 | 44px targets, `focus-visible` outline via `var(--focus-ring)` |
| Landing dark-editorial inversion guard | 350–390 | `.dark main[class*="bg-surface-950"]` re-pin |
| `.landing-noise` | 392–404 | inline SVG film grain, `z-index: 50`, `opacity: .04` |
| Landing/spatial add-only utilities | 407–501 | `.spatial-grid-bg`, `.spatial-scan-line::after`, `.terrain-depth-glow`, `.spatial-pulse-beacon`, `.layer-shimmer`, `.hud-glass`, `.zoning-*` |
| `@media (prefers-reduced-motion: reduce)` | 504–510 | disables 3 landing animations |

**FACT:** `src/index.css` is 510 lines; it is the only stylesheet under `src/` that defines tokens
(`src/**/*.css` token search returned no parallel theme file).

### 2.2 `@theme` — literal values

**Fonts (64–66)**
```
--font-sans:    "Inter", ui-sans-serif, system-ui, sans-serif;
--font-display: "Space Grotesk", sans-serif;
--font-mono:    "JetBrains Mono", monospace;
```

**primary-* ocean blues (68–78)** — 12 shades
| 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900 | 950 |
|---|---|---|---|---|---|---|---|---|---|---|
| #f0f7ff | #e0f2fe | #bae6fd | #7dd3fc | #38bdf8 | **#0e98d9** | #006699 | #0369a1 | #075985 | #0c4a6e | #082f49 |

**Fynbos accents (81–82):** `--color-fynbos-green: #15803d;` `--color-fynbos-gold: #ca8a04;`

**indigo-* (85–95):** byte-identical duplicate literals of primary-* (same 12 hex values).
**FACT — claimed indigo aliasing verified**, but implemented as duplicated hex literals, **not** as
`var(--color-primary-*)` references, so the two scales can silently drift.

**surface-* (98–108):** all 11 (`50…950`) are `var(--color-surface-N: var(--surface-N))` indirection —
the mechanism that lets `:root`/`.dark` flip them.
**FACT:** `--color-surface-950` IS defined (line 108) despite AGENTS.md §7 / `docs/engineering/domains/design-tokens.md:26`
declaring it "not sanctioned for surface use — do not reach for it". See §11.

**semantic state + focus (111–115)**
```
--color-state-success: var(--state-success);
--color-state-warning: var(--state-warning);
--color-state-error:   var(--state-error);
--color-state-info:    var(--state-info);
--color-focus-ring:    var(--focus-ring);
```

**Typography scale (123–144)** — semantic `--text-*`
| token | value | line-height | letter-spacing |
|---|---|---|---|
| `--text-display-xl` | 4rem (64px) | 1.05 | -0.02em |
| `--text-display-lg` | 3.25rem (52px) | 1.1 | -0.02em |
| `--text-display-md` | 2.5rem (40px) | 1.15 | -0.01em |
| `--text-h1` | 2rem (32px) | 1.2 | -0.01em |
| `--text-h2` | 1.5rem (24px) | 1.3 | — |
| `--text-h3` | 1.25rem (20px) | 1.4 | — |
| `--text-body` | 1rem (16px) | 1.6 | — |
| `--text-small` | 0.875rem (14px) | 1.5 | — |
| `--text-meta` | 0.75rem (12px) | 1.45 | — |

**Spacing scale (149–156):** `--spacing-workspace-xs…4xl` = 0.25 / 0.5 / 0.75 / 1 / 1.5 / 2 / 3 / 4 rem.

**Panel dimension tokens (159–163):** `--panel-left-width: 360px`, `--panel-left-collapsed: 56px`,
`--panel-right-width: 480px`, `--panel-right-min: 420px`, `--panel-right-max: 520px`.

**Elevation (167–169):** `--shadow-elevation-1/2/3: var(--elevation-1/2/3)`.

**Z-index tokens (174–184):** `--z-canvas:0`, `--z-status:10`, `--z-overlays:10`, `--z-controls:20`,
`--z-tool-strip:30`, `--z-rail:30`, `--z-dock:40`, `--z-drawer:50`, `--z-dialog:100`, `--z-modal:100`, `--z-toast:200`.

### 2.3 `:root` (187–214) — light values

```
--surface-50:#F8FAFC 100:#F1F5F9 200:#E2E8F0 300:#CBD5E1 400:#94A3B8 500:#64748B
--surface-600:#475569 700:#334155 800:#1E293B 900:#0F172A 950:#020617
--state-success:#16a34a  --state-warning:#d97706  --state-error:#dc2626
--state-info:#0e98d9     --focus-ring:#0e98d9
--elevation-1: 0 1px 2px 0 rgb(0 0 0/.06), 0 1px 3px 1px rgb(0 0 0/.06)
--elevation-2: 0 2px 4px -1px rgb(0 0 0/.07), 0 4px 14px -2px rgb(0 0 0/.10)
--elevation-3: 0 8px 30px -5px rgb(0 0 0/.12), 0 0 0 1px rgb(0 0 0/.05)
background-color: var(--color-surface-50);  color: var(--color-surface-900);
```
**NOTE (FACT):** the light `surface-*` ramp is literally Tailwind's **slate** palette
(#F8FAFC…#020617 = slate-50…slate-950). The "never use slate-*" rule is satisfied only by renaming.

### 2.4 `.dark` (259–283) — dark values

```
--surface-50:#121211 100:#1c1c1b 200:#282826 300:#57554e 400:#969389 500:#b5b2a6
--surface-600:#cecbc0 700:#e2dfd6 800:#f1eee6 900:#f8f6f0 950:#ffffff
--state-success:#4ade80  --state-warning:#fbbf24  --state-error:#f87171
--state-info:#38bdf8     --focus-ring:#38bdf8
--elevation-1/2/3: 0.40/0.30, 0.50/0.40, 0.55/0.25 alpha (strengthened)
```
Dark surface ramp is a warm near-neutral (#121211 → #ffffff) — it **inverts** so that
`surface-50` is darkest and `surface-950` is pure white.

### 2.5 Claim verification

| Claim | Result | Evidence |
|---|---|---|
| `primary-500 = #0e98d9` | **CONFIRMED** | index.css:73 |
| `indigo-*` aliases primary scale | **CONFIRMED (by duplication)** | index.css:85–95 == 68–78 |
| surface scale documented 50–900 | **CONFIRMED 50–900 exist** | index.css:98–107 |
| `surface-950` exists in CSS but unsanctioned | **EXISTS** (108, 198, 270) and is used **362 times in code** | `grep -rn "bg-surface-950" src/*.tsx` excluding comment lines = 362 |
| `state-success/warning/error/info` + `focus-ring` | **CONFIRMED**, all 5 in both themes | index.css:111–115, 201–205, 273–277 |
| Fynbos accents | **CONFIRMED** green `#15803d`, gold `#ca8a04` | index.css:81–82 |
| "Only shades 50…950 valid; `surface-150`/`zinc-850` no-op" | **CONFIRMED by construction** — no 150/850 defined anywhere | index.css:98–108 |

### 2.6 Token categories that are ABSENT

**FACT** — verified by `grep -c` against `src/index.css`:

| Namespace | Count | Consequence |
|---|---|---|
| `--radius-*` | 0 | **no sanctioned corner-radius scale**; 7 ad-hoc values in use: `rounded-lg` 808, `rounded-xl` 745, `rounded-full` 423, `rounded-2xl` 184, `rounded-md` 140, `rounded-sm` 31, `rounded-3xl` 16, `rounded-none` 1 |
| `--animate-*` / `--ease-*` / motion tokens | 0 | **no motion token system at all**; durations are magic numbers (`duration-300` 45×, `duration-200` 27×, plus 150/250/500 one-offs) |
| `--breakpoint-*` | 0 | default Tailwind breakpoints only (sm 640 / md 768 / lg 1024 / xl 1280 / 2xl 1536); no `xs:` |
| `--leading-*`, `--tracking-*`, `--font-weight-*` | 0 | line-height/letter-spacing baked into `--text-*` modifiers only |
| `--container-*`, `--aspect-*`, `--perspective-*`, `--blur-*` | 0 | container widths ad-hoc (`max-w-7xl`, `max-w-lg`, `max-w-sm`…) |
| `--color-*` beyond primary/indigo/surface/state/fynbos | 0 | **no semantic scale for `emerald/rose/amber/red/sky/cyan/violet`** — those all come from Tailwind's built-in default palette (see §10) |

Also absent from index.css: any `@theme` entry for scrollbar colours, `--inset-shadow-*`, `--text-shadow-*`;
`.maplibre-ctrl-group`/`#layers-toggle-btn` use raw `rgba()` literals (index.css:219, 290, 442–443, 490–492).

### 2.7 Raw hex literals baked into CSS (violates "never raw hex")

- `.zoning-residential #3b82f6`, `.zoning-business #f59e0b`, `.zoning-industrial #ef4444`,
  `.zoning-mixed-use #8b5cf6`, `.zoning-open-space #22c55e` (index.css:497–501)
- `rgba(14, 152, 217, …)` repeated in `.spatial-grid-bg`, `.spatial-scan-line`, `.layer-shimmer`
  (index.css:416–417, 434, 481) — primary-500 re-typed as rgba instead of `color-mix`/token
- `.hud-glass` `rgba(2, 6, 23, 0.85)` (index.css:490) = surface-950 re-typed.

---

## 3. COMPILED-CSS VERIFICATION (what actually renders)

Probe: `grep -oF -- "<selector>" dist/assets/index-<hash>.css | wc -l` on the freshly built stylesheet.

| Class used in source | In compiled CSS | Verdict |
|---|---|---|
| `.animate-in` (92 occurrences in `src/`) | **0** | **NO-OP** |
| `.animate-out` (14) | **0** | NO-OP |
| `.fade-in-0` (10) | **0** | NO-OP |
| `.fade-out-0` (10) | **0** | NO-OP |
| `.zoom-in-95` (14) | **0** | NO-OP |
| `.zoom-out-95` (6) | **0** | NO-OP |
| `.slide-in-from*` / `.slide-out-to*` (incl. `slide-in-from-top-[48%]`, `slide-out-to-left-1/2`) | **0** | NO-OP |
| `.animate-fade-in` (AppLayout.tsx:224) | **0** | NO-OP |
| `.z-modal` (7 files), `.z-toast` (Toast.tsx:60, GuidedTour.tsx:121, MapPage.tsx:7151), `.z-dock`, `.z-tool-strip` (4), `.z-controls`, `.z-status`, `.z-canvas` (as class) | **0** | **NO-OP** |
| `xs:max-w-xs` (AppLayout.tsx:257) | **0** | NO-OP (no `xs` breakpoint exists) |
| `max-h-[--radix-select-content-available-height]`, `origin-[--radix-select-content-transform-origin]` (select.tsx:118) | **0** | NO-OP — Tailwind v4 requires the `(-var)` / `[var(--…)]` form |
| `.border-3` (AppLayout.tsx:116) | 1 | VALID in v4 |
| `focus\:not-sr-only` (skip links) | 1 | VALID |
| `.ring-focus-ring` | 4 | VALID |
| `.shadow-elevation-1` | 1 | VALID |
| `.text-meta` | 1 | VALID |
| `.bg-surface-950` | 44 | VALID |
| Generated `z-*` utilities | only `.z-0 .z-10 .z-20 .z-30 .z-40 .z-50` | named z utilities never generated |

**ROOT CAUSE (FACT, from installed Tailwind source):** Tailwind `tailwindcss@4.3.3`;
`node_modules/tailwindcss/dist/lib.js` registers the z utility with `themeKeys:["--z-index"]`.
`src/index.css:174–184` uses `--z-*`, which is **not** a Tailwind v4 namespace. Therefore the comment
at index.css:171–173 ("Generates utilities: z-canvas, z-status, z-controls, z-tool-strip, z-dock,
z-drawer, z-modal, z-toast …") is **false** — no such utilities are generated.
Only 4 files consume the raw custom properties via arbitrary values and work by accident of design:
`src/pages/app/map/MapCanvasZone.tsx:149`, `MapStatusZone.tsx:143`, `MapToolsZone.tsx:132`,
`MapSearchZone.tsx:79` (`z-[var(--z-canvas,0)]` etc.). Compiled CSS confirms
`z-index:var(--z-canvas`, `z-index:var(--z-controls`, `z-index:var(--z-tool-strip` are the only
token-derived z-indexes present.

**ROOT CAUSE for animate-* (FACT):** `package.json` declares **no** `tailwindcss-animate` and **no**
`tw-animate-css`; neither is installed (`ls node_modules/tailwindcss-animate node_modules/tw-animate-css`
→ NOT INSTALLED); `vite.config.ts:192` registers only `plugins: [react(), tailwindcss()]`; `index.css:59`
imports only `tailwindcss`. The shadcn animation classes were copied into the primitives but their
plugin never was. **Every dialog/sheet/drawer/alert/toast/menu therefore opens with no transition.**

**Real stacking behaviour (INFERRED from the above):** elements written as `fixed inset-0 z-modal`
(`OnboardingModal.tsx:150`, `OmniSearchPalette.tsx:933`, `FeaturePopup.tsx:689`,
`CadastreDataTableModal.tsx:678`, `StreetViewCard.tsx:218`, `PropertyComparisonModal.tsx:86`,
`MapPage.tsx:7085`) and `z-toast` (`Toast.tsx:60`, `GuidedTour.tsx:121`, `MapPage.tsx:7151`)
resolve to `z-index: auto` and stack purely by DOM order.

---

## 4. `src/components/ui/**` INVENTORY (46 components + barrel, 5,232 lines)

### 4.1 Legend
- **CVA** = class-variance-authority variants. Only **1 of 46** files uses it (`Toast.tsx`).
- **Radix** = backed by a `@radix-ui/*` primitive.
- **Consumers** = count of files outside `src/components/ui/` with an `import` naming the component
  (probe: `grep -rn "^import .*\b<Name>\b" src/ | grep -v '^src/components/ui/'`). `lazy()` import
  counted manually.

| # | File | Lines | Kind | Variants / props | Consumers |
|---|---|---|---|---|---|
| 1 | AlertDialog.tsx | 138 | Radix `react-dialog` | Trigger/Portal/Overlay/Content/Header/Footer/Title/Description/Action/Cancel; `z-50`; dead `animate-in` set | 0 direct (composed by ConfirmDialog) |
| 2 | AnimatedSection.tsx | 70 | motion/react | `delay?: number`; `useReducedMotion` | **0** |
| 3 | Badge.tsx | 66 | plain | 5 variants `default\|secondary\|outline\|destructive\|success`; uses `state-error/success` tokens; `focus-visible:ring-focus-ring` | 10 |
| 4 | Breadcrumb.tsx | 94 | Radix Slot (nav) | List/Item/Link(asChild)/Page/Separator/Ellipsis; `aria-current`,`aria-label` | **0** |
| 5 | Button.tsx | 96 | Radix Slot | **7 variants** `primary\|secondary\|ghost\|outline\|default\|destructive\|link`; **4 sizes** `default\|sm\|lg\|icon`; `loading` (+`aria-busy`), `asChild`; min-h 44px (lg 48px) | **96** |
| 6 | Card.tsx | 103 | plain | 6 parts; `focus-within:ring-2 ring-focus-ring` on every Card; no variant prop | 37 |
| 7 | Checkbox.tsx | 62 | Radix `react-checkbox` | indicator via lucide Check | **0** |
| 8 | ConfidenceBadge.tsx | 84 | plain | `tier` (4 branches) + `size sm\|md\|string`, `showIcon`; **raw `emerald-500/blue-500/amber-500`**; `role="status"` | 9 |
| 9 | ConfirmDialog.tsx | 119 | composition of AlertDialog | `variant default\|destructive`; `isLoading` → `aria-busy`, disabled buttons, `e.preventDefault()`; destructive = `bg-red-600 text-white` | 9 |
| 10 | ConnectionDashboard.tsx | 101 | app widget | none; excluded from barrel | 1 |
| 11 | DataFreshnessPill.tsx | 100 | plain | `isLive`,`status`,`lastUpdated`; raw `emerald-50/400/500/800/950`; `role=status`,`aria-label`,`animate-ping` | 1 |
| 12 | DataStatusBanner.tsx | 248 | app widget | 4 variants `warning\|info\|error\|success` + validation/globalAlert/source-message branches; `role=alert/status`, `aria-live=polite`; **all colours raw `emerald-*/rose-*/amber-*`, not `state-*`**; excluded from barrel | 10 |
| 13 | DepthCard.tsx | 102 | motion/react | `children`; `perspective:1000`, `preserve-3d`; matchMedia ≥768 + reduced motion (DepthCard.tsx:68) | **0** |
| 14 | Dialog.tsx | 118 | Radix `react-dialog` | Overlay `z-50 bg-surface-950/50`; Content `max-w-lg`, `max-h-[calc(100vh-2rem)] overflow-y-auto`; 44px close + `sr-only Close`; dead animate set | 8 |
| 15 | Drawer.tsx | 116 | Radix `react-dialog` | bottom sheet `inset-x-0 bottom-0 max-h-[96%]`, grab handle `h-2 w-[100px]`; 44px close | **0** |
| 16 | DropdownMenu.tsx | 190 | Radix `react-dropdown-menu` | 15 exports incl. Checkbox/Radio/Sub/Group/Shortcut; `inset` prop | **0** |
| 17 | EmptyState.tsx | 96 | plain | `icon` (default LayoutGrid), `title`, `description`, `action{label,onClick}` **plus legacy `actionLabel`/`onAction`/`onActionClick`**; `role=status` `aria-live=polite` | 4 |
| 18 | ErrorState.tsx | 87 | plain | `title`,`description`,`error: string\|Error\|null`, `onRetry`; `role=alert` `aria-live=assertive`; `state-error/10` + `state-error/20` bg; Retry = `Button variant=destructive` | 5 |
| 19 | FloatingElement.tsx | 84 | motion/react | `depth 0–1`, `speed`, `floatOffset`; `filter: blur(depth*4px)` | **0** |
| 20 | GuidedTour.tsx | 190 | plain modal | `TOUR_STEPS` (5 hardcoded, line 55); overlay `z-toast` (dead) `bg-surface-950/70`; **no `role=dialog`/`aria-modal`/Escape** | 1 (`lazy()` MapPage.tsx:299) |
| 21 | Input.tsx | 60 | plain | no variants; `min-h-[44px]`, `placeholder:text-surface-400`, `focus-visible:ring-2 ring-focus-ring` + `border-primary-500` | 20 |
| 22 | Label.tsx | 55 | Radix `react-label` | `peer-disabled:*`; **never imported anywhere** | **0** |
| 23 | MapFlythrough.tsx | 124 | three.js/motion | `scrollYProgress` | **0** |
| 24 | ObservedChartContainer.tsx | 98 | resize render-prop | `children(width,height)`, `defaultHeight` | **0** |
| 25 | OnboardingFlow.tsx | 336 | plain wizard | `role=dialog` + `aria-modal=true` + `aria-label={step.title}` + Escape (OnboardingFlow.tsx:82,144–147); `z-50`; step dots `aria-label="Go to step N"` | 1 |
| 26 | PermissionToggle.tsx | 182 | domain widget | `userId`,`datasetId`,`permissionType create\|read\|update\|delete`,`initialState`,`onToggleSuccess`; `role=switch`,`aria-checked`; POSTs directly | 1 |
| 27 | progress.tsx | 62 | **hand-rolled** (not Radix) | `value?: number` 0–100 via `translateX`; `role=progressbar` `aria-valuemin/max/now`; `bg-primary-600`; lowercase filename | 1 |
| 28 | ProvenanceCard.tsx | 123 | domain widget | `source: SourceRecord`, `isLive`; renders `<h3>` | 4 |
| 29 | ScrollScene.tsx | 113 | motion/react | `totalScenes`, `SceneSection{animate}` | **0** |
| 30 | select.tsx | 200 | Radix `react-select` | 12 exports; Trigger + Item `min-h-[44px]`; dead `animate-in` + dead `max-h-[--radix-…]` | **0** |
| 31 | Separator.tsx | 56 | Radix `react-separator` | `orientation`,`decorative` | **0** |
| 32 | Sheet.tsx | 129 | Radix `react-dialog` | `side: top\|bottom\|left\|right` (default right, `w-3/4 sm:max-w-sm`); 44px close | **0** |
| 33 | Skeleton.tsx | 52 | plain | `animate-pulse bg-surface-200 dark:bg-surface-800`; `role=status` `aria-label="Loading"` | 7 |
| 34 | SkeletonBlock.tsx | 93 | plain | `width`,`height`,`rounded sm\|md\|lg\|full`,`lines`; `useReducedMotion` kills pulse; **no role/aria-label** | 3 |
| 35 | SourceBadge.tsx | 144 | domain widget | exports `SourceBadge{source,showIcon}` **and** `ProvenanceBadge` with `status: LIVE\|SOURCE-BACKED\|ESTIMATED\|UNAVAILABLE`; raw `emerald-*` | 1 |
| 36 | Spinner.tsx | 51 | plain | `size sm\|default\|lg` (h-4/h-6/h-8); `text-primary-600`; **emits no aria-label** | **0** |
| 37 | Switch.tsx | 62 | Radix `react-switch` | thumb + focus-visible ring | 1 |
| 38 | Table.tsx | 99 | plain | 8 parts; `TableHead`/`TableCell` use `[&:has([role=checkbox])]:pr-0`; `TableCell` has `focus-visible:ring-inset`; **no caption/scope enforcement, no `aria-sort`, no sticky header, no virtualisation** | **0** |
| 39 | Tabs.tsx | 90 | Radix `react-tabs` | List/Trigger/Content | **0** |
| 40 | Textarea.tsx | 56 | plain | `focus:ring` + `focus-visible:*` | 5 |
| 41 | TiltCard.tsx | 126 | motion/react | `depth`, `glare`; reduced-motion zeroes rotateX/Y (TiltCard.tsx:108–109) | **0** |
| 42 | Toast.tsx | 164 | Radix `react-toast` + **CVA** | **5 variants** `default\|success\|destructive\|warning\|info` using `state-*`; `toastIconMap` (CheckCircle/AlertTriangle/AlertCircle/Info); Viewport `z-toast` (dead) `top-0 … sm:bottom-0 sm:right-0 md:max-w-[420px]`; Close 32px (`min-h-[32px]`), `opacity-0` until hover/focus, duplicate `aria-label` + `sr-only` | 0 direct |
| 43 | Toaster.tsx | 61 | shell | maps queue → Toast; single `ToastProvider` + `ToastViewport` | 1 (App.tsx) |
| 44 | Tooltip.tsx | 57 | Radix `react-tooltip` | Provider/Trigger/Content | **0** |
| 45 | WebGLBackground.tsx | 148 | three.js | excluded from barrel | 4 |
| 46 | useToast.tsx | 155 | **state hook** | `TOAST_LIMIT = 3`, `TOAST_REMOVE_DELAY = 5000`; singleton `memoryState` + `listeners[]`; `genId()` modulo counter | 39 |
| — | index.ts (barrel) | 72 | re-exports **34 of 45** modules | 19 import sites |

**Barrel omissions (FACT, `comm -3` of `ls` vs barrel):** ConfidenceBadge, ConnectionDashboard,
DataStatusBanner, GuidedTour, MapFlythrough, ObservedChartContainer, OnboardingFlow, progress,
ScrollScene, select, WebGLBackground.

**Barrel is not the real surface (FACT):** `from '@/components/ui'` = **19** sites vs
`from '@/components/ui/<X>'` = **223** sites. Deep imports dominate 12:1.

**`19 of 45` primitives have zero consumers** outside `ui/`:
AnimatedSection, Breadcrumb, Checkbox, DepthCard, Drawer, DropdownMenu, FloatingElement, Label,
MapFlythrough, ObservedChartContainer, ScrollScene, Select, Separator, Sheet, Spinner, Table, Tabs,
TiltCard, Tooltip. **12 more have exactly 1**: ConnectionDashboard, ConfirmDialog(9 — no),
DataFreshnessPill, PermissionToggle, Progress, SourceBadge, Switch, Toaster.

### 4.2 `components.json` (shadcn config) — literal

```
schema https://ui.shadcn.com/schema.json | style: default | rsc: false | tsx: true
tailwind.config: "tailwind.config.js"   ← **FILE DOES NOT EXIST** (`ls tailwind.config.*` → no matches)
tailwind.css: "src/index.css"  baseColor: "neutral"  cssVariables: true  prefix: ""
aliases: components @/components · utils @/lib/utils · ui @/components/ui · lib @/lib · hooks @/hooks
```
**FACT / divergence:** `components.json` still describes a Tailwind **v3** project (`config` key,
`baseColor`, `style: default`) and points at a non-existent `tailwind.config.js`. Running
`npx shadcn add <x>` would therefore not merge into a v4 `@theme` and would emit the
`tailwindcss-animate` class vocabulary that is already dead here (§3).
`src/lib/utils.ts` exists (provides `cn` via clsx + tailwind-merge; `vite.config.ts:175` optimises it).

---

## 5. ICONS, FONTS, BRAND ASSETS

**Icon library:** `lucide-react` `^1.49.0` (package.json:92; installed resolves to `1.49.0`).
Used in **246 files**; **171 distinct icon names** imported. No `react-icons`, no `@heroicons`,
no `@tabler/icons`, no SVG sprite system, no icon registry abstraction. Icon-only buttons carry
`aria-label` at the reviewed sites (ThemeToggle, AppLayout header, Dialog/Sheet/Drawer close,
ToastClose, GuidedTour nav).

**Fonts (FACT):** three families — Inter (sans), Space Grotesk (`--font-display`), JetBrains Mono
(`--font-mono`), weights 300/400/500/600/700 (mono 400/500).
- Loaded **only** from Google Fonts in `index.html:42–44` via `preload as=style` +
  `media="print" onload="this.media='all'"` + `<noscript>` fallback (non-blocking).
  Preconnects at `index.html:30–31`.
- **`index.css:19` claims `@import tailwindcss + Google Fonts (Inter, Space Grotesk, JetBrains Mono)`
  — there is no `@import url(fonts.googleapis…)` in index.css.** Font loading is HTML-only.
- **No `@font-face` anywhere in `src/`** (grep: 0 hits) → **no self-hosted subset, zero offline
  font availability**. `e2e-verification/app-map-probe.spec.ts:82` explicitly notes that with no
  egress to `fonts.googleapis.com` the font wait times out. **FACT: typography depends on a
  third-party origin at runtime** despite index.css:392–404 having been rewritten specifically to
  remove a third-party image origin.
- Base size: `body { @apply text-sm }` (index.css:298) = **14px global default**, while the token
  `--text-body` is 16px and unused (§7 typography).

**Brand assets.** `src/assets/` **does not exist**. `public/` contains exactly:
`icon.svg`, `llms.txt`, `manifest.json`, `maplibre-gl-shared.mjs(+.map)`, `maplibre-gl-worker.mjs(+.map)`,
`robots.txt`, `sw.js`.
- `public/icon.svg` (1.8k) is the only logo: gradients `#020617→#0f172a` (bg), `#3b82f6→#1d4ed8` (pin),
  `#38bdf8→#0ea5e9` (accent). **None of these is `primary-500 #0e98d9`** — the favicon uses the Tailwind
  default blue/sky ramp, not the canonical brand blue.
- `index.html:20,27` reference `og:image` / `twitter:image` = `https://capewise.co.za/capewise-banner.png`
  — **no such file in `public/`** (only `icon.svg`). Social preview is a 404 (INFERRED from the
  exhaustive public/ listing).
- There is **no `<Logo>`/`<Brand>` React component**. The brand mark is composed inline per surface:
  `PublicLayout.tsx:65–67` (lucide `MapPin` in a `bg-primary-600 rounded-xl … rotate-3` box) and
  text wordmarks `CAPEWISE` / `CAPEWISE PORTAL` / `CAPEWISE GIS` in AppLayout.tsx:117, 188, 269.
- `public/manifest.json`: `background_color:#0f172a`, `theme_color:#0f172a` — contradicts
  `index.html:10 <meta name="theme-color" content="#0e98d9">` and `index.html:88`
  ("theme-color must stay #0e98d9 (primary-500 canonical)"). All three icons in the manifest are the
  same `/icon.svg` at 192/512/any.

---

## 6. LAYOUTS & RESPONSIVE BEHAVIOUR

### 6.1 Breakpoint reality (FACT, probes over `src/**/*.tsx`)

| Variant | `prefix:` + letter occurrences |
|---|---|
| `sm:` | **485** |
| `md:` | **226** |
| `lg:` | **144** |
| `xl:` | **5** (only `OnboardStepper.tsx`, `landing/HeroSection.tsx`, `app/DrawingsPage.tsx`) |
| `2xl:` | **0** |
| `max-sm:/max-md:/max-lg:/max-xl:` | **0** |
| `xs:` | **1** — `AppLayout.tsx:257` — **does not exist** (no `--breakpoint-xs`), no-op |

Mobile-first additive variants are the dominant pattern; the only "desktop-down" behaviour is done with
`hidden md:flex` / `md:hidden` pairs, e.g. `AppLayout.tsx:162,176,185,250`, `PublicLayout.tsx:74,112`,
`CollapsibleSidebar.tsx:258`. Common hide/show idioms: `hidden sm:inline` 22×, `hidden lg:inline-flex` 10×,
`hidden sm:inline-flex` 8×, `hidden sm:block` 7×, `hidden md:block` 7×, `hidden lg:flex` 6×.
Raw CSS media queries exist only for map controls: `index.css:312` (`max-width:768px`) and
`index.css:321` (`max-width:390px`).

### 6.2 `AppLayout.tsx` (authenticated shell)
- Root `div.flex h-screen w-screen overflow-hidden bg-surface-50` (144).
- **Skip link** at 147–152 → `href="#main-content"`, `sr-only focus:not-sr-only focus:fixed focus:top-3
  focus:left-3 focus:z-[100] focus:bg-primary-500 focus:text-white`. Verified compiling
  (`focus\:not-sr-only` present in dist CSS).
- Sidebar is **desktop-only**: `CollapsibleSidebar … className="hidden md:flex"` (158–164), suppressed
  entirely on `/map` + `/map3d` and in fullscreen (140–141).
- **Mobile drawer** is a bespoke `motion.div` inside `AnimatePresence` (167–207): backdrop
  `md:hidden fixed inset-0 bg-black/80 z-40 backdrop-blur-sm` + panel
  `md:hidden fixed inset-y-0 left-0 w-64 z-50 bg-surface-950 … border-r border-surface-900`.
  It re-mounts `CollapsibleSidebar` with `isCollapsed={false}`.
  **Not** the `ui/Sheet` or `ui/Drawer` primitive (both unused).
- Header `h-14 sm:h-16` (244), `px-4 sm:px-6`, `z-20`, backdrop-blur.
- Header actions all `min-h-[44px]` (+`min-w-[44px]` for icon buttons) with
  `focus-visible:ring-2 focus-visible:ring-focus-ring`: mobile menu (250), connectivity badge (293),
  ThemeToggle, notifications (324), avatar (338).
- `<main id="main-content" role="main" tabIndex={-1} className="flex-1 relative overflow-hidden flex bg-surface-100">` (357)
  — redundant `role="main"` on a native `main`; `tabIndex={-1}` makes the skip-link target focusable,
  but no `:focus` style exists so focus lands invisibly.
- `<Suspense fallback>` (359–366) wraps `<Outlet/>` with an inline spinner (not a shared component) —
  **and it uses `border-emerald-500`, as does the `!isAuthReady` splash at 116–117.**
- Status strip stack above the header: offline strip (213–218), `ImpersonationBanner` (220),
  `profileError` recovery banner (223–236).

### 6.3 `PublicLayout.tsx` (unauthenticated shell)
- Root `div.min-h-screen flex flex-col bg-surface-950 text-surface-50` (55) — a **permanently dark
  editorial shell** built on `surface-950`, which is the exact token documented as unsanctioned.
- Second **skip link** (56–61) → same `#main-content` (129).
- Sticky header `z-50 bg-surface-950/80 backdrop-blur-xl` (62), `max-w-7xl px-6 h-20`.
- Two labelled navs: `aria-label="Primary"` (`hidden md:flex`, 74) and `aria-label="Mobile"`
  (`md:hidden`, 112) with `min-h-[44px]` links.
- Focus treatment differs from the app shell: `focus-visible:outline-2 focus-visible:outline-offset-2
  focus-visible:outline-[var(--focus-ring)]` (64, 75, 76, 116, 122, 149, 150) instead of `ring-2`.
  **INFERRED:** two competing focus conventions exist (`ring-focus-ring` in ui/, raw `outline-[var(--focus-ring)]`
  on landing/public) because §7 of AGENTS.md sanctions only the CSS variable, not a utility.
- Footer (133–155) hardcodes `<span className="text-emerald-400 font-bold">100% Online</span>` (152)
  — a **static, unwired uptime claim** on the public shell; no health context feeds it.
- `<main id="main-content" tabIndex={-1} className="flex-1 flex flex-col">` (129) — **no `role="main"`,
  no `bg-surface-950` class** → see the guard failure in §11.1.

### 6.4 Workspace tri-panel
`index.css:159–163` defines panel width tokens; **grep shows they are referenced nowhere in `src/`**
(only `index.css:49`'s own doc header). The actual tri-panel workspace is `react-resizable-panels`
with `autoSaveId="map-workspace-layout"` (`WorkspacePanelLayout.tsx:703`, AppLayout header note 44–46).
**FACT: the panel dimension token set is entirely dead.**

---

## 7. OVERLAYS: dialog / alert / sheet / drawer / toast / confirm — focus & dismissal

| Concern | Reality |
|---|---|
| Modal backing | `Dialog`, `Sheet`, `Drawer`, `AlertDialog` are **all** `@radix-ui/react-dialog` (Dialog.tsx:46, Sheet.tsx:43, Drawer.tsx:~44, AlertDialog.tsx:~44). Radix supplies focus trap, `aria-modal`, Escape-to-close, return focus, `role="dialog"`+`aria-labelledby` wiring. **This is the strongest a11y asset in the domain.** |
| Explicit focus overrides | **None.** No `onOpenAutoFocus` / `onCloseAutoFocus` / `onInteractOutside` anywhere in `src/components/ui/` — the primitives accept Radix defaults (probe: grep returned 0). |
| Accessible name | Requires callers to render `DialogTitle`/`SheetTitle`/`DrawerTitle`. No runtime enforcement; `DialogContent` will render without a Title and Radix will warn only in dev. |
| Stacking | Radix-backed overlays use `z-50` (valid). **App-authored modals use `z-modal`/`z-toast`, which do not exist (§3).** Result: two incompatible stacking systems, one of them broken. |
| Close targets | Dialog/Sheet/Drawer close = `min-h-[44px] min-w-[44px]` + `focus-visible:ring-2 ring-focus-ring` + `<span className="sr-only">Close</span>` (Dialog.tsx:85–88, Sheet.tsx:95–98, Drawer.tsx:83–85). `ToastClose` = `min-h-[32px] min-w-[32px]` **and `opacity-0` until hover/focus** (Toast.tsx:117) — below the 44px standard used everywhere else, and its hit area is invisible until hovered. |
| Toast semantics | Radix `react-toast` provides `aria-live` region + swipe + pause-on-hover. `ToastViewport` responsive: mobile full-width `top-0 flex-col-reverse`, `sm:bottom-0 sm:right-0 sm:flex-col`, `md:max-w-[420px]` (Toast.tsx:60). |
| Toast queue | `TOAST_LIMIT = 3`, `TOAST_REMOVE_DELAY = 5000`; `toast()` schedules its own dismiss at 5000 ms (useToast.tsx:132); `DISMISS_TOAST` **does not remove from state** — it only queues removal (useToast.tsx:96–104), relying on Radix's internal `open` flag to hide it. Toasts #4+ are silently dropped by `slice(0, 3)` (useToast.tsx:90) with their timers left running. |
| Toast duplicate names | `ToastClose` sets `aria-label="Close notification"` **and** an `sr-only` "Close" child (Toast.tsx:115, 124). |
| Confirm flow | `ConfirmDialog` (ConfirmDialog.tsx:66–118) is the sanctioned `window.confirm()` replacement: fully controlled `open/onOpenChange`, `isLoading` → `aria-busy`, disabled buttons, `e.preventDefault()` on the action to keep the dialog open while pending. **FACT: repo contains zero real `window.alert/confirm/prompt` invocations** (3 grep hits are all comments) — the design-tokens doc claim holds. |
| Non-Radix modals | `GuidedTour.tsx:121` (no `role=dialog`, no `aria-modal`, no Escape handler, dead `z-toast`), `OnboardingModal.tsx:150` (dead `z-modal`), `OmniSearchPalette.tsx:933`, `FeaturePopup.tsx:689`, `CadastreDataTableDrawerModal.tsx:678` (`role="dialog" aria-modal="true"` hand-rolled), `StreetViewCard.tsx:218`, `PropertyComparisonModal.tsx:86`. Only 10 sites in all of `src/` declare `role="dialog"`/`aria-modal` (probe count) against ~20 floating surfaces. |
| Command palette | `OmniSearchPalette` mounted eagerly in the header with Cmd/Ctrl+K (AppLayout header notes 47–48, 51–54); its own overlay, not `ui/Dialog`. |

---

## 8. FORM INFRASTRUCTURE

**FACT — there is no form library.** `package.json` contains **no** `react-hook-form`,
`@hookform/resolvers`, `yup`, `formik`, `vest`, or `superstruct`. `grep -rl "useForm" src/` → **0 files**.
The only validation library present is `zod ^4.6.5` (package.json:122, **runtime** `dependencies` block,
which opens at line 23) and it is imported in exactly **one** file: `src/mcp/capewiseMcpServer.ts:63`
— i.e. zod validates MCP tool inputs **server-side only**; nothing in the SPA uses it.

Manual/declarative form reality across `src/**/*.tsx`:

| Signal | Count | Note |
|---|---|---|
| native `<label>` | **229** | hand-written labels are the norm |
| `htmlFor` | **136** | label↔input association is mostly done by hand |
| `<Label>` (ui primitive) | **0** | `src/components/ui/Label.tsx` is dead code |
| native `<input` | **158** | vs `ui/Input` `<Input` **58** → 73 % of inputs bypass the primitive |
| `required` attribute | **88** | native HTML constraint validation only |
| `aria-required` | **0** | never announced to AT |
| `aria-invalid` | **1** | `src/components/map/buffer/ParametricBufferPanel.tsx:233` — the only invalid-field announcement in the app |
| `aria-describedby` | **11** | sparse error↔field linkage |
| error-styled text (`text-red-*`, `text-rose-*`, `text-state-error`) | **377** | error copy exists everywhere but is **not** associated with its control |
| ad-hoc error state hooks (`setErrors(`, `formError`, `validationError`, `useState<…Errors`) | **7** | per-page validation logic, no shared hook |

**INFERRED (chain: 0 `useForm`, 1 `aria-invalid`, 0 `aria-required`, 229 native labels, 377 ad-hoc error
strings):** validation, error placement and error announcement are re-implemented per page. There is no
`FormField`/`Field` wrapper, no error-summary component, no shared submit-state handling, and no
server-error ↔ field mapping.

**Also (FACT):** `PermissionToggle.tsx:86–96` performs its own `fetch(method:'POST')` inside a UI
primitive — business logic in a design-system component (AGENTS.md §I red flag).

---

## 9. SKELETONS, LOADING, EMPTY, SUCCESS

- **Two duplicate skeleton primitives.** `Skeleton` (`animate-pulse`, `role="status"`,
  `aria-label="Loading"`, 7 consumers) and `SkeletonBlock` (`rounded`/`lines`/`width`/`height`,
  `useReducedMotion`-aware, **no role/aria at all**, 3 consumers). `SkeletonBlock` is the "preferred"
  one per its own header (Skeleton.tsx:30) yet is the less accessible of the two.
- **Three loading indicators:** `Skeleton`, `SkeletonBlock`, `Spinner` (0 consumers, no accessible name),
  plus `Button`'s inline `Loader2` (Button.tsx:86) and at least 5 hand-written
  `border-*-transparent animate-spin` circles (AppLayout.tsx:116, 362; TenantAuthGuard.tsx:81;
  `index.html:107` boot shell).
- **Progress:** `ui/progress.tsx` (1 consumer) is hand-rolled; `@radix-ui/react-progress` is **not**
  in `package.json`. `aria-valuetext` is missing.
- **Empty:** `ui/EmptyState.tsx` (4 consumers). Its prop surface carries **both** the modern
  `action {label,onClick}` and the legacy `actionLabel`/`onAction`/`onActionClick` trio
  (EmptyState.tsx:50–56, 71–72) — a compatibility seam that has not been retired.
- **Success feedback:** no `SuccessState` component. Success is expressed as (a) `toast({variant:'success'})`,
  (b) `Badge variant="success"`, (c) `DataStatusBanner variant="success"`, (d) `CheckCircle`/`CheckCircle2`
  icons inlined in pages.
- **Zero-layout-shift:** `CardHeader` `p-5 sm:p-6` / `CardContent` `p-5 pt-0 sm:p-6 sm:pt-0` and
  `Skeleton` accept a caller-supplied size; no shared layout-skeleton templates exist, so shift behaviour
  is per-page.

---

## 10. ACCESSIBILITY EVIDENCE (repo-wide counts, `src/**/*.tsx`)

| Signal | Count |
|---|---|
| `aria-label` | **538** |
| `focus-visible` | **893** |
| `sr-only` | **84** |
| `aria-live` | **30** |
| skip links | **2** (AppLayout.tsx:147, PublicLayout.tsx:56) |
| `min-h-[44px]` | **343** | `min-w-[44px]` | **97** |
| `role="status"` | 46 | `role="region"` 19 | `role="tabpanel"` 18 | `role="tab"` 16 | `role="alert"` 15 | `role="tablist"` 10 | `role="button"` 10 | `role="radio"` 8 | `role="menuitem"` 8 | `role="group"` 7 | `role="tooltip"` 6 | `role="dialog"` 6 |

**Reduced motion (three separate mechanisms, partially redundant):**
1. `App.tsx:191 <MotionConfig reducedMotion="user">` (import at App.tsx:66) — the global framer-motion
   guard, cited at App.tsx:28/35/50. Covers `motion.*` components only.
2. `useReducedMotion()` from `motion/react` in **10 files** — `landing/HeroSection.tsx`,
   `landing/spatial/SpatialPrimitives.tsx`, `landing/HeroCopy.tsx`, `landing/SpatialWorkflowStrip.tsx`,
   `landing/SpatialStorySection.tsx`, `ui/ScrollScene.tsx`, `ui/AnimatedSection.tsx`, `ui/TiltCard.tsx`,
   `ui/SkeletonBlock.tsx`, `ui/WebGLBackground.tsx`; plus direct `matchMedia` checks in
   `HeroSection.tsx:129`, `TerrainHeroMap.tsx:294`, `DepthCard.tsx:68`.
3. One CSS block, `index.css:504–510`, which disables **exactly three** landing animations
   (`.spatial-scan-line::after`, `.layer-shimmer`, `.spatial-pulse-beacon::before`).
**Gap (FACT):** CSS-driven motion is not covered by any of these — `animate-pulse` (Skeleton, AppLayout
dots, Toast close), `animate-spin` (Loader2, boot shell), `animate-bounce` (AppLayout.tsx:304),
`animate-ping` (DataFreshnessPill.tsx:93), `.landing-noise`, `.maplibregl-*` transitions and
`transition-all duration-300` (index.css:218) all continue to animate under
`prefers-reduced-motion: reduce`. `MotionConfig` cannot reach them.
**Additional gap (FACT):** `MotionConfig reducedMotion="user"` is imported from `motion/react`
(App.tsx:66), but 3 files import `motion`/`AnimatePresence` from the sibling `framer-motion` package
(`map/ParcelIntelligenceDashboard.tsx:38`, `auth/DeveloperConsole.tsx:57`, `pages/SignInPage.tsx:54`);
the provider does not govern a different package's context, so reduced-motion intent is not guaranteed
there. `SignInPage.tsx:54` is the unauthenticated entry screen.

**Contrast — computed WCAG ratios (node probe, WCAG 2.x relative luminance).**

| Pair | Ratio | AA (4.5:1 normal text) |
|---|---|---|
| `Button` primary — `primary-600 #006699` bg + `text-white` (Button.tsx:58) | 6.25 | PASS |
| `Button` primary **HOVER** — `primary-500 #0e98d9` bg + `text-white` | **3.22** | **FAIL** |
| `ErrorState` — `text-state-error #dc2626` on `bg-state-error/10` (ErrorState.tsx:69,77) | **3.97** | **FAIL** |
| `Badge success` — `text-state-success` on `bg-state-success/10` (Badge.tsx:57) | **2.82** | **FAIL** |
| `Badge destructive` — `text-state-error` on `/10` (Badge.tsx:56) | **3.97** | **FAIL** |
| `Toast success/warning/info` (same `/10` + `text-state-*` formula, Toast.tsx:74–77) | **2.82 / 2.75 / 2.77** | **FAIL ×3** |
| `Input` placeholder — `text-surface-400` on `bg-surface-50` (Input.tsx:49) | **2.45** | **FAIL** (Input.tsx:28 claims "placeholder contrast AA") |
| `CardDescription` `text-surface-600` on `surface-50` (Card.tsx:78) | 7.24 | PASS |
| `surface-500` on `surface-100` (muted text, e.g. AppLayout.tsx:363) | 4.34 | FAIL (borderline) |
| Landing `text-white` on `surface-950 #020617` | 20.17 | PASS |
| **PublicLayout/AppLayout dark-mode `bg-surface-950` = `#ffffff` + `text-white`** | **1.00** | **TOTAL FAILURE (invisible)** |
| AppLayout mobile-drawer `text-emerald-400` on dark-mode `surface-950 #ffffff` | **1.74** | FAIL |
| dark-mode `state-*` on `/10` over `#121211` | 5.95–9.36 | PASS ×4 |

**Systemic pattern (INFERRED from the table, chain = the `/10` tint formula in ErrorState.tsx:69,
Badge.tsx:56–57, Toast.tsx:74–77 combined with the light `--state-*` values at index.css:201–204):**
the `state-*` token migration is **dark-mode safe and light-mode failing** — every tinted status surface
in light mode lands between 2.75:1 and 3.97:1, while in dark mode the same formula yields 5.95:1–9.36:1.

**Tooling:** `scripts/qa/axe-diag.mjs` exists but is **not wired to any npm script**
(package.json scripts are `dev, build, start, preview, seed, lint, test:quality, security:scan,
security:protect, prepare, deploy:hosting, deploy:azure, deploy:all, smoke`) and is not referenced in
`.github/`. It is mentioned only in prose at
`docs/engineering/domains/scripts-and-tooling.md:41`. `scripts/run-map-lighthouse-a11y.ts` likewise.
**FACT: there is no automated accessibility gate in CI.** (The `validate` job runs eslint, tsc, build,
`test:quality`; no axe/Lighthouse step.)
Note: `src/components/neighborhood/AccessibilitySummary.tsx` and
`src/components/property/AccessibilityScoreCard.tsx` are **property mobility scores**, not UI a11y.

**Enforcement:** `eslint-rules/` contains only 3 repo-local rules — `no-raw-firestore-writes`,
`no-undefined-firestore-payload`, `require-explicit-null-for-ids` — i.e. **zero design-token or a11y lint
rules** (`grep -n "no-restricted-syntax|tailwind|design" eslint.config.js` → no matches).
**Both `eslint.config.js` (124 L) and `eslint.config.ts` (119 L) are tracked** (git ls-files); the `.ts`
copy's own header notes it omits `unused-imports` and the custom rules → two divergent configs, one live.

---

## 11. DARK MODE MECHANISM + THE INVERSION-GUARD DEFECT

### 11.1 Mechanism (FACT)
1. **Anti-flash inline script** in `index.html:91–103` reads `localStorage['vite-ui-theme']` (default
   `'system'`) and adds/removes `class="dark"` on `<html>` **before** React.
2. **`ThemeProvider`** `src/contexts/ThemeContext.tsx:73` — `defaultTheme='system'`,
   `storageKey='vite-ui-theme'` (76). Effect at 112–135 removes `light`/`dark`, and for `'system'`
   resolves `matchMedia('(prefers-color-scheme: dark)')` **and subscribes to change** (117–127);
   otherwise `root.classList.add(theme)` (129).
3. **CSS**: `@custom-variant dark (.dark &)` (index.css:61) + the `.dark{}` variable block (259–283).
   Because `surface-*` utilities resolve through `var(--surface-*)`, a single class flip repaints the
   whole app — this is the design-system's core mechanism and it works.
4. **Persistence:** localStorage (140) + Zustand (`useAppStore.setState({theme})`, 133/142) +
   Firestore `user_profiles/{uid}.theme` + `updatedAt` (145–156), and a read-back on
   `onAuthStateChanged` (85–110).
5. **`ThemeToggle`** `src/components/ThemeToggle.tsx`: `variant="button"` (default) = one 44×44px
   light/dark switcher with `aria-pressed` + descriptive `aria-label` (146–166);
   `variant="segmented"` = `role="radiogroup"` with three `role="radio"` buttons (88–143).
   Mounted globally in the app header (AppLayout.tsx:318). A **third, duplicate** 3-way theme control is
   written inline in `src/pages/app/ProfilePage.tsx:573–603` instead of reusing `<ThemeToggle variant="segmented" />`.

### 11.2 Defects found
- **The landing inversion guard can never match (highest-severity finding in this domain).**
  `index.css:373` is `.dark main[class*="bg-surface-950"] { --surface-950:#020617; … }`, introduced at
  index.css:38 and documented at 352–358 as preventing white-on-white landing text.
  Enumeration of every `<main>` in `src/`: `AppLayout.tsx:357` (`bg-surface-100`),
  `PublicLayout.tsx:129` (**no bg class**), `App.tsx:133` (`bg-surface-50`).
  The dark editorial surfaces live on **divs**: `PublicLayout.tsx:55`
  (`div … bg-surface-950 text-surface-50`) and `Landing.tsx:77`
  (`div … bg-surface-950 text-white`), and Landing's own header states the root is deliberately a
  `<div>` (Landing.tsx:14, 41, 45, 74–75). `grep -rn "bg-surface-950" src --include=*.tsx` (code lines)
  = **362 matches, none on a `<main>`**.
  **INFERRED (chain: guard selector requires a `<main>` whose class contains `bg-surface-950`; no such
  element exists; in `.dark`, `--surface-950` → `#ffffff` (index.css:270) while `text-white` stays white
  (Landing.tsx:77; computed contrast 1.00:1):** for any user whose OS/theme resolves to dark, the public
  shell and landing render white backgrounds with white text and near-white borders
  (`border-surface-800` → `#f1eee6`), and the always-dark AppLayout mobile drawer
  (AppLayout.tsx:185, `bg-surface-950` + `text-emerald-400` + `text-surface-500` close button, guard
  excluded because it is a `motion.div`) inverts to a white sheet with 1.74:1 text.
  **TBD:** requires a browser render to confirm end-to-end visual outcome; the DOM/CSS evidence is
  conclusive but no headless probe was run in this session.
- **Zustand desync (FACT):** in `ThemeContext.tsx:117–127` the `system` branch `return`s before the
  store sync at 132–134, so `useAppStore.theme` never updates for system-resolved themes.
- **Re-subscribing auth listener (FACT):** the Firestore read effect (85–110) lists `theme` in its
  dependency array, so `onAuthStateChanged` is torn down and re-registered on every theme change, and
  the write path (145–156) writes the same field the read path applies — a potential
  local↔remote ping-pong.
- **`light` class is emitted but has no stylesheet** — `root.classList.add('light')` (129) with no
  `:root.light`/`.light{}` block in index.css; harmless, but `index.css:115` `root.classList.remove('light','dark')`
  implies a `.light` layer that does not exist.
- **`ThemeProvider` also carries `isMapFullscreen`** (ThemeContext.tsx:82, 158–162) — a map-view concern
  in the theme provider, consumed by AppLayout.tsx:104.
- Theme is written to Firestore `user_profiles/{uid}.theme` (148) while AGENTS.md §4 documents
  `userPreferences/{uid}` as the preference namespace — cross-domain divergence, noted for synthesis.

---

## 12. THE 10 REQUIRED UI STATES (AGENTS.md §9 / §M) — adoption matrix

| # | State | Reusable implementation? | Evidence |
|---|---|---|---|
| 1 | **Loading** | **PARTIAL** | `Skeleton` (7 consumers), `SkeletonBlock` (3), `Spinner` (**0 consumers**), `Progress` (1), `Button loading` (96 consumers). But `AppLayout.tsx:114–123` (auth splash), `AppLayout.tsx:359–366` (Suspense), `TenantAuthGuard.tsx:71–88`, `RequireAuth.tsx:68–84`, `index.html:106–116` boot shell are five **separate hand-written** loaders. |
| 2 | **Success** | **IMPROVISED** | No `SuccessState`. Only `toast({variant:'success'})` (39 consumer files use `useToast`), `Badge variant="success"`, `DataStatusBanner variant="success"` — plus per-page inline `CheckCircle` copy. |
| 3 | **Empty** | **YES, but weakly adopted** | `ui/EmptyState.tsx` — `role=status` + `aria-live=polite`, icon/title/description/action. **4 consumer files** out of ~40 `/app/*` pages. |
| 4 | **Error** | **YES, best-covered state** | `ui/ErrorState.tsx` (`role=alert`, `aria-live=assertive`, Error-message coercion at 61–62, optional Retry) with **5 consumers**; `Toaster`/`toast` at **39 files**; global `ErrorBoundary` at `src/main.tsx:92–140`. |
| 5 | **Unauthorized** | **NO component** | `RequireAuth.tsx:90` and `TenantAuthGuard.tsx:97` respond with `<Navigate to="/sign-in">`. There is no in-app "you are not signed in" surface; the only related UI is the loading splash. |
| 6 | **Forbidden** | **NO component** | `RBACGuard.tsx:48,56` `fallback = null` → denied UI silently disappears. **Exactly 1 call site** in the whole repo (`TenantUsersPage.tsx:353`). No `Forbidden.tsx`/`Unauthorized.tsx` exists anywhere in `src/` (find → none). |
| 7 | **Offline** | **PARTIAL, app-shell only** | `useNetworkStatus` (`src/hooks/useNetworkStatus.ts:37,45–50`, `navigator.onLine` + online/offline listeners) → `AppLayout.tsx:213–218` renders a `bg-state-error text-white` strip (4.83:1, passes AA). But only **2 files** use the hook. Service worker `public/sw.js` is registered (`main.tsx:143–152`). No `Offline` component; no route-level offline UI. |
| 8 | **Slow network** | **NO** | Zero matches for "Slow" in `src/**/*.tsx`. `src/lib/robustFetch.ts:67` implements retry/backoff, but there is **no progressive/skeleton-after-N ms, no latency badge, no "taking longer than expected" surface**. The nearest thing is a spinner. |
| 9 | **Retry** | **PARTIAL** | `ErrorState onRetry` (ErrorState.tsx:79–84) is the only reusable retry affordance. `AppLayout.tsx:229–234` improvises a "Re-sync Session" button that calls `window.location.reload()`; `ConfirmDialog` has an isLoading hold but no retry; header connectivity buttons call `checkAllServices` (AppLayout.tsx:279, 298). `robustFetch`/`firestoreRetry` retry silently with no user-visible attempt state. |
| 10 | **Partial failure** | **YES (conceptually) but off-token and barely adopted** | `DataStatusBanner.tsx:139–204` (`globalAlert`: enumerates offline services + failed sources into a bulleted list, plus "Partial Western Cape Coverage" at 153) and `ConnectionDashboard.tsx`; AppLayout derives `isAnyOffline/isAnyDegraded/isAnyChecking` (108–110, 126–137). Only **10 files** import `DataStatusBanner`, **1** imports `ConnectionDashboard`; `useConnectionHealth` reaches **4 files**. All of it is **raw `rose-*/amber-*/emerald-*`**, not `state-*`. |

**Score: 3 of 10 states have a genuinely reusable, adopted primitive (loading*, error, empty).
2 have no implementation at all (unauthorized, forbidden). 1 has no implementation anywhere
(slow network). The remaining 4 exist but are either app-shell-only or per-page improvised.**

**Also (FACT):** no route for unknown paths renders a state — `App.tsx:299`
`<Route path="*" element={<Navigate to="/" replace />} />`; there is no 404/NotFound view.
**`ErrorBoundary` fallback (main.tsx:117–139) is inline-styled with raw hex (`#fee2e2`, `#991b1b`,
`#dc2626`, `white`), uses no design token, has no `role="alert"`, no focus management, and prints the
raw error string and full `componentStack` to the end user in a `<details>`** — which conflicts with
AGENTS.md §J ("user-safe client messages; server-only stack traces").

---

## 13. PARTIALLY IMPLEMENTED / STUBS / DEAD CODE (design-system scope)

1. **Dead z-index token scale** — 11 `@theme` tokens, 0 generated utilities (§3).
2. **Dead animation vocabulary** — `animate-in/out`, `fade-*`, `zoom-*`, `slide-*` written 92+ times with
   no plugin (§3). Affects Dialog, AlertDialog, Drawer, Sheet, Toast, select, DropdownMenu, plus ~20
   app modals.
3. **Unused typography scale** — `--text-display-xl/lg/md`, `--text-h1/h2/h3`, `--text-body`,
   `--text-small` are used **0 times**; only `--text-meta` (16 uses). Compiled CSS contains only
   `.text-meta`. `body` is `text-sm` (index.css:298), i.e. pages use raw `text-xs|sm|base|lg|xl|2xl|3xl`.
4. **Unused spacing scale** — `--spacing-workspace-xs…4xl`: **0 usages** of any `*-workspace-*` utility.
5. **Unused panel tokens** — `--panel-*`: **0 usages**.
6. **Unused elevation scale** — `--shadow-elevation-1/2/3`: 1 + 6 + 3 usages respectively
   (landing-heavy); the rest of the app uses raw `shadow-sm/md/lg/xl/2xl` and ~40 inline
   `shadow-[…]` arbitrary values (e.g. AppLayout.tsx:295, MapPage.tsx:7085).
7. **Unused `@utility` definitions** — `style-text-balance`, `style-text-glow` (index.css:285–291):
   **0 usages**.
8. **19 of 45 primitives with zero consumers** (§4.1) — including all of `Tabs`, `Table`, `Select`,
   `Checkbox`, `DropdownMenu`, `Sheet`, `Drawer`, `Label`, `Tooltip`, `Breadcrumb`, `Separator`, `Spinner`.
   Meanwhile the app hand-rolls tabs (`role="tab"` 16×, `role="tabpanel"` 18×, `role="tablist"` 10× —
   e.g. `map/drawer/DrawerTabBar.tsx`), selects (47 native `<select>`), tables (27 native `<table>`),
   dialogs (only 10 `role="dialog"`/`aria-modal` sites) and 9 separate `*Modal.tsx` surfaces.
9. **Orphaned 3D/landing modules** — `MapFlythrough.tsx` and `ObservedChartContainer.tsx` have **0
   references anywhere**; `ScrollScene.tsx` appears only inside a comment
   (`landing/SpatialStorySection.tsx:46`: "FlythroughScrollScene compositing removed");
   `AnimatedSection`, `DepthCard`, `TiltCard`, `FloatingElement` have 0 external imports and were
   deliberately removed from the barrel (index.ts:29–32).
10. **`components.json`** points at a non-existent `tailwind.config.js` and keeps v3-era keys (§4.2).
11. **Two ESLint flat configs tracked** (`eslint.config.js` + `eslint.config.ts`) with different rule sets.
12. **Two theme-state stores** (`contexts/ThemeContext.tsx` + `store/appStore.ts:78–90` / `store/index.ts:59`)
    kept in sync by hand, and only in one direction.
13. **Duplicate/conflicting package declarations (FACT, exact lines):** `framer-motion ^13.4.6`
    (package.json:89) **and** `motion ^13.4.6` (96) are both declared; `motion/react` is imported at
    **101 sites** while `framer-motion` is imported at **3** (`map/ParcelIntelligenceDashboard.tsx:38`,
    `auth/DeveloperConsole.tsx:57`, `pages/SignInPage.tsx:54`) → two parallel animation runtimes, which
    means `App.tsx:191 <MotionConfig reducedMotion="user">` (a `motion/react` provider) cannot govern
    those three files' `motion`/`AnimatePresence` usage.
    `vaul ^1.1.2` (package.json:119) is declared with **0 imports in `src/`** — and `ui/Drawer.tsx` is
    built on Radix dialog, not vaul.
    `@radix-ui/react-navigation-menu ^1.2.22` (38) is declared with **0 imports**.
    `@radix-ui/react-progress` is **not** declared while a hand-rolled `progress.tsx` exists.
    Declared `tailwindcss ^4.1.14` (114) vs installed `4.3.3` (probed via `require`) — the `z`-namespace
    finding was verified against the installed 4.3.3 build.
14. **Fynbos accents are half-applied.** They **do** compile (`.bg-fynbos-green` ×2,
    `.border-fynbos-green` ×2, `.text-fynbos-gold` ×1, `.via-fynbos-gold` ×1 in dist CSS) and appear at
    8 code sites (`MapController.tsx:359`, `ReportGeneratorPanel.tsx:110`, `SandboxPanel.tsx:222`,
    `spatial/SpatialPrimitives.tsx:58,154`, `CTASection.tsx:87`, `LiveMvpGisCard.tsx:301–302`).
    But `SpatialPrimitives.tsx:58` pairs `border-fynbos-green/30 bg-fynbos-green/10` with a raw
    `text-emerald-300` label, and `LiveMvpGisCard.tsx:302` prints the literal token name
    `"{current.zoningCode} - fynbos-gold"` as user-facing copy. `--color-fynbos-green` is a single
    unshaded value, so no `fynbos-green-500` style ramp exists.
15. **`EmptyState` legacy prop seam** not retired (EmptyState.tsx:33, 50–56).
16. **`public/capewise-banner.png`** referenced twice in `index.html:20,27` but absent from `public/`.

---

## 14. RISKS & WEAKNESSES

| Sev | Risk | Basis |
|---|---|---|
| **P0** | White-on-white public shell + landing whenever dark resolves; always-dark mobile drawer inverts to white with 1.00:1 / 1.74:1 text | index.css:270 + 373 guard never matching (§11.2) |
| **P0** | Every app-authored modal/palette/tour using `z-modal`/`z-toast` has **no stacking guarantee**; overlays compete at `z-index:auto`, so an `OnboardingModal` or `OmniSearchPalette` can render under sibling fixed elements | index.css:174–184 wrong namespace; compiled CSS has only `.z-0…z-50` |
| **P1** | Light-mode status surfaces (Toast/Badge/ErrorState) are all 2.75–3.97:1 — AA non-compliant for body text; the `state-*` migration *introduced* this in light mode | contrast probe (§10) |
| **P1** | `Button` primary hover regresses to 3.22:1 with white label (Button.tsx:58 `hover:bg-primary-500`) | contrast probe |
| **P1** | No form library, no `aria-invalid`/`aria-required`, no field↔error association, 73 % of inputs bypass `ui/Input`, `ui/Label` dead | §8 |
| **P1** | No unauthorized/forbidden UI; `RBACGuard` default fallback is `null` (silent hiding of privileged affordances with no explanation) | RBACGuard.tsx:56 |
| **P1** | No automated a11y gate; `axe-diag.mjs` unwired; no design-token lint rule; two eslint configs | §10 |
| **P1** | Global error screen exposes stack traces to users and is unthemed | main.tsx:117–139 |
| **P2** | `GuidedTour` overlay lacks dialog semantics and Escape; `ToastClose` is 32 px and `opacity-0`; toast queue silently drops the 4th toast | §7 |
| **P2** | Two focus conventions (`ring-focus-ring` vs `outline-[var(--focus-ring)]`) and two skip-link colours (`bg-primary-500` vs `bg-primary-600`) | AppLayout.tsx:149 vs PublicLayout.tsx:58 |
| **P2** | `primary-*` scale is non-monotonic: `primary-600 #006699` (74) is **darker** than `primary-700 #0369a1` (75) — breaks the "higher shade = darker" assumption used across Button/Card/Progress/Spinner | index.css:73–76 |
| **P2** | `indigo-*` duplication (not `var()` aliasing) can silently desync; 13 `indigo-` code references remain | index.css:85–95 |
| **P2** | 119 `slate-*` code references remain (explicitly banned for surfaces/borders) incl. `map/LayerPanel.tsx`, `map/FeaturePopup.tsx`, `map/CadastreDataTableModal.tsx`, `compare/PropertyComparisonModal.tsx` | grep probe |
| **P2** | Theme writes/reads `user_profiles/{uid}.theme` while re-subscribing `onAuthStateChanged` on every theme change; Zustand never synced for `system` | ThemeContext.tsx:85–135 |
| **P2** | No motion tokens + no reduced-motion coverage for CSS animations (`animate-pulse|spin|bounce|ping`) | index.css:504–510 vs counts |
| **P3** | Footer "100% Online" is a hardcoded claim; `public/capewise-banner.png` missing; favicon colours ≠ canonical primary; `manifest.json` theme colour contradicts `index.html` | PublicLayout.tsx:152, index.html:20/27/10, icon.svg, manifest.json:9–10 |
| **P3** | `PermissionToggle` (a `ui/` primitive) performs `fetch POST` — network + auth surface inside the design system | PermissionToggle.tsx:86–96 |
| **P3** | `DataStatusBanner` "Assuming 4 required fields" magic number in a status path | DataStatusBanner.tsx:82 |

---

## 15. DOC-vs-REALITY DIVERGENCES (design-system)

| Doc claim (source) | Reality | Evidence |
|---|---|---|
| "`--z-*` Generates utilities: z-canvas, z-status, z-controls, z-tool-strip, z-dock, z-drawer, z-modal, z-toast" (index.css:171–173, in-file) | **No such utilities exist.** Tailwind v4 reads `--z-index-*`. | dist CSS `.z-*` = 0…50 only; `node_modules/tailwindcss/dist/lib.js` `themeKeys:["--z-index"]` |
| "Typography scale … Generates utilities text-display-xl/lg/md, text-h1/h2/h3, text-body/small/meta" (index.css:20–21, 117–121) | Tokens exist and are valid, but **8 of 9 are never used**; pages use raw `text-xs…text-3xl` | grep counts (§13.3) |
| "spacing scale … Generates utilities gap-workspace-*" (index.css:146–148) | **0 usages**; and `gap-workspace-*` is not even in the compiled output | grep |
| "panel dimension tokens for tri-panel workspace" (index.css:48–49, 159–163) | **0 usages**; tri-panel is `react-resizable-panels` with `autoSaveId` | WorkspacePanelLayout.tsx:703 |
| "`@import tailwindcss + Google Fonts (Inter, Space Grotesk, JetBrains Mono)`" (index.css:19) | No font `@import` in CSS; fonts load only from `index.html:42–44` over the network | index.css:59 |
| "Landing dark-editorial pin: `.dark` MUST NOT invert landing surface-950 … see guard at file end" (index.css:38, 352–358) | Guard selector requires `<main class*=…>`; **no `<main>` carries `bg-surface-950`** | §11.2 |
| "surface-950 … is **not sanctioned for surface use** … Do not reach for it" (AGENTS.md §7; design-tokens.md:26–27) | **362 code usages**, including both layout roots and the landing hero | grep |
| "Never use `white`, `black`, `slate-*`, `zinc-*`" (design-tokens.md:24) | `text-white` 716 code lines, `bg-white` 48, `bg-black` 21, `slate-*` 119, `bg-black/80` in AppLayout.tsx:176 | grep |
| "Use `primary-*`, never raw hex" (§7 / design-tokens.md:18–19) | Raw hex in `index.css:497–501` zoning ramp + `rgba(14,152,217,…)` repeated 4×; `public/icon.svg` gradients; `main.tsx:117–139` inline styles | reads |
| "never `indigo-*` directly" (§7) | `bg-indigo-600` at `map/DockedHUDToolbar.tsx:486`; `'#6366f1' // indigo-500` at `neighborhood/NeighborhoodMapLayers.tsx:59` | grep |
| "Semantic status: `state-success|warning|error|info`" (§7) — and Toast.tsx:37 / ErrorState.tsx:33–34 claim full migration | **Migration incomplete**: `DataStatusBanner` (the flagship multi-source banner), `ConfidenceBadge`, `SourceBadge/ProvenanceBadge`, `DataFreshnessPill`, `PublicLayout`, `AppLayout` header chrome all use raw `emerald-/rose-/amber-/sky-/blue-` instead | reads (§4.1) |
| "focus-ring flips **primary-600 ↔ primary-400**" (AGENTS.md §7) | It flips **primary-500** (`#0e98d9`, index.css:205) ↔ primary-400 (`#38bdf8`, index.css:277). `primary-600` is `#006699`. | index.css:73, 205, 277 |
| "Input … placeholder contrast AA" (Input.tsx:28) | `text-surface-400` on `bg-surface-50` = **2.45:1** | contrast probe |
| "DataStatusBanner … >= 7:1 contrast across all alert variants" (DataStatusBanner.tsx:38) | The tinted light-mode combinations computed 2.75–3.97 for the same `/10`-style pattern; banner itself uses `amber-900`/`text-amber-300` pairs, unverified per-pair; the ≥7:1 assertion is unsupported | contrast probe + read |
| "Toast viewport bottom-right on desktop, full-width bottom on mobile" (Toast.tsx:36) | Code is `fixed top-0 … sm:bottom-0 sm:right-0 sm:top-auto` (Toast.tsx:60) — mobile is **top**-anchored, not bottom | read |
| "Prefer this component over `window.confirm()`" + "zero real alert() invocations" (design-tokens.md:62–63) | **CONFIRMED TRUE** — all 3 grep hits are comments | §7 |
| "`src/theme/colors.ts` + `capeTownPalette.ts` removed — never restore" (§7 / design-tokens.md:48–49) | **CONFIRMED ABSENT** (`src/theme/` has no such files) | find |
| "10 core UI states … explicit handling" (§9/§M) | 2 states absent, 1 absent everywhere, 4 improvised | §12 |
| `components.json` "tailwind.config": "tailwind.config.js" | file does not exist | ls |
| ".claude/rules + adapters COMPRESS only, never extend" (§2) | `eslint.config.ts` is a tracked second live-looking config; `docs/engineering/domains/scripts-and-tooling.md:41` names `axe-diag.mjs` as "maintained" while nothing runs it | reads |

---

## 16. OPEN QUESTIONS

1. Is dark mode actually shipped/default to end users? The §11.2 white-on-white defect only manifests
   when `.dark` resolves; if the deployed audience is always light (`defaultTheme='system'` makes it
   OS-driven), severity depends on real OS settings. Not determinable from the repo.
2. Was `tailwindcss-animate` (or `tw-animate-css`) intended? 92 dead class occurrences across ~30 files
   suggests a planned migration that never landed; needs a product decision (add plugin vs delete classes).
3. Is the `--z-*` scale meant to become `--z-index-*`, or should the 21 dead `z-modal/z-toast/...` sites
   be rewritten to `z-50`/arbitrary values? Both paths change stacking order.
4. Should `surface-950` be sanctioned (it is load-bearing for landing + AppLayout drawer + 362 sites) or
   should the doc be enforced by a lint rule? Decision needed, not derivable.
5. Are the 19 zero-consumer primitives intended for future pages, or should they be deleted? No
   roadmap evidence found inside `src/`; `docs/` roadmaps are another domain.
6. Should `Landing` be re-parented to a `<main>` (fixing the guard) or should the guard selector be
   widened to `.dark [class*="bg-surface-950"]`? Landing.tsx:45 explicitly forbids nesting a second
   `<main>`.
7. Which ESLint config is authoritative — `eslint.config.js` or `eslint.config.ts`? Both are tracked.
8. Is `framer-motion` (declared, unused) or `vaul` (declared, unused) or
   `@radix-ui/react-navigation-menu` (declared, unused) load-bearing for any unbuilt feature?
9. Was `@radix-ui/react-progress`/`react-collapsible`/`react-popover`/`react-radio-group`/`react-slider`
   ever intended? None are declared, yet `select`/`dropdown`/`slider`-style controls are hand-rolled in
   `src/components/map/controls/UnifiedMapControlStack.tsx` (sliders) — needs owner confirmation.
10. Are there Figma/design-source files that define radius/motion/breakpoint scales? None referenced
    from `src/index.css` or `docs/engineering/domains/design-tokens.md`.
11. `PublicLayout.tsx:152` "100% Online" — is this a placeholder pending `useConnectionHealth` wiring?
12. Does the `xs:` breakpoint in AppLayout.tsx:257 need to be added to `@theme` or removed?
