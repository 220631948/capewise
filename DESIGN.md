<!--
FILE: DESIGN.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# CapeWise Product & Interface Design

> **Status:** Design system proposal informed by CapeWise's October 7, 2026 documented baseline and the September 25 browser UX report. Visual values, component names, and fixes require confirmation against the present source tree.
>
> **Companion:** [ARCHITECTURE.md](ARCHITECTURE.md) · [Product](docs/PRODUCT.md) · [Test strategy](docs/TESTING.md)

## 1. Product experience in one sentence

Help a professional select a real Cape Town property and move from **parcel → municipal value/rates → zoning rights → spatial constraints → evidence → defensible decision or export** without confusing estimates with official facts.

A map is the principal workspace, **not** the differentiating product claim. The differentiator is a reproducible, provenance-aware planning and property decision workflow.

## 2. People, jobs and contexts

| Persona | Primary question | Design consequence |
|---|---|---|
| Planner / architect | What may be permitted or constrained on this site? | Versioned zoning rules, official-source links, scenario vs official labeling. |
| Property analyst / valuer | Is the municipal valuation consistent with usable evidence? | Show comparison inputs, rates impacts, ranges, source dates and export history. |
| Developer / acquisition team | Should we advance, reject, or investigate this site? | One-screen summary of development capacity, constraints, assumptions and next actions. |
| Agent / conveyancer | Can I produce a credible client-facing property pack? | Fast lookup, shareable evidence dossier, exclusions, branded report workflow. |
| Tenant administrator | Who can access and pay for what? | Scope, roles, seats, quota and billing status visible without bypassing server checks. |
| Public / first-time visitor | What can I learn about this property safely? | Useful teaser and obvious path to sign in, buy a report or stop. |

## 3. Core design principles (normative)

1. **Evidence before decoration.** Every numeric/statutory conclusion needs its source, retrieval or effective date, computation status and limitations, or a clear `Unavailable` state.
2. **Information hierarchy over maximum density.** Lead with the current parcel, key decision attributes and confidence. Put exhaustive attributes in progressive disclosure.
3. **Spatial orientation is persistent.** Keep the selected parcel in view when opening drawers. Clearly show active layers, measurement units, scale, attribution and geometry status.
4. **Recognition beats memory.** Use consistent labels for *parcel, erf, valuation, rates, zoning, comparable, evidence, report*. Never silently rename official zoning classifications.
5. **Visible system state.** Searching, loading, calculating, source error, stale data and restricted access must look different.
6. **Accessible in every viewport.** Keyboard-operable controls, readable contrast, responsive panels, reduced-motion support and alternatives to color-only GIS legends.
7. **No false certainty.** Advisory analysis must never impersonate an Official Zoning Extract, municipal certification, planning approval or a guaranteed valuation outcome.
8. **Commercial transparency.** Show priced deliverables, inclusions/exclusions, credits and quotas before charging; upgrading UI does not replace backend authorization.

These principles adapt ideas from *Practical UI*, *Don't Make Me Think, Revisited*, *Designing with the Mind in Mind* and *The User Experience Team of One*; see [sources](docs/SOURCE_REGISTER.md).

## 4. Information architecture

**Existing / reported areas** (route availability varies by implementation status):

```text
Public
  Landing / use cases / source catalogue / sign in
Authenticated application
  Map workspace
    Search + selected parcel
    Layers + legend + overlays
    Analysis tools + measurements
    Property details + evidence + reports
  Projects / saved maps / annotations / tasks
  Deals and acquisition workflow
  Comparables / analytics / valuation workbench
  Planning / 3D / observatory (some PARTIAL)
  Watchlists and monitoring (some PARTIAL)
  Settings / workspace membership / administration
Proposed commercialization (NOT built by implication)
  Report preview + checkout + receipt
  Subscription, seats and usage
  Developer feasibility and enterprise API surfaces
```

**Navigation rule:** One stable *primary* navigation for workspaces; contextual tools belong inside the active task. On small screens, show the map and information as navigable modes, not three permanently squeezed columns.

## 5. Key user journeys

### J1: Find and evaluate a property (core)

1. Enter address, erf or location; use suggestions without fabricating matches.
2. Confirm the selected parcel ID and footprint on map; communicate if an identifier is ambiguous.
3. View valuation/rates, base zoning, parcel area and spatial risks as separate evidence cards.
4. Expand any claim to inspect **source, effective date, evidence tier, assumptions, calculation steps and unknowns**.
5. Continue to compare, watch, save or export only if those actions are actually available/authorized.

**Definition of usable:** No clickable map feature yields a false valid parcel, no missing statutory value is replaced by invented zero or average, and the parcel remains visible under the detail drawer.

### J2: Produce a due-diligence dossier (PARTIAL → proposed paid workflow)

Select parcel → validate required sources → configure sections → inspect preview/unknowns → check entitlement or quote → perform authorized checkout if required → generate immutable-versioned artifact → download/share with permission checks.

**Proposed report sections:** identity and geometry; municipal valuation/rates; zoning rights and official-extract caveat; comparables; environmental/infrastructure constraints; source register; calculations; unanswered questions; method and disclaimer. Hash or verification indicator only when backed by working cryptographic verification.

### J3: Zoning and development capacity (PARTIAL → deepen)

Select property → identify rule set and effective date → separate permitted/consent use → enter scenario assumptions → compute envelope/constraints → flag uncertainty → compare scenarios → export **advisory** report. Verify terminology, including R1/R2 names, against current City rules before release.

### J4: Paywall and quota (PROPOSED)

Show capability preview → state allowance and cost → authenticate → checkout/credit use → reflect status → handle declined, pending and refunded payments → continue workflow without lost context. Never promise access until server-side entitlement is established.

## 6. Workspace anatomy

```text
┌──────────────────────── Top bar: context / search / account ────────────────┐
│ Primary nav │ Layers & filters │ Map canvas            │ Parcel details       │
│             │ Legend           │ Selection, geometry   │ Summary + evidence   │
│             │                  │ Contextual HUD         │ Actions + report     │
└─────────────┴──────────────────┴───────────────────────┴──────────────────────┘
```

This is a **conceptual layout**, not a screenshot or a specification of exact CSS widths.

- **Desktop:** flexible grid/flex map with bounded drawers, reserved control gutters and an always-readable canvas.
- **Tablet:** collapsible panels; map controls are docked and non-overlapping.
- **Mobile:** one primary surface at a time: map / selected property / analysis / evidence; fixed action area does not cover MapLibre attribution.
- When panels open, call the map library's appropriate resize/recenter behavior after layout settles; test transitions at 1280×800, 1440×900, tablet and phone widths.
- Replace center-screen informational map modals with accessible, nonblocking notices when no user confirmation is required.

### Overlay collision contract (PROPOSED)

1. Each floating map action has an owned placement slot; all slots share a canonical overlay layout/state policy.
2. Search results, parcel selection and detail drawers take precedence over ornamental controls.
3. No toolbar may obscure selected property, mandatory map attribution, dialogs or critical navigation.
4. At small heights/widths, collapse tool groups into one discoverable dock with labels and keyboard access.
5. Map canvas must remain full-height (`min-height: 0` for flex descendants where appropriate), including during opening/closing sidebars.

*Source note:* A September 25 QA report identified overlap, map-height collapse and contrast defects. These are **historical observed defects, not claims that today's build still has them**.

## 7. Design tokens and components

**Token names are proposed; values must be mapped to existing Tailwind 4/theme configuration rather than introducing a second theme.**

| Token family | Semantic purpose | Requirement |
|---|---|---|
| `--surface-*` | Page, panel, elevated popover | Contrast suitable for foreground text in dark and light mode. |
| `--text-*` | Primary, secondary, muted text | Accessible contrast, no white-on-white text in pricing/features. |
| `--status-*` | Verified, estimated, stale, unavailable, error | Label/icon/text in addition to color. |
| `--space-*` | 4/8/12/16/24/32 spacing progression | Prefer existing spacing variables; no arbitrary overlay offsets. |
| `--radius-*` | Buttons, panels, dialogs | Align with existing Radix/shadcn conventions if present. |
| `--focus-ring` | Keyboard focus | Visible in light and dark themes. |
| `--map-control-size` | Toolbar hit targets | Touch-friendly and consistent. |

**Baseline component patterns:** page shell, app navigation, command/search, parcel summary, evidence item, confidence/status label, layer list, map tool button, detail drawer, data table, report preview, restriction/upgrade state, progress and error notices.

### Data formatting

- Coordinates: **WGS84 longitude, latitude**, labeled to avoid confusion; never display arbitrary precision.
- Currency: locale-aware South African rand display; distinguish estimated and official values.
- Spatial area: m²/ha with consistent rounding and geometry/source qualification.
- Dates: explicitly indicate *observed*, *retrieved*, *effective* or *generated*.
- Dense numeric tables: use tabular numerals, appropriate alignment and source tooltips/details.
- Missing value: use `Not available`, `Not verified` or `Not applicable`; never silently substitute `0`.

## 8. Interaction and error-state matrix

| State | Visible behavior | Recovery |
|---|---|---|
| Loading | Scoped progress or skeleton; preserve last valid parcel context | Cancel/retry for long-running analysis |
| No source data | Neutral, explicit unavailability | Link source/details or try alternative verified layer |
| Conflicting evidence | Surface both sources with timestamps | Let user compare; do not silently choose |
| Invalid geometry | Do not map or calculate fake coordinates | Correct/choose another parcel |
| Permission denied | Distinguish auth, role and entitlement reasons | Sign in/request access/upgrade as applicable |
| Quota exceeded | Explain measure, reset and cost | Upgrade or wait without losing draft |
| API outage | Clear local error and data-staleness warning | Retry/backoff; do not render fake success |
| Report incomplete | Prevent misleading 'verified' status | Preview unknowns and block paid finalization if essential data absent |

## 9. Accessibility and usability acceptance

- **Target:** WCAG 2.2 AA, verified per component and tested user journeys (target, not a claim of current compliance).
- Keyboard navigation works for map toolbar, search suggestions, tabs, dialogs, menus, forms and report preview.
- Focus order follows visual order; opening/closing drawers does not strand focus.
- Non-text contrast, touch hit areas, zoom/reflow and reduced-motion behaviors pass checks.
- Charts, thematic overlays and status colors have text, patterns or table equivalents.
- Error messages specify the affected field/action, not just `Something went wrong`.
- Run small moderated usability sessions around J1–J4, record observations, then fix highest-severity friction before adding dashboards.

## 10. Research / implementation questions

- `RESEARCH_REQUIRED`: Inspect active theme variables, route map, installed UI libraries and screenshots to lock token values and breakpoint layout.
- `RESEARCH_REQUIRED`: Determine whether current map UI uses a canonical overlay store or multiple independent states.
- `RESEARCH_REQUIRED`: Verify currently accessible flows and report generation/verification behavior by browser and API testing.
- `RESEARCH_REQUIRED`: Compare the September 25 observed defects against the current build and close those already fixed.
- `PROPOSED`: Validate paywall/report navigation with agents, planners and developers before shipping pricing UI.

## 11. Expanded UX contracts (v0.2)

The companion [Design System](docs/DESIGN_SYSTEM.md) makes semantic UI conventions and component states explicit without claiming token values are already present. [Application Flows](docs/APP_FLOWS.md) defines parcel search, report creation, zoning and watchlist journeys, including failure and permission states. [Requirements](docs/REQUIREMENTS.md) links those journeys to testable outcomes.
