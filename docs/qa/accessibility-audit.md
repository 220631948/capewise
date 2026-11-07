<!--
FILE: docs/qa/accessibility-audit.md
PURPOSE: QA audit, test report, or quality-evidence document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Accessibility Audit — WCAG 2.2 AA Target (2026-09-05)

Method: static forensics (landing + 74 map files) + browser a11y-tree
snapshots + Lighthouse MCP audits (desktop, navigation mode).
Target: WCAG 2.2 AA. Lighthouse A11y: 100/100 (landing, before and after).

## Fixed this run (all verified in browser or via lint)

Landing:
- Nested `<main>` landmarks → single `main#main-content` (snapshot-verified).
- 3D-chip "Open in GIS" buttons: accessible name now contains visible text
  (`Open in GIS: <layer> layer`) → Lighthouse `label-content-name-mismatch`
  resolved (audit failures 4 → 2).
- Pricing switch: removed competing `aria-label`; `aria-labelledby`
  (Monthly/Annual/Save 20%) is the announced name.
- Recharts chart: `role="img"` summary + sr-only value list (5 items verified).
- Decorative icons `aria-hidden` (banner, features, solutions, chart dot);
  `animate-pulse`/transitions gated with `motion-reduce:`.
- Persona tabs wired to tabpanel (`aria-controls`/`aria-labelledby`);
  CTA rows wrap at 320px; card CTAs meet 44px.

Map (preserved controls; labels/states only):
- Icon-only close/clear/expand buttons labelled: Radius, DrawingStyleEditor,
  RecentActivity (clear + close), ParcelIntelligenceDashboard, Municipality
  clear, StreetView expand, LayerPanel visibility toggles (Hide/Show layer).
- Expandable states exposed: RecentActivity `aria-expanded`/`aria-controls`,
  PlaceChip `aria-pressed` + 44px, MapCompass dial label + keyboard-operable
  expand row, OsintDrawer + AddLayerDialog tab semantics.
- `PropertyContextSummary` Details `div` → real `<button>`.
- FeaturePopup carousel prev/next/dots labelled.
- Environmental checkboxes: 44px hit area via label (visual unchanged).
- OmniSearchPalette header trigger pill (role=button, previously unnamed):
  explicit `aria-label` containing the visible text — programmatic name for
  AT; also un-breaks e2e 03's trigger hook (no spec changes).

## Residual (documented, not fixed — rationale)

- Focus trap + return for fullscreen modals (Cadastre table, StreetView
  lightboxes, dialogs): valuable but invasive; tasked as follow-up. All
  modals are explicitly opened, Escape-covered where pattern exists.
- Live-region extension (suitability hash copy, measurement copy, OSINT
  toasts): follow-up; base live regions (selection count, map status,
  attribution) verified present.
- LayerPanel sortable-row pattern already repaired by a prior session
  (header-documented); my visibility-toggle fix follows the same convention.
- Contrast micro-labels (9–11px HUD text, amber-on-amber pill): needs axe
  field check; no failure observed in Lighthouse (A100).
- Lighthouse A11y 100 is necessary but not sufficient: keyboard walkthrough
  was snapshot-based (tab order sane: skip link → nav → H1 → CTAs → sandbox
  tabs). Full screen-reader pass remains recommended follow-up.

## Functional keyboard evidence (browser)

Skip link present; all CTAs/tabs/switches reachable with visible focus rings
(`focus-ring` token); dialogs open only on explicit action; no keyboard traps
observed on landing or map desktop pass.
