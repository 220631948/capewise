<!--
FILE: docs/plans/2026-10-15-first-r200-customer-wedge-and-open-mcp-plan.md
PURPOSE: Owner-approved R200 concierge product intent, conditional operating preparation, deferred automation and preserved inherited plan.
LAST-VERIFIED: 2026-11-13 (T4/T5 implemented: legacy webhook fail-closed, mock-complete gated; checkout 503 still pending T2)
AUTHORITY: Conditional planning only; no application implementation, charge or deployment authorization
CHANGE NOTES:
  - 2026-11-13: T4 (legacy `/api/billing/webhook` fail-closed) and T5 (`/api/billing/mock-complete` gated behind `MOCK_PAYFAST==='true' && NODE_ENV!=='production'`) implemented in `server.ts`. The 2026-10-30 note claiming "unconfigured checkout/webhook/mock-complete routes DO return 503... webhooks fail closed" was aspirational — checkout 503 still pending T2 (single factory), legacy webhook fail-closed now done, mock-complete gate now done. Read current payment state from `docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md`.
  - 2026-10-30 (B-T1/B-T2 follow-up, commit 01820c3 on verification-honesty): the payment-behavior corrections logged in the note below are themselves now partly superseded — unconfigured checkout/webhook/mock-complete routes DO return 503 {code:PSP_NOT_CONFIGURED}, webhooks fail closed, and non-COMPLETE webhook payloads can no longer mint entitlement tokens. Read current payment state from docs/plans/2026-10-30-pbi-039-040-payment-provider-single-factory.md, not from in-line prose (AGENTS.md section 15: prefer pointers to restatement).
  - 2026-10-30 (PAYMENT-PROVIDER-CONFLICT): corrected decision row **E** and the §6 Billing row — checkout does not return `503 PSP_NOT_CONFIGURED` (no 503 exists in code; both paths run on the mock provider), and the webhook is not acknowledgement-only. The 503 was real from `c6bb32d` 2026-10-11 until `19bba44` 2026-10-28. Evidence + remediation plan: `2026-10-30-pbi-039-040-payment-provider-single-factory.md`. Concierge bypass decision, R199/R450 packaging, QDR-052/053 gates and all authorization limits unchanged; no implementation authorization granted.
  - 2026-10-19 (Wave 1 Reconciliation): Codified approved Dual-Tier packaging (R199 Factual Snapshot / R450 Planning Feasibility), High Court rates shock judicial notice (SAPOA v City of Cape Town, 30 April 2026), two-stage dual-digest cryptographic sealing, POPIA separable identity layer, fail-closed cadastre gap ledger, and deterministic in-process geoprocessing.
  - 2026-10-16 (Batch 1 Reconciliation): Added founder-assisted payment link bypass (Yoco / SnapScan / Instant EFT) bypassing backend 503; codified Warm Outreach Discovery Protocol (10-min problem interview guide); reaffirmed 6-point founder QA checklist and QDR-052/053 continuation gates.
  - 2026-10-16 (QDR-060): Supersedes QDR-059 for this package; both buyer groups remain research candidates.
  - 2026-10-16 (QDR-055/058): Both buyer groups retained as discovery candidates after parallel-session conflict; three-paid/twelve-conversation continuation gate preserved.
  - 2026-10-16: qualified the source and professional-scope questions. City policy supports released open-data business use; exact item/service/map rights and the precise regulatory scope remain unresolved. No offer/publication, contact, charge or implementation is authorized.
  - 2026-10-15: reconciled six interview rounds and exact MarkDown authorization; superseded inherited execution claims.
-->

# PBI-039 — R200 agent planning/source brief: conditional preparation plan

`PBI-R200` is a historical alias for **PBI-039**, not a second dispatchable task. This plan supersedes the inherited automatic checkout/current rates/open-MCP implementation plan retained below. Product intent and this documentation package are approved; **application implementation and pilot operation are not**. [Document 15](../planning/15-NEXT-WORK-QUEUE.md) remains the only dispatch queue. P0 trust obligations retain precedence.

## 1. Governing offer and decisions

[FEAT-COMM-002](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) owns the transactional commercial wedge. To balance rapid validation with strict statutory compliance, CapeWise establishes an approved **Dual-Tier packaging architecture**:

### 1.1 Dual-Tier Offer Structure
1. **Tier 1 — Verified Factual Snapshot (R199):**
   - **Target Audience:** Independent estate agents, property buyers, conveyancing assistants.
   - **Scope:** Verified SG26 cadastre extent, DMS 2015 base zoning rights table, and dated General Valuation roll figure.
   - **Regulatory Boundary:** Purely factual compilation; strictly excludes statutory interpretation or departure opinions to eliminate SACPLAN licensing liability (Planning Profession Act 36 of 2002 §41).
   - **Cadastre Integrity:** Operates under a **strict fail-closed cadastre rule**. If official cadastre polygons or zoning records cannot be conclusively matched, the report renders a prominent red gap badge (`OFFICIAL RECORD UNAVAILABLE`) and triggers an automatic fee waiver or credit. Zero synthetic interpolation or hallucinated property boundaries.

2. **Tier 2 — Planning Feasibility Assessment (R450 – R750):**
   - **Target Audience:** Small developers, architectural draughtspersons, property syndicates.
   - **Scope:** Section 42 planning departure pre-screening, Heritage Protection Overlay Zone (HPOZ) trigger analysis, slope/solar analysis, and environmental constraint screening.
   - **Regulatory Boundary:** Delivered under a registered town planner co-sign verification protocol or accompanied by statutory disclaimers restricting use to initial feasibility pre-screening.

### 1.2 Statutory Rates Shock & Judicial Notice
Following the High Court judgment in *SAPOA v City of Cape Town* (30 April 2026) invalidating the City's differential sliding tariff bands, CapeWise implements a **Dual-Model Rates Engine**:
- **Historical Model:** The promulgated sliding-scale tariff (`SpatialComputationService.coctFY2025()`).
- **Post-Judgment Model:** The council-adopted interim uniform rate-in-the-rand (0.654% residential base rate).
- **Mandatory Judicial Disclaimer:** All exported materials prominently feature a judicial notice stating that municipal rates liability remains subject to ongoing High Court litigation and final council resolution.

### 1.3 Cryptographic Integrity & POPIA Separable Identity
Governed by [`FEAT-REP-002`](../features/reports-evidence/FEAT-REP-002-cryptographic-report-sealing.md) and [`ADR-0021`](../decisions/ADR-0021-commercial-entitlement-report-lifecycle.md):
- **Two-Stage Dual-Digest:** 
  1. *Payload Digest:* SHA-256 digest of canonical data attributes embedded directly into the verification URL (`/verify/{sealId}?digest=...`) for instant client-side tamper detection.
  2. *Binary Digest:* SHA-256 hash of the final compiled PDF binary stored in Firestore `/report_seals` for upload-based byte-level verification.
- **POPIA Separable Identity Layer:** Impersonal spatial facts (SG26, zoning, coordinates, roll valuation) are hashed in the immutable seal. Customer personal information (purchaser name, email) is maintained exclusively in an isolated tenant table. If a customer exercises their POPIA Section 14/24 right to erasure, their personal identity can be completely scrubbed without altering or invalidating the underlying spatial verification seal.

### 1.4 Deterministic In-Process Geoprocessing
Environmental and hazard overlays (solar potential, 30m DEM slope/aspect, and CoCT flood/wetland layers) are computed deterministically in-process using `suncalc` and official vector geometries, eliminating third-party API costs (Open-Meteo commercial licensing / Google API fees) and complying with ODbL §4.3 Produced Work attribution.

## 2. Preparation tasks and concrete exit evidence

These tasks describe future operating preparation; no contact, charge or new artifact outside the approved Markdown package is performed here.

| Step | Responsible role / dependency | Reviewable result / stop condition |
|---|---|---|
| A. Scope a redacted sample | Founder; COMM-002 R200-AC-01/02/04 | A lawful named example with parcel-match evidence, source-linked map/extent and useful dated municipal fact. Unsupported identity or minimum evidence stops the sample. No synthetic fact labelled municipal. |
| A2. Legal and reuse clearance | Founder; legal review for the exact service scope; RES-027/028 | The Planning Profession Act and municipal rules require a scope-specific check; this pass does not establish whether factual compilation is reserved work. The City Open Data Policy supports business use of released open data, but exact item/service terms remain to be recorded. The zoning viewer separately requires written permission to reproduce its map. CSG cadastral, NGI and City layers have distinct source and rights chains. Stop or omit a field when its source, rights, effective date or professional interpretation is unresolved. Do not treat a registered-planner buyer as automatically supplying professional oversight; obtain an explicit responsible-party arrangement where required. No paid bundle or legal clearance is established here. |
| B. Source/reuse check | Founder, data owner; DATA-001/002/003 and RES-001 | Publisher, exact URL/layer/record, retrieval and publication/effective dates, applicable reuse/attribution, extent/accuracy and limitations recorded per claim. Unknown age/rights cause hold or omission. |
| C. Reviewer checklist | Founder; qualified planner when interpretation required | 6-point verification checklist (Cadastral Match, Extent Verification, Factual Zoning Attribution, Historical Roll Valuation, Open Spatial Overlays, Transparency & Disclaimers). No checklist/log event substitutes for actual review. |
| D. Delivery/refund/capacity design | Founder | Private readable PDF plus structured text/email summary/source links/map explanation; report ID/revision/private retained delivered copy; refund handling and per-order deadline agreed before payment. Proposed standard two business days after eligibility/scope/payment, capped to actual capacity. |
| E. Payment method decision | Founder; RES-005/provider verification and separate approval | Out-of-band founder payment link (Yoco hosted link, SnapScan QR, or direct Instant EFT) with manual verification for the initial 10 orders. This explicitly bypasses the backend checkout route, which runs on the **mock** provider (`/api/billing/create-checkout-session` falls back to `MockPaymentProvider` when PayFast is unconfigured and answers 200 with `isMock:true` — `server.ts:3798`, `:3852`; it does **not** return `503 PSP_NOT_CONFIGURED`, and no such 503 is implemented in code; corrected 2026-10-30, superseded by `19bba44` — evidence in [single-factory plan](2026-10-30-pbi-039-040-payment-provider-single-factory.md)), without modifying backend code or activating unapproved payment routes. |
| F. First eligible paid order | Founder; explicit operational authorization and A–E complete | Legitimate independent customer, confirmed payment via manual link, promised delivery via 6-point checklist, feedback and actual cash/time evidence. Cannot substitute a synthetic/test/self-payment record. Continuation gate QDR-052/053 requires 3 genuine paid orders and 12 logged conversations before automating. |
| G. Repeatability review | Founder/product | Repeat-use signal, stable QA, contribution evidence and measured support/rework/capacity before engineering expansion. Labour ceiling chosen from actual orders. |

### 2.1 Warm Outreach Discovery Protocol (Founder-Led Consultative Discovery)

To de-risk customer willingness to pay and validate genuine problems without spam or unauthorized bulk outreach:

1. **Target Audience Posture (QDR-060):** Engage candidate cohorts across both independent estate agents and registered town planners/consultancies. Neither segment is pre-selected.
2. **Channel & Governance:** 1-on-1 personalized outreach via warm professional networks (LinkedIn / email / direct professional referral). Gated on explicit founder approval prior to initiating contact.
3. **10-Minute Problem Interview Guide:**
   - **Problem Discovery:** *"When evaluating a new property mandate or client listing in Cape Town, what are the hardest statutory facts to verify quickly?"*
   - **Current Alternatives:** *"How do you currently verify cadastre extent, zoning scheme rules, and municipal valuations? What does that process cost in time and fees?"*
   - **Factual Compilation Value:** *"If you could receive a verified factual brief (matched SG26, DMS 2015 base zoning, and historical roll valuation with visible evidence gaps) in under 2 business days for R200, would that be valuable on your active files?"*
   - **Gap Analysis:** *"What additional evidence or presentation format would be required before you could share such a brief directly with a client?"*
4. **Feedback & Decision Log:** Record all 12 interview conversations in a private log tracking problem severity, alternative costs, and willingness to pay before committing to a primary wedge buyer.

**Buyer authority (2026-10-16; QDR-060):** keep estate agents and registered planners/small consultancies as research candidates; select after discovery. QDR-059 is preserved as a conflicting separate-session decision and superseded for this package by the owner’s current-task answer. Step A must not assume a selected buyer until discovery evidence supports one. QDR-052/053 require three genuine paid-and-delivered orders plus twelve logged conversations before new wedge features, expanded specifications or automation. One paid delivery remains the first-revenue milestone only. No demand or legal/source clearance is inferred; outreach, publication, payment and operation remain unauthorized.

## 3. Evidence bundle and report contract

The following is a proposed minimal operating record, not a new implemented database schema: order/reference; buyer’s intended question and contact; identity candidates/match evidence; source identifiers/URLs/publisher; retrieval plus publication/effective date (or UNKNOWN); field/value/unit/CRS; original vs derived/caller-supplied/demo provenance; reuse/attribution and permitted recipients; calculation inputs/method; required/optional gaps; reviewer decision and version ID; private delivery confirmation; actual cost/time/refund/feedback record.

EPSG:4326 [longitude, latitude] is the interchange boundary. Measure area/distance using an appropriate projected/geography method; declare source extent/scale/accuracy. No inverted coordinates, Null Island or inferred unit geometry. Use existing saved-property/identity models later; no new schema or agent runtime is approved.

Buyer and their clients may receive the named-property brief; omit unnecessary owner PII and redact public samples. Establish practical access/retention/deletion responsibilities before operating. Do not log bearer/download tokens, buyer emails or source payloads unnecessarily. Any future guest download design must be reviewed separately for privacy and authorization; an account-free enquiry is not authorization to expose all report routes publicly.

## 4. Release hold and failure states

Proposed operating states: enquiry → eligibility review → scope/deadline agreed → payment confirmed → draft → founder review → privately delivered. Alternative states: declined, awaiting source/clarification, correction required, delayed by agreement, cancelled and refunded. These are operational requirements, not a ratified report lifecycle/schema amendment.

- Ambiguous parcel, unsuitable source age, unsupported minimum evidence, unresolved legal interpretation or incomplete reuse permission: hold/decline before payment, or refund if the paid promise cannot be met.
- Payment pending/uncertain/duplicate: reconcile before release; no duplicate charge or inferred payment success.
- AI outage: manual preparation remains available; unsupported AI claims are removed.
- Source/network outage: expose unavailable/partial data; no offline/default fact becomes fresh verification. Communicate revised deadline or refund.
- Founder rejects a draft: actual hold, correction and new revision; automatic download/dispatch logs cannot bypass it.
- PDF inaccessible/inconsistent with text: correct both before delivery. Do not claim tagged-PDF conformance from successful byte generation.

## 5. Acceptance and unit economics

COMM-002 R200-AC-01–09 are the canonical pilot acceptance criteria. A sample review should deliberately exercise ambiguous identity, source failure/age, wrong calculation, absent optional fact, reviewer rejection, private wrong-recipient prevention, AI outage and refund/duplicate-payment cases. Preparation success is distinct from a real paid delivered order.

Cash record: R200 gross, provider fees/taxes as applicable, data/tool/hosting outlay, refund and net cash contribution. Time record: acquisition/enquiry, source research, drafting, QA, delivery, support/rework. Record each separately; R0 data does not mean zero cost, and neither first payment nor gross revenue proves profitability. No imposed one-hour ceiling or arbitrary sales/retention targets were approved.

## 6. Deferred automation — inspect, then obtain a separate implementation plan

| Component | Current inspected evidence | Future gate |
|---|---|---|
| Billing | Both checkout paths run against the **mock** provider: the legacy billing factory falls back when PayFast is unconfigured (`server.ts:3798`) and returns 200 with `isMock:true` (`server.ts:3852`); the PBI-039 snapshot routes use a mock-only factory (`server.ts:605-617`). No `503 PSP_NOT_CONFIGURED` exists in code (corrected 2026-10-30 — superseded by `19bba44`; evidence in [single-factory plan](2026-10-30-pbi-039-040-payment-provider-single-factory.md)). The webhook is not an acknowledgement-only endpoint: its check fails open (`server.ts:3874`) and the mock validator always returns true, so it issues entitlement tokens | Choose/approve provider, amount/currency server authority, signature/replay/out-of-order/refund tests; no production activation here |
| Entitlements | Ports/stores and `requireEntitlement` exist | A signed guest artifact token is a separate reviewed contract; do not infer a working 24-hour token |
| Report | `dossierPdfService.ts`, server generation and seal store exist, with supplied/default inputs and tolerated seal persistence failure | Minimum evidence, durable outcome and real review hold; no silent release on storage failure |
| Integrity | Canonical JSON hash + persisted lookup | Define how PDF bytes bind to the record, how the recipient identifies the issuer, how revocation and privacy work, and where the independent expected digest lives; current lookup is insufficient |
| MCP | CapeWise outbound server has demo/default provenance defects | Fix truth preservation and separately evaluate inbound clients only for a measured evidence gap; [RES-026](../research/RES-026-open-free-geo-mcp-evaluation.md) |

Future implementation must use existing React/Vite/Express/Firestore boundaries and separately scoped tests appropriate to its actual contracts. No `SnapshotDossierService`, `OpenMcpClient`, `PermitRightsMatrixService` or `sealReport()` method is assumed present. No source/test/config or feature flag has been added by this plan.

## 7. Agent/skill reuse and repair appendix — propose only

Existing `.agents/skills/r200-dossier-truth-auditor/SKILL.md`, `.agents/skills/commercial-wedge-funnel-validator/SKILL.md` and `.agents/skills/open-mcp-connector-builder/SKILL.md` are potential reusable checks, not prerequisites or proof. Existing drafts `docs/agent/agents/commercial-dossier-qa.md` and `docs/agent/agents/mcp-scout-integrator.md` are preserved. Their definitions/settings were not changed.

A separately authorized repair package should remove unsupported payment/seal method claims; enforce evidence-before-charge and actual founder hold; distinguish software/data/hosted-service terms; preserve UNKNOWN/synthetic provenance; avoid automatic installs/contact/paid calls; and make the workflow usable without AI/MCP. Do not create duplicate skills/agents or register the drafts automatically. Review their actual content at that future gate.

## 8. Current completion and next action

This package completes documentation reconciliation only. Pilot preparation, sample proof, operational launch, payment/provider activation, data-license clearance, professional review and application implementation remain open. Next action is prepare and review the redacted sample/source bundle under a separately agreed artifact scope, then resolve payment/refund/capacity gates before any customer charge. [Backlog](../planning/05-PRODUCT-BACKLOG.md), [dependencies](../planning/09-DEPENDENCY-MAP.md), [quality gates](../planning/12-QUALITY-GATES.md) and [queue](../planning/15-NEXT-WORK-QUEUE.md) carry the same boundary.

## Historical inherited implementation draft — superseded

The body below is retained verbatim as history. Its claimed execution approval, DEC-R200 interview, R199 pricing, mandatory MCP, current rates, public cryptographic verification and automatic upsell **are not current decisions or instructions**. Actual choices are QDR-026–049.

<details>
<summary>Superseded implementation proposal</summary>



# Implementation Plan — `PBI-R200`: First R200 Customer Wedge (`FEAT-COMM-002` / `FEAT-REP-001`)

> **For Autonomous Coding Agents:** Every task follows strict **Red-Green-Refactor** cycles using `node:test` + `node:assert/strict` + `npx tsx`. Never use `vitest` or `fs.readFileSync` text assertions.

---

## Document Control

| Field | Value |
|---|---|
| **Plan ID** | `PLAN-2026-10-15-FIRST-R200-CUSTOMER-WEDGE-AND-OPEN-MCP-PLAN` |
| **Queue Item** | `15-NEXT-WORK-QUEUE.md` `#1 PBI-R200` (`P0`, Commercial Wedge, `WAVE-0.5`) |
| **Parent Specification** | [`docs/features/commercial/FEAT-COMM-002-pay-per-export-checkout.md`](../features/commercial/FEAT-COMM-002-pay-per-export-checkout.md) (§6 Wave 0.5), [`docs/features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md`](../features/reports-evidence/FEAT-REP-001-due-diligence-dossier.md) |
| **Governing Research & ADRs** | [`docs/research/RES-022-open-free-geo-mcp-evaluation.md`](../research/RES-022-open-free-geo-mcp-evaluation.md), [`docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md`](../decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md) |
| **Test Runner Mandate** | `npx tsx --test <test-file>` (`node:test` + `node:assert/strict`) |
| **Route Architecture Mandate** | Centralized Express routes in `server.ts` (`AGENTS.md` §12) |
| **Service Layer Mandates** | `src/services/commercial/SnapshotDossierService.ts`, `src/services/PaymentGatewayService.ts`, `src/services/mcp/OpenMcpClient.ts`, `src/services/reports/ReportSealStore.ts` |

**Commercial Hypothesis Notice:** All pricing figures (`R199`, `HYPOTHESIS: R195–R250`, `R1,499`, `R999/mo`) are commercial hypotheses to be validated through real transactional demand.

---

## 1. Goal & Commercial Opportunity

The CapeWise commercial strategy mandates acquiring the **first legitimate paying customer at approximately R200** before committing engineering resources to paid third-party data connectors, database migrations, or infrastructure scaling.

Independent estate agents, conveyancing paralegals, and boutique property investors in Cape Town routinely need immediate, verified property facts for client mandates, offer-to-purchase due diligence, and pricing discussions:
1. Erf extent, boundary verification, and SG26 code.
2. Official City of Cape Town Development Management Scheme (DMS 2015) base zoning, primary rights, and maximum development envelope parameters (FAR, coverage, height).
3. General Valuation Roll (GV2023 / GV2025) municipal valuation and statutory property rates computed via canonical City tariffs (`coctFY2025()`).
4. Physical site characteristics (elevation, slope, building footprint count) enriched via zero-cost open MCP sources (`PlaceRoot` / Overture, `Open-Meteo`).
5. Cryptographically verifiable digital seal (SHA-256 hash) ensuring evidence integrity and tamper-evidence (`ReportSealStore`).

`PBI-R200` delivers the end-to-end commercial and technical engine for this wedge:
- **Low-friction checkout:** Erf lookup + buyer email + instant ZAR payment session (`PaymentGatewayService`). No upfront multi-step registration or team creation required.
- **24-hour secure download token:** Cryptographically signed time-bounded token granting access to the generated artifact via `requireEntitlement`.
- **Verified 2-page Snapshot Dossier:** High-fidelity, branded PDF generated via `pdf-lib` carrying all statutory facts, open MCP enrichments, digital seal watermark, and explicit legal disclaimers.
- **Founder Concierge QA Hook:** Automatic review dispatch for the first 10 transactions to guarantee 100% data integrity and capture user feedback directly.
- **Upsell Bridge (`CFB-056`):** Embedded CTA offering the full R1,499 Due Diligence Dossier or R999/month Professional subscription.

---

## 2. Resolved Design Decisions (Confirmed in `/grill-me` Interview)

| Decision ID | Area | Confirmed Resolution |
|---|---|---|
| **DEC-R200-01** | Target Persona & Offer | Independent estate agents and boutique property investors purchasing a single-erf **Verified Property & Zoning Snapshot Dossier** at R199 (`HYPOTHESIS: R195–R250`). |
| **DEC-R200-02** | Low-Friction Checkout | Buyer provides only `sg26` / erf number and email address via `POST /api/commercial/checkout/snapshot`. Generates an instant payment session via `PaymentGatewayService` (PayFast / Yoco hosted link with mock sandbox for automated testing). |
| **DEC-R200-03** | Entitlement & Fulfillment | Payment confirmation webhook (`POST /api/commercial/webhook/payment`) or verified transaction completion issues a 24-hour cryptographic token with entitlement scope `artifact:snapshot:<sg26>` enforced by `requireEntitlement`. |
| **DEC-R200-04** | Statutory Rates Canonical Delegation | Monthly rates must be calculated strictly by delegating to `coctFY2025()` in `SpatialComputationService.ts`. Hardcoded factors in UI or services are prohibited (`AGENTS.md` §5). |
| **DEC-R200-05** | Zero-Cost Open MCP Enrichment | Integrate `PlaceRoot` (Overture buildings via DuckDB) and `Open-Meteo` (elevation and slope) via `OpenMcpClient.ts`. Must implement fail-soft fallback with 2500ms timeout (`{ fallback: true, source: 'offline' }`). |
| **DEC-R200-06** | Privacy & POPIA Scrubbing | Before querying open MCP servers or external services, run `scrubParcelData()` on parcel payloads to strip personal owner details, phone numbers, or identity numbers. |
| **DEC-R200-07** | Tamper-Evident SHA-256 Seal | Every dossier must be sealed using `ReportSealStore.sealReport()` with erf facts, zoning parameters, and valuation details hashed into an immutable SHA-256 manifest. |
| **DEC-R200-08** | Statutory Disclaimer Boundary | Prominently display the legal disclaimer: *"Advisory intelligence only. Does not constitute a formal Zoning Certificate under Section 42 of the City of Cape Town Municipal Planning By-Law (2015). Verify with SACPLAN registered planner."* |
| **DEC-R200-09** | Founder Concierge QA Hook | For the initial 10 wedge transactions, the server logs a `CONCIERGE_QA_DISPATCH` event allowing manual inspection of the generated dossier before delivery to ensure quality. |

---

## 3. Explicit In-Scope & Out-of-Scope Boundaries

### In Scope
1. **Core Domain Service (`src/services/commercial/SnapshotDossierService.ts`):**
   - Data interfaces: `SnapshotDossierRequest`, `SnapshotDossierData`, `SnapshotDossierResult`.
   - Assembly of cadastral facts, DMS 2015 zoning rights (via `PermitRightsMatrixService`), and statutory rates (via `coctFY2025()`).
   - Open MCP enrichment aggregation (Overture buildings and Open-Meteo elevation/slope) with graceful fallback.
   - SHA-256 report sealing via `ReportSealStore`.
   - 2-page PDF generation via `pdf-lib` (or structured JSON artifact in headless API test mode).
2. **Open MCP Client Wrapper (`src/services/mcp/OpenMcpClient.ts`):**
   - 5-method provider lifecycle (discover, ping, inspect, invoke, healthcheck) adhering to `RES-022`.
   - 2500ms timeout with `AbortController`.
   - POPIA data scrubbing via `scrubParcelData`.
   - Egress domain allowlist matching `tool.egress`.
3. **Express API Routes in `server.ts`:**
   - `POST /api/commercial/checkout/snapshot`: Creates pending transaction, issues checkout URL.
   - `POST /api/commercial/webhook/payment`: Verifies payment signature, activates transaction, issues 24-hr download token.
   - `GET /api/reports/snapshot/:token/download`: Validates token via `requireEntitlement`, streams signed PDF artifact.
4. **Behavioral & Contract Test Suite (`scripts/pbi_r200_commercial_snapshot.test.ts`):**
   - Unit tests for data assembly, rate calculation delegation, and fallback behavior.
   - Integration tests for checkout session, payment webhook, token expiration, and download delivery.
   - Registration in `package.json` under `test:quality`.

### Out of Scope (Explicitly Excluded)
- Enabling paid third-party APIs (Lightstone, TPN, paid Google Places, paid satellite imagery).
- Database migrations or schema modifications (uses existing collections `/transactions`, `/subscriptions`).
- Multi-parcel spatial union (`ST_Union`) or consolidation feasibility (deferred to `PBI-030`).
- Interactive MapLibre 3D massing extrusions in the browser (deferred to `PBI-008` enhancements).
- Deployments, cloud resource provisioning, or changing hosting providers.

---

## 4. Step-by-Step TDD Tasks

### Task 1: Contract & Type Definitions (Red Phase)
- **Target File:** `src/types/snapshotDossier.ts`
- **Responsibilities:**
  - Define `SnapshotDossierRequest` (`sg26: string`, `buyerEmail: string`, `reference?: string`).
  - Define `SnapshotDossierData` (cadastral, zoning envelope, statutory valuation, open MCP physical context, seal metadata).
  - Define `OpenMcpPhysicalContext` (`elevationMeters?: number`, `slopePercent?: number`, `overtureBuildingCount?: number`, `source: 'live' | 'fallback'`).
- **Verification:** Unit test checking type compatibility and runtime validators.

### Task 2: Open MCP Zero-Cost Client (Red-Green-Refactor)
- **Target File:** `src/services/mcp/OpenMcpClient.ts`
- **Responsibilities:**
  - Implement zero-cost fetcher for Open-Meteo elevation (`https://api.open-meteo.com/v1/elevation`) and PlaceRoot building summary.
  - Implement 2500ms timeout with `AbortSignal.timeout(2500)`.
  - Scrub coordinates and remove owner PII using `scrubParcelData()`.
  - Return deterministic fallback `{ fallback: true, source: 'offline' }` on timeout or upstream network unavailability.
- **Verification:** `scripts/pbi_r200_commercial_snapshot.test.ts` verifying live simulation, timeout handling, and offline fallback.

### Task 3: Snapshot Dossier Assembly & Statutory Rates Delegation (Red-Green-Refactor)
- **Target File:** `src/services/commercial/SnapshotDossierService.ts`
- **Responsibilities:**
  - Integrate DMS 2015 zoning parameters from `PermitRightsMatrixService.ts`.
  - Delegate municipal property rates calculation to `coctFY2025()` in `SpatialComputationService.ts`.
  - Call `ReportSealStore.sealReport()` to generate tamper-evident SHA-256 seal and timestamp.
  - Inject mandatory statutory legal disclaimers.
- **Verification:** Assert rates match `coctFY2025()` exactly with zero divergence; verify SHA-256 hash integrity.

### Task 4: Commercial Checkout & Entitlement Delivery Routes (Red-Green-Refactor)
- **Target File:** `server.ts`
- **Responsibilities:**
  - Mount `POST /api/commercial/checkout/snapshot` with rate limiting (`paymentLimiter`).
  - Mount `POST /api/commercial/webhook/payment` (or test fulfill handler) updating transaction status to `COMPLETED` and generating 24-hr download token.
  - Mount `GET /api/reports/snapshot/:token/download` with `requireEntitlement` guard, streaming the dossier PDF.
  - Emit `CONCIERGE_QA_DISPATCH` log event on completed transaction.
- **Verification:** Test complete checkout-to-download loop including expired token rejection (403/401).

### Task 5: 2-Page Snapshot PDF Assembly with `pdf-lib` (Red-Green-Refactor)
- **Target File:** `src/services/commercial/SnapshotPdfGenerator.ts`
- **Responsibilities:**
  - Render Page 1: Erf & Cadastral Header, Map Thumbnail, Statutory Zoning Envelope, Permitted Rights.
  - Render Page 2: Statutory Valuation & Rates Breakdown, Physical Site Context (Overture / Open-Meteo), SHA-256 Seal Watermark, Statutory Disclaimers, and Upsell CTA.
  - Ensure zero layout shift and clean typography using standard Type 1 fonts (`Helvetica`, `Helvetica-Bold`).
- **Verification:** Assert PDF byte buffer generation with valid PDF header `%PDF-1.` and non-zero byte size (>5000 bytes).

### Task 6: Test Suite Registration & CI Integration
- **Target File:** `package.json`, `.github/workflows/ci.yml`
- **Responsibilities:**
  - Register `scripts/pbi_r200_commercial_snapshot.test.ts` in `test:quality`.
  - Verify all gates pass (`tsc --noEmit`, `eslint "src/" --quiet`, `npm run test:quality`).
- **Verification:** Clean command execution report with zero failures.

---

## 5. Verification Gates & Proof Discipline

| Gate | Command | Passing Criteria |
|---|---|---|
| **Typecheck** | `npx tsc --noEmit` | Exit code 0, 0 compiler errors |
| **Lint** | `npx eslint "src/" --quiet` | Exit code 0, 0 errors |
| **Unit & Contract Tests** | `npx tsx --test scripts/pbi_r200_commercial_snapshot.test.ts` | All behavioral test cases pass |
| **Full Quality Suite** | `npm run test:quality` | Zero failures, zero regressions across existing test suites |
| **Documentation Links** | `node scripts/qa/verify-doc-links.mjs` | 0 broken link errors across `docs/` |
| **Git Tree Safety** | `git status --short` | Zero unexpected edits to production files outside authorized scope |

---

## 6. Observability, Logging & Error Contracts

- **Structured JSON Error Contracts:**
  - `INVALID_SG26`: Invalid SG26 format (must match `^C016[0-9A-Z]{22}$`).
  - `CHECKOUT_CREATION_FAILED`: Payment gateway session initialization failure.
  - `TOKEN_EXPIRED`: 24-hour entitlement token has lapsed.
  - `DOSSIER_GENERATION_FAILED`: PDF assembly error with internal trace recorded.
- **Audit Logging Events:**
  - `CHECKOUT_SESSION_INITIATED`: `{ sg26, buyerEmail, amountZar: 199 }`
  - `PAYMENT_WEBHOOK_VERIFIED`: `{ transactionId, provider, status: 'PAID' }`
  - `ENTITLEMENT_TOKEN_ISSUED`: `{ token, expiresAt, scope }`
  - `CONCIERGE_QA_DISPATCH`: `{ transactionId, sg26, buyerEmail, timestamp }`
  - `SNAPSHOT_DOSSIER_DOWNLOADED`: `{ token, sg26, ipHash }`

---

## 7. Rollback & Risk Mitigation Strategy

1. **Feature Gating:** Commercial checkout for the snapshot dossier is gated behind `FEATURE_FLAGS.COMMERCIAL_SNAPSHOT_WEDGE = true` in `server.ts`.
2. **Zero Schema Migration Risk:** Uses existing Firestore structures; rollback simply involves disabling the route or feature flag.
3. **No External Egress Blocker:** Because Open MCP integrations are strictly fail-soft with 2500ms timeouts and offline defaults, external network blips never fail the paid dossier delivery.
4. **Statutory Non-Reliance Shield:** Prominent watermark and SHA-256 seal disclaimers prevent liability from prospective buyers treating the report as a statutory planning approval.

</details>
