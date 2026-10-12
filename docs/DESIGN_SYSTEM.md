<!--
FILE: docs/DESIGN_SYSTEM.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# CapeWise Design System Specification

> **Edition:** 0.2 | **Status:** Proposed conventions mapped to the reported React/Tailwind/Radix stack. **Do not create a second token set or replace active CSS before inspecting the current theme.** See [DESIGN](../DESIGN.md) and [APP_FLOWS](APP_FLOWS.md).

## Design objective

Keep parcel decision evidence legible and actionable in a map-dense application. The UI must remain understandable when data is missing, spatial controls overlap, or the map shrinks. Good design here is less about glassmorphism and more about keeping the map, claims and provenance in the correct visual hierarchy.

## Semantic tokens (names PROPOSED, values intentionally unset)

```css
/* Contract example only. Map to existing Tailwind 4 theme before adoption. */
:root {
  --cw-surface-base: var(--existing-surface-token);
  --cw-surface-panel: var(--existing-panel-token);
  --cw-text-primary: var(--existing-text-token);
  --cw-text-secondary: var(--existing-muted-token);
  --cw-border-default: var(--existing-border-token);
  --cw-focus-ring: var(--existing-focus-token);
  --cw-evidence-confirmed: var(--existing-positive-token);
  --cw-evidence-estimated: var(--existing-warning-token);
  --cw-evidence-unavailable: var(--existing-muted-token);
}
```

This is **not runnable CSS** without token mapping. Never ship unresolved variables. Keep dark/light semantics consistent; test contrast combinations rather than assuming a foreground color is readable because it works in one theme.

## Typography, numeric formatting and hierarchy

| Element | Purpose | Contract |
|---|---|---|
| Page title | Current job/site | One discernible H1 per route; avoid oversized headings hiding map area |
| Section heading | Evidence family or workflow step | Scannable and persistent within a drawer |
| Key property metric | High-value confirmed/estimated result | Numeric alignment with `tabular-nums`; adjacent units and status |
| Source metadata | Confidence, effective date, provider | Visible without a hover-only tooltip |
| Long statutory explanation | Context and limitations | Plain language summary; complete cited text on demand, not copied into a badge |
| Status label | Unknown, stale, estimated, confirmed | Text + semantic symbol, never color alone |

**Localisation:** Format monetary values as ZAR; area as m² or ha; dates with named context (*effective*, *retrieved*, *generated*); coordinates explicitly with CRS and longitude/latitude order. Never convert an unavailable field into `0` or `R0`.

## Responsive map workspace (layout contract)

```text
Desktop: navigation | evidence/layer rail | fluid map canvas | optional bounded detail drawer
Tablet:  navigation → condensed; layer rail collapses; detail drawer overlays only reserved map area
Mobile:  choose Map / Details / Analysis as one primary active surface with clear return path
```

- Reserve a collision-free map-control gutter, including attribution and legal notices.
- Use a canonical overlay manager/state chart; only one modal dialog may claim primary focus.
- Resize/recenter the map after panel transitions so the chosen parcel is visible.
- Map canvas flex descendants must be allowed to shrink correctly (`min-height: 0` where appropriate); test browser resizing and drawer animation.
- Never place arbitrary new fixed-offset widgets over an already crowded map.

## Component catalog and state coverage

| Proposed contract/component | Main content | Required states |
|---|---|---|
| `ParcelSearch` | Address/erf query, candidates, source | Idle, loading, ambiguous, no match, error, selected |
| `ParcelSummary` | Identifier, area, footprint/source | Confirmed, partial, mismatch, not found |
| `EvidenceCard` | Claim, units, source, date, method, tier | Official-source, derived, estimated, stale, unavailable |
| `ZoningRightsPanel` | DMS version, rights and caveats | Known, conflicting, source missing, official-extract required |
| `MapControlDock` | Tools and command hints | Enabled, active, disabled with reason, overflow |
| `LayerPanel` | Layer name, attribution, visibility | Loading, toggled, incompatible scale/CRS, error |
| `ReportPreview` | Included claims and unknowns | Draft, insufficient, ready, queued, failed, downloadable |
| `EntitlementNotice` | Plan limit and next action | Not signed in, role denied, quota exhausted, purchase required |
| `DataTable` | Comparable sales or reports | Sort/filter, empty, stale, loading, error and export restriction |

These names are **design contracts**, not claims about repository component filenames.

## Example evidence-card content hierarchy

```text
Municipal valuation           SOURCE-BACKED / or ESTIMATED / or UNAVAILABLE
R 1 450 000   [illustrative UI text only, never fallback property data]
Source: <dataset / record>  · Effective: <date / unknown>
Checked: <timestamp>         · Calculation: <method/version>
[Inspect evidence] [Compare] [Limitations]
```

The example amount is dummy component copy, not a real CapeWise valuation. Production tests must use labeled fixtures, never examples as source data.

## Interaction guidelines

1. Give immediate feedback for selection, tool activation and source lookup.
2. Use progressive disclosure for detailed statutory text while keeping caveats visible.
3. Route errors to the affected component; prefer nonblocking status messages for informative map notices.
4. Mark destructive operations clearly and supply recovery/undo where viable.
5. Show quota and price *before* committing user resources or generating cost-bearing artifacts.
6. Treat source citations as navigable, and disclose restricted links where redistribution is forbidden.
7. Provide accessible alternatives for thematic map layers: legend with labels, data table, or feature list.

## Accessibility definition of done (target WCAG 2.2 AA)

- Real button/link semantics and readable labels for every icon-only control.
- Search candidates, menus and property tabs support arrow keys, Enter, Escape and focus management appropriate to widget role.
- All dialog and drawer transitions preserve or restore focus; no keyboard traps.
- Tool affordances and thematic layer meaning survive grayscale/high contrast and screen readers.
- Zoom/reflow and reduced-motion behavior are explicitly tested.
- Test 1280×800 and 1440×900 plus tablet/mobile. Prior QA complaints are **historical** until reverified.

## Before implementation: design audit

Map every existing UI token, component and breakpoint from the current code; run a before/after screenshot matrix; log which components are already reusable. Get design approval before migrating styles across multiple unrelated screens. Apply small, measured improvements before an application-wide redesign.

**Reference basis:** Uploaded *Practical UI*, *Don't Make Me Think, Revisited*, *Designing with the Mind in Mind*, *User Experience Team of One*. These books justify heuristics, not current CapeWise implementation or particular brand colors.
