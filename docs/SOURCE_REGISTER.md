<!--
FILE: docs/SOURCE_REGISTER.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Source Register and Reference Hierarchy

**Created:** 2026-10-08. These are source names and dated historical references, not files silently bundled or copied into this starter.

## Strongest CapeWise-specific materials

1. `Capewise_Commercial_Feature_Blueprint_2026.pdf` — **7 October 2026**. Defines current/partial/planned commercial capability, trust blockers, prioritization, data and regulatory constraints, pricing hypotheses, measurement and phases. Its report states six canonical markdown specs were inspected against the repo on 7 October.
2. `01-PRODUCT-REQUIREMENTS.md` — referenced in the blueprint but **not directly available/inspected during this package creation**. Product scope and maturity. Required reconciliation.
3. `02-TECHNICAL-REQUIREMENTS.md` — referenced, **not directly inspected**. Stack, API/auth and integration inventory.
4. `03-APP-FLOW.md` — referenced, **not directly inspected**. Route and user journeys.
5. `04-DESIGN-BRIEF.md` — referenced, **not directly inspected**. UX personas, patterns and accessibility.
6. `05-BACKEND-SCHEMA.md` — referenced, **not directly inspected**. Firestore/PostgreSQL/PostGIS reality.
7. `06-IMPLEMENTATION-PLAN.md` — referenced, **not directly inspected**. P0/P1 trust gates and implementation priorities.
8. `current-projects.md` — model-migration reference, last active early October 2026. Includes modern stack, geospatial/tenant invariants and superseded technology corrections. Not equivalent to a repo audit.
9. `CapeWise Live E2E Browser QA & UX Critique Report` — **25 September 2026**, available as a Google Drive document. Historical map collision, canvas height, contrast and navigation observations; **do not claim these still reproduce**.

## User-supplied study/reference PDFs

These books inform general principles only; they do **not** establish CapeWise's actual code structure, existing UI tokens or official municipal rules.

| Book | How applied in this documentation |
|---|---|
| Adham Dannaway, *Practical UI* (2nd ed.) | UI consistency, visual hierarchy, spacing, accessibility and component behavior |
| Steve Krug, *Don't Make Me Think, Revisited* | Clear navigation, scanning, low-friction journeys and usability testing |
| Jeff Johnson, *Designing with the Mind in Mind* | Visual structure, recognition, attention limits, feedback and error prevention |
| Leah Buley, *The User Experience Team of One* | Pragmatic research/usability validation before expensive implementation |
| Susan Weinschenk, *100 Things Every Designer Needs to Know About People* | Cognitive-load and recognition considerations; reference image-heavy |
| Raju Gandhi, Mark Richards, Neal Ford, *Head First Software Architecture* | Architectural characteristics, tradeoffs and ADR decisions |
| *Grokking the System Design* | Requirements, interface, data and capacity boundaries |
| Iain Foulds, *Learn Azure in a Month of Lunches* | General cloud architecture concepts, **not** current Azure App Service documentation |
| *The Manga Guide to Cryptography* | Conceptual cryptography background; no substitute for security review |
| Mike X Cohen, *Linear Algebra: Theory, Intuition, Code* | Future numerical-method validation, if applicable, not immediate UI architecture |
| *Manga Guide to Linear Algebra* and *Manga Guide to Regression Analysis* | Possible future statistical/geospatial modelling background, not current implementation evidence |

## External authority order

- For official zoning and valuations, consult **current City of Cape Town source/version** and confirm applicability/licence at implementation time.
- For legal privacy requirements, consult POPIA guidance and relevant counsel.
- For frameworks, review documentation for **versions actually locked in repo**; do not install latest versions just because a book or website mentions them.
- The October 7 blueprint supersedes older GV2025-only campaign framing and old claims that competitors do not offer map search.

## Usage and copyright

These files paraphrase general lessons and contain no copied book chapters, images or diagrams. Keep user-supplied PDFs outside public repository distribution unless explicit rights allow redistribution. Source links/identifiers belong in app outputs where data licensing permits them.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.


## Repository source review (2026-10-09)

The six referenced canonical specification files are present under docs/specifications/01–06. Their availability warning above describes the original 2026-10-08 drafting session. The supplied v0.2 package is separately indexed in docs/audits/DOCUMENTATION_SOURCE_INVENTORY.md. Current source paths and evidence limits are in docs/audits/CURRENT_STATE_AUDIT.md and docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md. No municipal tariff, dataset licensing, legal currency or deployment claim was independently verified.
