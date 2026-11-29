<!--
FILE: docs/agent-tooling/UNSLOP-AUDIT.md
PURPOSE: Read-only Unslop audit of the CapeWise UI — problems, affected screens, severity, recommended direction, estimated impact, and the files likely affected. No UI code was changed.
LAST-VERIFIED: 2026-11-28 (post-audit corrections applied)
CHANGE NOTES:
  - 2026-11-28: Created during the multi-agent tooling audit/install task. Audit-only: findings are evidence-backed observations from static inspection, not a rewrite.
  - 2026-11-28: Reconciled the executive-summary impact estimate with the §5 totals, corrected the `ComparableSalesFinder.tsx` path (it lives under `src/components/property/`, not `src/components/map/`), corrected the `MapPage.tsx` line count (6,431), and aligned every per-finding file count with the file list beneath it.
-->

# UNSLOP AUDIT — CapeWise UI

**Mode:** read-only audit. **No UI code was modified.**
**Method:** static inspection with `grep`/`read` against the Unslop signs reference
(`references/signs.md`), plus the repo's own token contract (`src/components/AGENTS.md` §1).
**Screens audited:** landing (`/`), signup (`/signup`), tenant registration (`/register-tenant`),
first-run app shell (onboarding), authenticated map (`/app/map`).

**How to read severity**
| Severity | Meaning |
|---|---|
| 🔴 **Blocker** | Violates a repo contract (token, contrast, accessibility) or actively harms comprehension. Fix before shipping UI work. |
| 🟠 **Major** | Recognisable slop pattern that flattens hierarchy or reads as generic/AI-made. |
| 🟡 **Minor** | Localised inconsistency; cheap to fix, low blast radius. |
| 🟢 **Nit** | Polish. Optional. |

---

## 0. Executive summary

CapeWise is **not** a purple-gradient-and-emoji app. It has a real token system, a deliberate
`surface-*`/`primary-*`/`state-*` palette, self-hosted fonts, and a GIS surface that is mostly
functional. The slop is **concentrated**, not systemic:

1. **The public marketing layer is the slop hotspot.** The landing hero uses gradient text, glass
   cards, drop-shadows and scale-on-hover CTAs — the exact combination Unslop flags as
   "could belong to any product".
2. **The authenticated map has a smaller, different problem:** glow shadows and `animate-pulse` on
   mode indicators, plus emoji used as status icons inside dense professional panels. Its heavy
   uppercase label system is **deliberate and appropriate** for a GIS tool — it should not be
   "fixed" into sentence case.
3. **The signup surface breaks the repo's own token rule** (`white`/`black` surfaces, `rotate-3`,
   `rounded-[2rem]`) — that is a governance conflict, not merely a taste issue.

**Estimated total impact if all Major+Blocker findings are addressed:** ~21 files, ~100 LOC changed,
0 backend/API changes, 0 data-model changes. Estimated effort: **2–3 focused PRs**, not a rewrite.

---

## 1. Affected screens at a glance

| Screen | Route | Slop density | Dominant problem | Severity ceiling |
|---|---|---|---|---|
| Landing | `/` | **High** | Gradient text, glass chrome, scale-on-hover CTAs, excessive uppercase micro-labels | 🟠 Major |
| Signup | `/signup` | **Medium** | Glass panels, `rotate-3` icon, `bg-white/5` token breach | 🔴 Blocker |
| Tenant registration | `/register-tenant` | **Medium** | `rounded-[2rem]` glass card, heavy uppercase tracking, token breaches | 🔴 Blocker |
| Onboarding (first run) | `/signup` → `/register-tenant` → `/app` | **Medium** | No dedicated onboarding surface; the gap is carried by the app shell | 🟡 Minor |
| App shell | any authenticated route | **Low–Medium** | Emoji icons in the user menu, uppercase tracked portal label, one coloured glow | 🟡 Minor |
| Map | `/app/map` | **Low (in-tool) / High (chrome)** | Glow shadows + pulse on mode indicators, emoji as status icons | 🟠 Major |

---

## 2. Findings

### 2.1 🔴 BLOCKER — Raw `white`/`black` surfaces on the public signup surface

**Repo rule:** `src/components/AGENTS.md` §1 — *"Never use `white`, `black`, `slate-*` or `zinc-*` for
surfaces or borders."* The sanctioned public carve-out is `surface-950` inside `.public-editorial`
(LPD-005).

**Evidence**
| File:line | Code |
|---|---|
| `src/pages/SignUpPage.tsx:164` | `bg-white/5 rounded-3xl ... border border-white/10 ... backdrop-blur-xl` |
| `src/pages/SignUpPage.tsx:241` | `... border-white/5` |
| `src/pages/RegisterTenantPage.tsx:157` | `bg-surface-900/60 backdrop-blur-2xl ... border border-surface-800` (surface tokens — correct) but `shadow-[0_40px_100px_-20px_rgba(0,0,0,0.8)]` uses a raw black rgba |
| `src/components/map/GooglePlacePanel.tsx:109` | `bg-gradient-to-t from-black/80 to-transparent` |

**Recommended direction:** replace `bg-white/5` / `border-white/10` with `bg-surface-900/40` and
`border-surface-800`; replace the raw rgba shadow with the `shadow-elevation-*` scale already defined
in `src/index.css`.

**Estimated impact:** 3 files (4 sites), ~10 lines. Low risk — mechanical token substitution.
**Files likely affected:** `src/pages/SignUpPage.tsx`, `src/pages/RegisterTenantPage.tsx`,
`src/components/map/GooglePlacePanel.tsx`.
(`src/components/map/FeaturePopup.tsx:498` and `src/components/map/StreetViewPanel.tsx:97` were
re-checked and already use `surface-*` tokens — they are not breaches.)

---

### 2.2 🟠 MAJOR — Gradient text in the landing H1

**Evidence** — `src/components/landing/HeroCopy.tsx:78`

```tsx
<span className="text-transparent bg-clip-text bg-gradient-to-br from-surface-50 via-primary-200 to-primary-400">
  mapped.
</span>
```

Unslop `signs.md` → *"Gradient text in headings, numbers or the logo → solid primary text color."*

**Recommended direction:** make the whole headline one solid colour (`text-surface-50`), and let the
**map itself** carry the colour — the hero already renders a live terrain map behind the copy
(`TerrainHeroMap.tsx`, 614 lines). The word "mapped" should be pointed at the map, not decorated.

**Estimated impact:** 1 file, ~2 lines. Zero risk.
**Files likely affected:** `src/components/landing/HeroCopy.tsx`.

---

### 2.3 🟠 MAJOR — `font-extrabold` + `drop-shadow` on the landing H1

**Evidence** — `src/components/landing/HeroCopy.tsx:75`

```tsx
className="pointer-events-none mb-5 font-display text-4xl font-extrabold leading-[1.04] tracking-tight text-white drop-shadow-md ..."
```

Unslop `signs.md` → *"Headings at weight 800 or 900 → 400 to 500 and size for hierarchy."* The
`drop-shadow-md` is a second glow layered on the gradient-text problem.

**Recommended direction:** `font-display` at `font-medium` (or 400) with the size doing the hierarchy
work. The display face already carries the character; the weight does not need to.

**Estimated impact:** 1 file, 2 class changes. **Do not** change `font-display` → `font-sans`; the
display face is part of the product identity.
**Files likely affected:** `src/components/landing/HeroCopy.tsx`.

---

### 2.4 🟠 MAJOR — Scale-on-hover on every landing CTA and badge

**Evidence**
| File:line | Code |
|---|---|
| `src/components/landing/HeroCopy.tsx:104` | primary CTA — `hover:scale-105 ... active:scale-95` + `shadow-xl shadow-primary-600/30` |
| `src/components/landing/HeroCopy.tsx:110` | secondary CTA — `hover:scale-105 ... active:scale-95` |
| `src/components/landing/HeroSection.tsx:343` | badge — `hover:scale-105 transition-transform duration-200` |
| `src/pages/SignUpPage.tsx:291` | `group-hover:scale-110 transition-transform` |

Unslop `signs.md` → the recurring scale-on-hover is a template tell. It also **breaks the 44px touch
target contract** by scaling the hit area during interaction, and `active:scale-95` on a text link
reads as a toy.

**Recommended direction:** keep the 44–48px target, drop the scale, keep a colour/opacity shift on
hover. Reserve scale for one deliberate moment (see §5).

**Estimated impact:** 4 files, ~8 lines.
**Files likely affected:** `src/components/landing/HeroCopy.tsx`, `src/components/landing/HeroSection.tsx`,
`src/pages/SignUpPage.tsx`, `src/pages/RegisterTenantPage.tsx`.

---

### 2.5 🟠 MAJOR — Glass cards on the landing hero and solutions section

**Evidence**
| File:line | Code |
|---|---|
| `src/components/landing/HeroSection.tsx:424` | `rounded-2xl border border-primary-500/30 bg-surface-950/90 p-5 shadow-2xl backdrop-blur-xl` |
| `src/components/landing/HeroSection.tsx:465` | `rounded-2xl border border-surface-50/10 bg-surface-950/88 p-3 shadow-2xl backdrop-blur-md` |
| `src/components/landing/CustomerSolutionsSection.tsx:350` | `rounded-3xl ... shadow-2xl backdrop-blur-xl` |
| `src/components/landing/CustomerSolutionsSection.tsx:434` | `rounded-2xl border border-surface-700/40 bg-surface-900/60 backdrop-blur-sm` |
| `src/components/landing/DataSourceChip.tsx:71` | `bg-surface-900/50 ... rounded-full border border-surface-800/50 backdrop-blur` |

Unslop `signs.md` → *"Glass cards with a white inner highlight and a colored shadow → plain raised
surface with a hairline."*

**Recommended direction:** replace `backdrop-blur-*` + `shadow-2xl` with a plain `surface-*` fill and a
hairline border. The scrim gradients in `Landing.tsx:289-293` that keep text legible over the map
should **stay** — those are functional legibility scrims, not decoration.

**Estimated impact:** 3 files (5 sites), ~12 lines. Must re-check text contrast over the terrain map.
**Files likely affected:** `src/components/landing/HeroSection.tsx`,
`src/components/landing/CustomerSolutionsSection.tsx`, `src/components/landing/DataSourceChip.tsx`,
plus `src/pages/Landing.tsx` (scrims — verify only).

---

### 2.6 🟠 MAJOR — Uppercase + wide-tracking micro-labels

**Evidence** — `src/components/landing/HeroSection.tsx:339, 343, 400, 428, 447, 477, 490, 513, 526, 534, 542, 572, 656`
(every one pairs `uppercase` with `tracking-wider`/`tracking-widest`/`tracking-[0.3em]`), and
`src/pages/SignUpPage.tsx:229, 240, 277, 280`, `src/pages/RegisterTenantPage.tsx:143, 173, 194, 224`.

Unslop `signs.md` → *"Uppercase labels with wide tracking → sentence case."*

**Recommended direction:** uppercase is fine for **two or three** genuinely categorical labels
(a badge, a section eyebrow). It stops being craft when every 10px label is uppercase — the reader
can no longer tell a category from a control. Convert the repeated micro-labels to sentence case and
keep the tracked-uppercase treatment for at most the badge and the section eyebrow.

**Estimated impact:** ~21 sites across 3 files, ~20 lines. **Copy-visible** — product review needed.
**Files likely affected:** `src/components/landing/HeroSection.tsx`, `src/pages/SignUpPage.tsx`,
`src/pages/RegisterTenantPage.tsx`.

---

### 2.7 🟠 MAJOR — Glow shadows on map mode indicators

**Evidence**
| File:line | Code |
|---|---|
| `src/components/map/DrawToolbar.tsx:179` | `ring-2 ring-emerald-500 ring-offset-1 shadow-[0_0_12px_rgba(16,185,129,0.4)] animate-pulse border-emerald-200` |
| `src/components/map/DrawToolbar.tsx:192` | `bg-violet-600 text-surface-100 shadow-[0_0_12px_rgba(124,58,237,0.3)]` |
| `src/components/map/DrawToolbar.tsx:239` | `shadow-[0_0_12px_rgba(14,152,217,0.4)]` |
| `src/components/map/MapController.tsx:343` | `shadow-[0_0_10px_rgba(16,185,129,0.3)]` |
| `src/components/property/ComparableSalesFinder.tsx:623` | `border-cyan-500 shadow-[0_0_15px_-3px_rgba(6,182,212,0.15)]` |
| `src/layouts/AppLayout.tsx:362` | `shadow-[0_0_12px_rgba(239,68,68,0.15)]` |

Unslop `signs.md` → *"Colored glows … → remove, depth from surface steps and hairlines."* A glow on a
**mode indicator** also fights the map itself: the toolbar sits on top of live geospatial imagery, and
a pulsing green bloom is the single most visible thing on the canvas.

**Additional finding — `violet-600` at `DrawToolbar.tsx:192` is a token breach**, not just a taste
issue: `src/components/AGENTS.md` §1 bans `indigo-*` and the design system is `primary-*`/`state-*`.
`violet-600` is off-system entirely.

**Recommended direction:** replace every glow with the existing `ring-*` + `state-*` colour language
and a hairline border. `animate-pulse` on the draw-mode indicator should go — a tool that pulses
forever is noise after the third draw.

**Estimated impact:** 4 files (6 sites), ~8 lines.
**Files likely affected:** `src/components/map/DrawToolbar.tsx`, `src/components/map/MapController.tsx`,
`src/components/property/ComparableSalesFinder.tsx`, `src/layouts/AppLayout.tsx`.

---

### 2.8 🟠 MAJOR — Emoji used as status icons in professional panels

**Evidence** (11 in `src/components/map/`, plus the app shell)
| File:line | Glyph |
|---|---|
| `src/components/map/FeaturePopup.tsx:345` | 🌊 "Shallow Water Table" |
| `src/components/map/FeaturePopup.tsx:577` | ✅ "Verified" |
| `src/components/map/LayerPanel.tsx:197, 710` | ⚠️ error state |
| `src/components/map/NearbyPlacesCard.tsx:187` | ★ rating |
| `src/components/map/ParcelHoverTooltip.tsx:120` | 🌊 |
| `src/components/map/3d/MassingMetricsHUD.tsx:52, 59` | ✕ ⚠️ |
| `src/layouts/AppLayout.tsx:451, 456` | 👤 🚪 (user menu) |

Unslop `signs.md` → emoji as UI chrome is a primary AI-slop tell. Here it is worse than cosmetic:
emoji render differently per platform, carry no accessible name, and in a cadastral popup next to a
legal-grade disclaimer they undercut the seriousness of the data.

**Recommended direction:** replace with the `lucide-react` icons already imported throughout the
project (`ShieldCheck`, `AlertTriangle`, `Droplets`, `Star`, `User`, `LogOut` are all already in use
elsewhere). Keep emoji **only** inside prose.

**Estimated impact:** 6 files (7 sites), ~11 lines. Needs an a11y pass on the replacement icons.
**Files likely affected:** the six files above.

---

### 2.9 🟡 MINOR — Blurred colour blob in the AI zoning panel

**Evidence** — `src/components/property/AIZoningPanel.tsx:196`

```tsx
<div className="w-16 h-16 bg-emerald-500/5 rounded-full blur-2xl pointer-events-none" />
```

Unslop `signs.md` → *"Radial color washes or blurred blobs behind content → remove."*

**Recommended direction:** delete the blob; use a `state-success/10` tinted panel instead.
**Estimated impact:** 1 file, 1 line deleted.
**Files likely affected:** `src/components/property/AIZoningPanel.tsx`.

---

### 2.10 🟡 MINOR — `animate-ping` map marker on the landing story map

**Evidence** — `src/components/landing/SpatialStoryMap.tsx:244`

```tsx
<div className="w-12 h-12 rounded-full border border-primary-400/40 bg-primary-500/10 animate-ping motion-reduce:animate-none" />
```

The `motion-reduce:animate-none` guard is **good practice** and should be kept wherever motion
remains — but a perpetual ping on a map marker competes with the real marker animation.

**Recommended direction:** replace the ping with a single expanding transition on entry, or a static
halo ring.
**Estimated impact:** 1 file, ~2 lines.
**Files likely affected:** `src/components/landing/SpatialStoryMap.tsx`.

---

### 2.11 🟡 MINOR — App-shell portal label and user-menu emoji

**Evidence**
| File:line | Code |
|---|---|
| `src/layouts/AppLayout.tsx:240` | `font-display font-black text-xs tracking-widest text-emerald-400` → "CAPEWISE PORTAL" |
| `src/layouts/AppLayout.tsx:451, 456` | 👤 / 🚪 emoji in the user menu |

**Recommended direction:** `font-black` → `font-semibold`; drop `tracking-widest` on a 12px label;
replace the emoji with `lucide-react` icons (already used in the same file).
**Estimated impact:** 1 file, ~4 lines.
**Files likely affected:** `src/layouts/AppLayout.tsx`.

---

### 2.12 🟢 NIT — Repo-wide density signals (context, not a work list)

| Signal | Count | Where | Reading |
|---|---|---|---|
| `rounded-full` | 501 | `src/` | High, but mostly map markers and status pills — legitimate in a GIS tool. **Not** a target. |
| `uppercase` + `tracking-*` | 288 in `src/components/map/` | map | **Deliberate.** A monospace-uppercase micro-label system is the right language for map legends and layer status. **Do not mass-convert.** |
| Arbitrary px spacing (`mt-[Npx]` etc.) | 806 | `src/pages`, `src/components` | Token drift; a separate cleanup task, not an Unslop fix. |
| Raw hex in JSX | 461 | `src/pages`, `src/components` | Mostly map rendering colours (layer hexes), where literal values are correct. Needs per-case review, not a blanket replace. |
| `transition-all` | 123 in `src/components/map/` | map | Should become transition-property-specific, but low visual impact. |
| `font-bold` / `font-extrabold` / `font-black` | 2064 (all bold weights) | `src/` | The headline cases in §2.3 and §2.11 are the real targets. |

> These counts are **context**, not findings. A blanket "fix all 501 rounded-full" pass would damage a
> GIS product. The audit's job is to name the handful of places where craft is missing, not to
> homogenise.

---

## 3. What is *not* slop (do not "fix" these)

| Thing | Why it stays |
|---|---|
| Gradient scrims over the hero map (`Landing.tsx:289-293`, `HeroSection.tsx:320-324`) | Functional legibility layers — the copy sits on live raster imagery. |
| `backdrop-blur-2xl` behind the signup form (`SignUpPage.tsx:174`) | Depth on a full-bleed dark form; acceptable if the `bg-white/5` breach in §2.1 is fixed. |
| Monospace uppercase micro-labels in map panels | A working technical-language system. Converting these to sentence case would *reduce* clarity. |
| `rounded-full` map markers and status pills | Geometry, not decoration. |
| The dense `MapPage.tsx` (6,431 lines) | Size is a **code-architecture** concern, not a visual-craft one. Address it separately (§5, PR C). |
| `animate-ping` on `SpatialStoryMap.tsx:244` *with* `motion-reduce:animate-none` | The reduced-motion guard is the correct pattern — see §2.10 for the narrower fix. |

---

## 4. Recommended direction

**The direction has to come from the product.** CapeWise's world is not "gradient SaaS" — it is
**surveying**: erf numbers, zoning scheme sheets, topographic contour lines, orthophoto rasters,
the orange-and-white of a cadastral parcel boundary, the cyan of a watercourse, the hatched
"no further information" band on an official sheet.

**Three directions, pick one before any UI work:**

### Direction A — "The Survey Sheet" (recommended)
Make the public layer look like an official Cape Town survey plan: warm paper white or deep ink,
one restrained accent from the cadastral orange, hairline rules, monospace for identifiers
(erf numbers, sheet references), and a single vivid moment — the live map, or a real cadastral
scan rendered as the hero. Chrome goes quiet; the **data** becomes the visual event.

*Why it fits:* the product already has a real GIS surface, a `public-editorial` carve-out, and
self-hosted fonts. It only needs the chrome to stop competing.

### Direction B — "The Instrument"
Treat the app as a precision instrument: dark, technical, dense, monospace data, hairline borders,
zero glass, zero glow, colour only for state. Essentially extends the map's existing visual language
onto the marketing surface.

*Why it fits:* it is the lowest-risk direction — the map already looks like this, so the public and
authenticated surfaces become one product.

### Direction C — "The Dossier"
Editorial: large serif/display type, generous whitespace, restrained motion, one hero image per
section, data presented as annotated plates. The opposite of the current dense marketing page.

*Why it fits:* it suits a report-driven product (dossiers, provenance, exports) and gives the
landing page a real editorial voice. Highest effort.

**Recommendation: Direction A or B.** They converge on the same cleanup work, so most of the findings
above are direction-independent — you can execute §2 now and still choose the direction later.
Direction C should be a separate project.

---

## 5. Estimated impact

> **ASSUMPTION:** no code was written, so these are estimates from the evidence above. Re-measure
> after the first PR.

### PR A — Token & contract compliance (Blockers)
| Metric | Estimate |
|---|---|
| Files | 4–6 |
| LOC changed | ~15 |
| Risk | Low — mechanical substitution, but re-check contrast on the signup form |
| Gate | `npx tsc --noEmit`, `npx eslint "src/" --quiet`, `npm run test:quality`, `npm run governance:gate -- --dir .` |

### PR B — Public-surface craft pass (Majors on landing + signup)
| Metric | Estimate |
|---|---|
| Files | 7 (`HeroCopy`, `HeroSection`, `CustomerSolutionsSection`, `DataSourceChip`, `SignUpPage`, `RegisterTenantPage`, `SpatialStoryMap`) |
| LOC changed | ~60 |
| Risk | Medium — visual regression risk; needs a browser screenshot pass |
| Gate | the above + `node scripts/qa/a11y-assert.mjs` and `contrast-probe.mjs` against `/`, `/signup`, `/register-tenant` |

### PR C — Map chrome pass (Majors in the app)
| Metric | Estimate |
|---|---|
| Files | 9 (`DrawToolbar`, `MapController`, `ComparableSalesFinder`, `FeaturePopup`, `LayerPanel`, `NearbyPlacesCard`, `ParcelHoverTooltip`, `MassingMetricsHUD`, + `AppLayout`) |
| LOC changed | ~25 |
| Risk | Medium — the map is the core workflow; verify draw-mode and layer-error states by hand |
| Gate | the above + `npm run test:spatial`, `npm run test:hooks` |

### PR D — Structural (not Unslop)
`src/pages/app/MapPage.tsx` at 6,431 lines is the largest single file in the app and already has
`src/pages/app/map/*Zone.tsx` split points. This is a code-architecture task with its own risk
profile; it is **out of scope** for a craft pass and should not be bundled with PR C.

### Totals
| Metric | Estimate |
|---|---|
| Files touched | ~21 (PR A + B + C) |
| LOC changed | ~100 |
| Backend / API / data changes | **0** |
| Screens changed | 4 public + 2 authenticated |
| Estimated effort | 2–3 PRs, ~1–2 days including screenshot review |

---

## 6. Files likely affected (consolidated)

```
src/pages/Landing.tsx                              (scrims — verify only)
src/pages/SignUpPage.tsx
src/pages/RegisterTenantPage.tsx
src/components/landing/HeroCopy.tsx
src/components/landing/HeroSection.tsx
src/components/landing/CustomerSolutionsSection.tsx
src/components/landing/DataSourceChip.tsx
src/components/landing/SpatialStoryMap.tsx
src/layouts/AppLayout.tsx
src/components/map/DrawToolbar.tsx
src/components/map/MapController.tsx
src/components/property/ComparableSalesFinder.tsx
src/components/map/FeaturePopup.tsx
src/components/map/LayerPanel.tsx
src/components/map/NearbyPlacesCard.tsx
src/components/map/ParcelHoverTooltip.tsx
src/components/map/3d/MassingMetricsHUD.tsx
src/components/map/StreetViewPanel.tsx
src/components/map/GooglePlacePanel.tsx
src/components/property/AIZoningPanel.tsx
```

---

## 7. How to run this audit again

```bash
cd /home/mr/Desktop/capewise

# Gradient text / glows / blur
grep -rnE "bg-clip-text|shadow-\[0_0|blur-(2xl|3xl)" src/ --include=*.tsx | grep -v '\.test\.'
# Uppercase + tracked labels
grep -rnE "uppercase" src/ --include=*.tsx | grep -E "tracking-"
# Emoji as chrome
grep -rnP "[\x{1F300}-\x{1FAFF}\x{2600}-\x{27BF}]" src/ --include=*.tsx | grep -v '\.test\.'
# Scale-on-hover
grep -rnE "hover:scale|group-hover:scale" src/ --include=*.tsx | grep -v '\.test\.'
# Token breaches
grep -rnE "bg-white|border-white|from-black|to-black" src/ --include=*.tsx | grep -v '\.test\.'
```

Then load the Unslop skill and work the nine passes in `SKILL.md` order.

---

**Status: audit only. No file in `src/` was created, edited or deleted by this task.**

Related: [`RECOMMENDATIONS.md`](RECOMMENDATIONS.md) · [`CAPABILITY-MATRIX.md`](CAPABILITY-MATRIX.md) ·
[`INVENTORY.md`](INVENTORY.md)
