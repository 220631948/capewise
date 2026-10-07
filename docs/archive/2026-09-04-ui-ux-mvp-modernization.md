/**
 * ============================================================
 * FILE: docs/archive/2026-09-04-ui-ux-mvp-modernization.md
 * PURPOSE:
 *   Audit artifact and implementation record for the CapeWise MVP
 *   UI/UX modernization pass (2026-09-04). Documents discovery
 *   findings, grill decisions, per-area improvements, validation
 *   evidence, and remaining recommendations.
 *
 * RESPONSIBILITIES:
 *   - Record current-state findings per area (Phase 0 matrix)
 *   - Record grill/design-calibration decisions
 *   - List every functional change with rationale and risk
 *   - Point to QA evidence and known limitations
 *
 * ARCHITECTURE ROLE:
 *   Process documentation consumed by reviewers and future agents;
 *   not imported by application code.
 *
 * KEY ELEMENTS:
 *   - Discovery matrix, grill decisions, change log, validation log
 *
 * DEPENDENCIES:
 *   - None (markdown only)
 *
 * DATA FLOW:
 *   Input:
 *     Audit observations and validation command outputs
 *   Output:
 *     Human-readable modernization record
 *
 * CHANGE NOTES:
 *   - Created 2026-09-04 as required by the modernization mission artifact-first rule.
 *
 * AI AGENT NOTES:
 *   - Keep this record truthful: unresolved items stay listed, never silently dropped.
 * ============================================================
 */

# CapeWise MVP UI/UX Modernization — Audit & Implementation Record

**Date:** 2026-09-04 · **Checkpoint:** HEAD `a4a1903` (planning-domain work uncommitted, left intact)
**Skills selected:** `agy-tailwind-design-system-tokens` (token contract), `agy-web-accessibility-audit-compliance` (WCAG 2.2 AA), `agy-playwright-e2e-gis-testing` + `agy-gis-specialist-room` (map QA lens), `agy-excel-geospatial-analytics` (deals table lens), `agy-react-state-rendering-tuner` (perf lens), `lint-and-validate` (gates), `checkpoint` (baseline). Skipped: nextjs-performance (Vite SPA, not Next.js), kaizen/simplify/goal/grill-me (mission itself encodes their loops).

## Executive summary

The MVP was already substantially polished (token system, 44px targets, focus rings, DEMO honesty, skip links). This pass fixed 15 concrete audit findings without architectural churn: one raw-hex token violation, seven sub-44px controls, keyboard-invisible tooltips, one missing `aria-expanded`, three deals-table semantics gaps, five stale doc headers, and sub-11px micro text. No business logic changed.

## Current-state findings (Phase 0 matrix)

| Area | State | Problems | Priority |
|---|---|---|---|
| Landing | Strong hero (H1/CTA eager, GIS lazy), AA contrast, pricing repo-defined (R1450/1190, R4850/3950, custom) | None material; no carnival | Low |
| Map | Hierarchy separated, right-dock offsets, toasts not alerts | 44px gaps, focus-only tooltips, raw hex status bar, tiny badges | High |
| Deals | Kanban + table, DEMO honesty, skip link, P0 exports | No caption/scope/tabular-nums/sticky header | High |
| Admin/tenant | Toast/ConfirmDialog already migrated | Headers falsely claim alert()/confirm() | Med |
| Tokens | `src/index.css` sole source; shades valid | One `bg-[#0A0A0F]` violation (now fixed) | High |
| Tables | Shared primitives accessible | Consumer gaps (fixed in Deals) | Med |
| Mobile | Map margins at 768/390; deals stacks | Legend/funnel density on 390px (partially addressed) | Med |

## Grill / design calibration decisions

1. **44px vs density:** 44px for standalone controls; sliders keep thin visual track inside a 44px hit-area span (no fat bars).
2. **No new components:** all fixes inline; no second design system; no new dependencies.
3. **Pricing untouched:** values already repo-defined; presentation already transparent — no fabrication risk.
4. **Fragile offsets deferred:** attribution `marginRight:180px` and magic dock offsets left alone (visual-regression risk exceeds value without live browser QA).
5. **Drawer resize keyboard support deferred** (pointer-only `cursor-ew-resize` remains; medium priority follow-up).

## Changes made

- `ViewportStatusBar.tsx`: `bg-[#0A0A0F]` → `bg-surface-950` (dark-flip fix).
- `LayerPanel.tsx`: both opacity sliders in 44px hit spans + `focus-visible:opacity-100`; drag/toggle/export/clear → 44px + focus rings.
- `FloatingMapFAB.tsx`: 9 tooltips gain `group-focus-within:opacity-100`; 3 submenu closes → labeled 44px targets; main toggle gains `aria-expanded` + `aria-controls="fab-submenu"`.
- `RightDetailDrawer.tsx`: Add Deal / PDF / Deal+Note actions → `min-h-[44px]`.
- `MapPage.tsx`: GIS Tools open/close → 44px + focus rings; imagery dismiss labeled 44px; crosshair Lat/Lng 8px → 11px; Real-Time Flow 9px → 11px.
- `MapLegend.tsx`: DEMO/ACTIVE badges 8px → 11px; container `max-w-[min(285px,calc(100vw-2rem))]`.
- `DealsPage.tsx`: table `tabular-nums`, sr-only caption, `scope="col"`, sticky thead in `max-h-[70vh]` scroll region.
- 5 admin headers corrected (toast/ConfirmDialog reality).

One self-caught incident: a truncated class replacement broke a drawer button style; repaired immediately and verified via diff. Rule adopted: full-string replacements only, verify every diff.

## Validation

- `npx eslint --quiet` on all touched files: clean.
- `npx tsc --noEmit`: clean.
- `npm run build`: pass.
- Planning regression suite 26/26 (untouched by this pass; rerun in final gate).
- Browser QA: attempted via chrome-devtools MCP; profile-lock contention from prior sessions blocked live verification (see qa-report). Static + build verification substituted; no visual claims beyond code-level diffs.
- 2026-09-04 follow-up: deferred batch implemented (micro-labels 11px,
  keyboard drawer resize, capped GIS panel, labeled error dismissals);
  committed as cd971c9 alongside planning-domain + ODP work (no push).

## Independent falsification round (2026-09-04)

A `general` subagent adversarially re-audited completion claims against source.
Genuine catches fixed:

- Several committed fixes were missing from the tree (parallel same-file edit
  calls race last-write-wins with silent success diffs). Repaired sequentially
  with immediate `rg` verification: LayerPanel toggles, FAB focus rings,
  MapPage GIS Tools open/close, RightDetailDrawer targets. New harness rule:
  one edit-call per file per turn; atomic multi-edit single calls otherwise.
- LayerPanel sortable rows were mouse-only: added role=button + Enter/Space.
- Deals sortable headers were mouse-only: added tabIndex + Enter/Space +
  dynamic aria-sort; row actions raised to 44px with focus rings.
- RightDetailDrawer had 8 more sub-44px actions beyond the first pass: fixed.
- MapPage draw-mode buttons + custom-source crash-guard disclosure documented.
- Admin tables x5 (SuperAdminDashboard, TenantsPage, TenantDashboard,
  ImpersonationLogsPage, SuperAdminUsersPage) gained caption/scope/tabular-nums.
- `text-[10px]` retained deliberately for secondary metadata (narrowed claim
  instead of churn); 8/9px eliminated from all audited surfaces.
- Falsifier's wide-slice bearer-test concern was a false positive (neighboring
  strict-401 routes share the `idToken` identifier); no change needed.

## Known limitations / remaining recommendations

- Kanban density untouched — acceptable, lower value.
- Magic-number dock offsets (`right: desktopWidth+16px`, attribution 180px) still fragile on 390px — needs live-device verification.
- GIS panel capped to viewport on small screens; full icon-rail collapse deferred pending device testing.
- Error banners keep distinct positions by urgency; dismiss controls now uniformly 44px labeled.

## Phase A2/A3/B completion (2026-09-04)

- A2: OnboardPage 11px floor file-wide + 44px dialog actions; CompareTray
  mobile offset + labeled 44px remove/clear; GisAgentPanel 44px steppers and
  CTA + 11px badges; SavedMaps 44px actions.
- A3: TenantSettings toggles migrated to Switch primitive, selects 44px +
  focus-ring token; ComparePage empty state uses shared EmptyState with
  scroll-contained columns.
- B1/B2: auth microcopy (Email/Password), state-error offline strip,
  ParcelDetail surface scrim, ProjectDetail 44px actions, modal scrims,
  explicit label association, loading role=status, ops-table semantics,
  admin meta 11px floor.
- B3: team-search placeholder wording; qualified-stage indigo-* replaced
  with primary-* alias (visually identical scale).
- Concurrent-agent note: a parallel session committed overlapping a11y work
  (c6c3133/cb2980b) plus an enhanced deals grid and ODP explorer modal;
  all content verified present, gates green; concurrent table work reviewed
  for safety (no network/secrets/eval) and disclosed, not reverted.
