<!--
FILE: docs/planning/14-SPECIFICATION-UPDATE-REGISTER.md
PURPOSE: Formal register of proposed amendments and synchronizations for the core specification suite (docs/specifications/01–06).
LAST-VERIFIED: 2026-10-08
AUTHORITY: High (Specification Change Control)
CHANGE NOTES:
  - 2026-10-08 (Task #27): added §3 recording three citation/attribution defects found in the `ACCEPTED` rows
    once the commercial PDFs became citable mirrors — `SPEC-UPDATE-002` attributes an R350 price to `SRC-026`
    which that mirror never prints (it prints "Test R249"), `SPEC-UPDATE-006` omits the security/privacy clauses
    the source attaches to the same flow, and `SPEC-UPDATE-003` formalises a two-provider contract while
    `RES-005` is still OPEN (`CONFLICT-011`). The existing §1 rows were NOT rewritten — retiring an `ACCEPTED`
    record is a `PO/GTM` decision. Added `SPEC-UPDATE-011` (figure labelling) and `SPEC-UPDATE-012`
    (mirror-owned ID namespace guard), both `PROPOSED`.
-->

# Document 14 — Specification Update Register

> **Status:** ACTIVE & AUTHORITATIVE  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Governance Standard:** The core specification suite in `docs/specifications/` is frozen to protect forensic traceability. All required architectural, commercial, and technical updates must be logged in this register as formal change proposals (`SPEC-UPDATE-xxx`).

---

## 1. Master Specification Amendment Table

| Update ID | Target Document | Target Section | Change Summary | Rationale & Evidence | Status | Severity |
|---|---|---|---|---|---|---|
| `SPEC-UPDATE-001` | `01-PRODUCT-REQUIREMENTS.md` | §11.3 (Scope) | **Elevate Due Diligence Dossier to Primary Commercial Anchor** | Shift from seasonal rates objection to year-round due diligence product (`SRC-025`, `DEC-001`). | `ACCEPTED` | High |
| `SPEC-UPDATE-002` | `01-PRODUCT-REQUIREMENTS.md` | §12 (Functional) | **Add Explicit Pay-Per-Export Transactional Requirements** | Supports one-off purchases (R350) for unauthenticated/casual users (`SRC-026`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-003` | `02-TECHNICAL-REQUIREMENTS.md` | §17 (Integrations) | **Formalize PayFast & Stripe Dual Gateway Contract** | Code currently lacks billing integration; defines `PaymentGatewayService` (`SRC-013`). | `ACCEPTED` | High |
| `SPEC-UPDATE-004` | `02-TECHNICAL-REQUIREMENTS.md` | §18 (Security) | **Specify Server-Side Entitlement & Quota Guard** | Enforce paywalls on Express backend rather than client UI toggles (`SRC-013`). | `ACCEPTED` | High |
| `SPEC-UPDATE-005` | `02-TECHNICAL-REQUIREMENTS.md` | §18 (Security) | **Define Cryptographic Report Sealing Specification** | Specifies SHA-256 digest calculation and `/verify/:sealId` verification URL (`SRC-025`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-006` | `03-APP-FLOW.md` | §9 (`FLOW-010`) | **Add Paywall Intercept & Checkout Flow to Dossier Export** | Maps user journey from clicking export to payment redirect and instant download (`SRC-026`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-007` | `04-DESIGN-BRIEF.md` | §15 (Overlays) | **Add Pricing Modal & Commercial Upgrade Paywall Cards** | Standardizes UI tokens for tier badges, upgrade callouts, and watermark indicators (`SRC-020`). | `ACCEPTED` | Low |
| `SPEC-UPDATE-008` | `05-BACKEND-SCHEMA.md` | §5 (Entities) | **Add `/subscriptions` and `/report_seals` Firestore Collections** | Formalizes schema for billing state, transactional receipts, and cryptographic seals (`SRC-014`). | `ACCEPTED` | High |
| `SPEC-UPDATE-009` | `06-IMPLEMENTATION-PLAN.md` | §9 (Tasks) | **Sequence Wave 1 Billing Tasks Immediately Following `IMP-004`** | Inserts `ENAB-004` and `ENAB-005` into implementation critical path before feature expansions (`SRC-025`). | `ACCEPTED` | High |
| `SPEC-UPDATE-010` | `01-PRODUCT-REQUIREMENTS.md` | §7 (Non-Goals) | **Classify National Cadastre Outside Western Cape as Non-Goal** | Enforces focus on City of Cape Town and Western Cape before national expansion (`SRC-025`). | `ACCEPTED` | Medium |
| `SPEC-UPDATE-011` | `01-PRODUCT-REQUIREMENTS.md`, `02-TECHNICAL-REQUIREMENTS.md` | §7, §12, §17 | **Label every commercial figure as validated-or-hypothesis at the spine** | Four inconsistent price regimes coexist across `04` §3, `SRC-027`, `SRC-026` and `RES-003` (`CONFLICT-010` items 1/6); `ASM-002` is `UNVALIDATED`. See §3. | `PROPOSED` | High |
| `SPEC-UPDATE-012` | `01-PRODUCT-REQUIREMENTS.md`, `06-IMPLEMENTATION-PLAN.md` | namespace governance | **Declare mirror-owned ID families non-authoring in the spine** | `IMP-001`, `REV-##`, `COM-##` collide between the spine and the mirrors (`09:146`, `08:159`, `04` §2). See §3 and `CONFLICT-010` items 4/5. | `PROPOSED` | Medium |

---

## 2. Detailed Change Proposals

### `SPEC-UPDATE-001`: Elevate Due Diligence Dossier to Primary Commercial Anchor
- **Target Document:** `docs/specifications/01-PRODUCT-REQUIREMENTS.md` (§11.3 & §12)
- **Current Baseline:** Documents treat property report generation as an auxiliary export tool (`PRD-FR-025`), with rates objections highlighted as the leading commercial idea.
- **Proposed Amendment:**
  - Re-classify `FEAT-REP-001` (Evidence-Sealed Property Due Diligence Dossier) as CapeWise's **Primary Year-Round Commercial Revenue Driver**.
  - Add explicit requirement `PRD-FR-035`: The system shall generate a multi-page, evidence-sealed property due diligence report compiling cadastral boundaries, statutory zoning rights, canonical `coctFY2025()` rates, environmental hazard flags, and satellite NDVI indices.
- **Justification:** Reconciles statutory window constraint identified in `CONFLICT-001` and `Capewise_Commercial_Feature_Blueprint_2026.pdf`.

---

### `SPEC-UPDATE-003`: Formalize PayFast & Stripe Dual Gateway Contract
- **Target Document:** `docs/specifications/02-TECHNICAL-REQUIREMENTS.md` (§17 & §27)
- **Current Baseline:** Document lists external providers (CoCT ArcGIS, OSM, Azure Blob, Algolia, Gemini) but completely omits payment gateway specifications (`TRD-INT-008`).
- **Proposed Amendment:**
  - Add section `§17.8 Payment Gateway Integration (TRD-INT-008)`:
    - Primary local processor: PayFast API (Instant EFT, Credit/Debit cards, Masterpass).
    - International processor: Stripe Checkout.
    - Webhook endpoints: `/api/billing/webhook/payfast` and `/api/billing/webhook/stripe`.
    - Idempotency and replay attack protection required on all webhook receipts.
- **Justification:** Resolves forensic finding `CAP-021` (zero payment code in repository).

---

### `SPEC-UPDATE-008`: Add `/subscriptions` and `/report_seals` Firestore Schemas
- **Target Document:** `docs/specifications/05-BACKEND-SCHEMA.md` (§5)
- **Current Baseline:** Schema defines `/users`, `/tenants`, `/projects`, `/deals`, `/drawings`, `/annotations`, but lacks billing or cryptographic sealing tables.
- **Proposed Amendment:**
  - Add entity `DB-ENT-026: subscriptions`:
    - Fields: `id`, `tenantId`, `userId`, `plan` ('free'|'pro'|'team'|'enterprise'), `status` ('active'|'past_due'|'canceled'), `currentPeriodStart`, `currentPeriodEnd`, `exportsUsedThisMonth`, `gateway` ('payfast'|'stripe'), `customerId`, `subscriptionId`.
  - Add entity `DB-ENT-027: report_seals`:
    - Fields: `id` (SHA-256 digest), `parcelId`, `erfNumber`, `allotmentArea`, `generatedAt`, `generatedByUserId`, `tenantId`, `valuationZar`, `zoningCode`, `statutoryRatesZar`, `verificationUrl`, `expiresAt`.
- **Justification:** Required data schema to support `FEAT-COMM-001` and `FEAT-REP-002`.

---

## 3. Citation & Source-Attribution Corrections from the Import Reconciliation (2026-10-08, Task #27)

The rows in §1 were written against the commercial PDFs before those PDFs were mirrored into
`docs/specifications/`. Now that the mirrors are citable artifacts, three of them do not survive contact with
what the mirrors actually print. **The §1 rows were NOT rewritten** — `SPEC-UPDATE-002`, `-003` and `-006` all
carry status `ACCEPTED`, and silently editing an accepted change record is a decision for `PO/GTM`, not a
side-effect of a docs reconciliation. They are annotated here instead.

| §1 Row | What it claims | What the mirrors actually print | Action |
|---|---|---|---|
| `SPEC-UPDATE-002` | "Supports one-off purchases (**R350**) for unauthenticated/casual users (`SRC-026`)" | **R350 appears nowhere in `SRC-026` as a CapeWise price.** The report's own dossier figure is "Test **R249** per standard dossier" with an "Enhanced case / **R499** test" whose column attribution the mirror flags ambiguous (`08:265`, `08:651`); the blueprint prints "R149-R499" (`07:753`). R350 traces to `04` §3 / `ASM-002`, not to the source. | **Misattribution recorded, row not edited.** Price belongs to `RES-011`; the cited evidence must be re-pointed before the amendment is implemented. |
| `SPEC-UPDATE-006` | "Maps user journey from clicking export to payment redirect and instant download (`SRC-026`)" | The flow direction is supported by the report (`CFR-001`, `CFR-002`, `CFR-004`) — **but** the report also states the journey must include revocable/expiring access, recipient permissions and preserved source labels/advisory caveats (`08:285`), and warns against minimising personal information in URLs (`08:286`). None of that appears in the amendment summary. | **Incomplete, not wrong.** Implementers must read `CFR-002`/`CFR-004` in the mirror, not this one-line summary. |
| `SPEC-UPDATE-003` | "**Formalize PayFast & Stripe Dual Gateway Contract**" | Neither mirror names any payment provider as decided. `SRC-026` grades Payfast as "a candidate with documented recurring billing, **not an approved or integrated provider**" (`08:658`) and `RES-005` (which includes **Peach Payments**) is still OPEN. | **Blocked on `RES-005`; see `CONFLICT-011`.** Do not implement this amendment as an `ACCEPTED` two-provider contract until the merchant evaluation closes. The amendment's own status should then be revisited by `PO/GTM`. |

### `SPEC-UPDATE-011`: Label Every Commercial Figure in the Spine as a Validated-or-Unvalidated Hypothesis
- **Target Document:** `docs/specifications/01-PRODUCT-REQUIREMENTS.md` (§7, §12) and `02-TECHNICAL-REQUIREMENTS.md` (§17)
- **Current Baseline:** monetary figures reach the specification spine through §1 amendments with no label.
  `RES-003` already carries `HYPOTHESIS` wording, but `04` §3 and `SPEC-UPDATE-002` present bare numbers, and
  `ASM-002` is `UNVALIDATED`.
- **Proposed Amendment:** require that any ZAR price, tier, ARR, conversion or retention figure transcribed into
  the spine carries an explicit `HYPOTHESIS (unvalidated)` marker plus its `SRC-` pointer until `RES-011`/`RES-012`
  close. This mirrors what the three PDF mirrors already do internally (`08:642-646`, `07:738-741`, `09:25`) and
  what `AGENTS.md` §10 demands of dated claims.
- **Rationale & Evidence:** four mutually inconsistent price regimes now coexist (`04` §3; `RM-003`–`RM-006`;
  `CFR-P01`–`P05`/`P14`; `RES-003`) — `CONFLICT-010` items 1 and 6.
- **Status:** `PROPOSED` | **Severity:** High (trust/accuracy, not architecture)

### `SPEC-UPDATE-012`: Namespace Guard — Mirror-Owned Identifier Families Must Not Enter the Spine
- **Target Document:** `docs/specifications/01-PRODUCT-REQUIREMENTS.md`, `06-IMPLEMENTATION-PLAN.md`
- **Current Baseline:** the spine and the planning tree already reuse source-printed tags with different meanings:
  `IMP-001` means **authorization parity** in `06-IMPLEMENTATION-PLAN.md` but **"Search Autocomplete SG26 Badges"**
  in `SRC-027` (`09:111`, `09:146`, acknowledged by `SRC-026` at `08:159`); `REV-##` exists in **two incompatible
  families** across mirrors 07 and 09; `COM-##` is used locally in `04` §2 with meanings unrelated to `SRC-025`'s.
- **Proposed Amendment:** a written namespace rule stating that `CFB-*`, `CFR-*`, `CFR-P*`, `RM-*`, and the
  source-printed `CF-##`, `COM-##`, `REV-##`, `GROW-##`, `RET-##`, `ENT-##`, `RISK-##`, `MOAT-##`, `F1…F5` tags are
  **mirror-owned and may only be cited with their `SRC-` qualifier**; planning IDs come solely from
  `00-PLANNING-INDEX.md` §5.
- **Rationale & Evidence:** `CONFLICT-008` standing rule; `CONFLICT-010` items 4 and 5; `IMP-001` divergence
  already propagates into `05` §3 (`PBI-001` "Owner Specification: `IMP-001`") and `10` §4 (`MS-01`).
- **Status:** `PROPOSED` | **Severity:** Medium (governance/traceability)

---
*End of Document 14 — Specification Update Register*
