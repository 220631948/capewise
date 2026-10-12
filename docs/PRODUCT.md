<!--
FILE: docs/PRODUCT.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Product Definition and Scope

**Snapshot:** October 7, 2026 specification-derived baseline. This is a product description and planning guide, **not** a fresh repository verification.

## North-star job

Turn a selected Cape Town parcel into a transparent, usable property/planning decision backed by municipal, market and spatial evidence, with professional workflows to save, compare, monitor and export that work.

## Product positioning

- **Not:** a generic report vendor or a map search clone.
- **Is:** a parcel-centered planning, statutory valuation/rates, spatial-constraint and defensible-evidence workspace.
- **Core user:** agents, valuers, planners, architects, developers and property acquisition teams; public search is a potential acquisition funnel.

## Scope and maturity

| Capability | Status (Oct baseline) | Business consequence |
|---|---|---|
| Map, parcel search/selection, layers, buffers | `CURRENT` | Core activation flow |
| Municipal valuation/rates, zoning, comparables | `CURRENT/PARTIAL` | Decision support; source integrity needs proof |
| Projects, annotations, tasks, saved work, deals | `CURRENT/PARTIAL` | Return-use and collaboration |
| Report and evidence dossier generation | `PARTIAL` | Most promising initial paid deliverable after integrity fixes |
| Gemini/agent/MCP tool surface | `CURRENT/PARTIAL` | Govern tool permissions, budget and claims before sales |
| Planning and 3D exploration | `PARTIAL` | Premium differentiation after rules and geometry are trusted |
| Watchlists | `CURRENT/PARTIAL` | Alerts and recurring use still require hardening |
| Billing, plan entitlements, one-off checkout | `MISSING/PROPOSED` | Commercial launch gate |
| Revenue funnel analytics | `PARTIAL` | Need event definitions and consent handling |
| Sectional-title unit resolution | `PLANNED` | Coverage gap |
| Enterprise SSO, contracted API, SLA/recovery | `PROPOSED` | Not ready to promise |

## Functional requirements: first commercial release

These product-summary bullets use the local `PRODUCT-FR-*` namespace to preserve their meaning. The canonical supplied requirement IDs are in [REQUIREMENTS](REQUIREMENTS.md); do not join the two registers by bare FR number. Geometry corresponds to DATA-001/002, authorization to FR-003/006, provenance to DATA-004/005, and dossier output to FR-004/007. Pricing below and in domain specifications remains an unapproved hypothesis; see the [gap analysis](audits/DOCUMENTATION_GAP_ANALYSIS.md).

- `PRODUCT-FR-001` Resolve authentic parcel by address/erf and reject uncertain matches.
- `PRODUCT-FR-002` Show source-aware value, rates, zoning and spatial constraints with explicit unknowns.
- `PRODUCT-FR-003` Preserve geometry/coordinate correctness through all outputs.
- `PRODUCT-FR-004` Offer an accurate preview and versioned evidence dossier when input quality is adequate.
- `PRODUCT-FR-005` Verify identity, tenant, role, entitlement and usage server-side for every protected/cost-bearing operation.
- `PRODUCT-FR-006` Capture source retrieval/effective dates, rule versions and authorized report download provenance.
- `PRODUCT-FR-007` Provide recoverable source/API errors instead of synthetic statutory defaults.
- `PRODUCT-FR-008` Measure the compliant funnel: property selection → analysis → preview → purchase → repeat use, with appropriate privacy and consent handling.

## Non-goals for the first commercial release

Citywide digital twin, generic real-time vessel/aircraft feeds, national expansion, unchecked AI autonomy, speculative enterprise SLA promises, and unnecessary new dashboard pages.

## Success criteria (proposed, instrument before targets)

- Activation: median time from first visit to a meaningful verified parcel answer.
- Trust: percentage of numerical claims with a source/evidence tier and date, plus zero silent synthetic statutory fallbacks.
- Conversion: qualified parcel → dossier preview → purchase, and trial → paid subscription.
- Retention: weekly active paid workspaces, watched parcels with opened digests, completed analyses.
- Cost: third-party cost per report, AI request and active tenant.
- Quality: failed parcel searches, report generation failures, cross-tenant denials, geometry regressions.

**Pricing assumptions are hypotheses** (not approved offerings): Free; Professional ~R999/month; Developer ~R2,999/month; enterprise ~R15k+/month; one-off dossier ~R149–R499 depending on scope. Validate with buyer interviews and competitor updates. See [ROADMAP.md](ROADMAP.md).

## Regulatory and data truth

CapeWise provides **advisory decision support**, not municipal approval, legal certification, an official City Zoning Extract or a guarantee of valuation-objection success. Respect POPIA, attribution, licensing, and the applicable current City of Cape Town development management rules. The GV2025 general objection window is not an evergreen campaign: use cycle-aware revaluation and supplementary-valuation evidence workflows.
