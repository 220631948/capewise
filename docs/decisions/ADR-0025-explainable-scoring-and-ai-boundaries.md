<!--
FILE: docs/decisions/ADR-0025-explainable-scoring-and-ai-boundaries.md
PURPOSE: Candidate ADR establishing explainable scoring models, hard regulatory blocker gates, and AI boundaries.
LAST-VERIFIED: 2026-10-14
AUTHORITY: High (Candidate Architecture Decision Record)
-->

# ADR-0025: Explainable Scoring, Hard Regulatory Blocker Gates & AI Boundaries

- **Status:** Proposed (Gate 2 Pending)
- **Decision date:** 2026-10-14
- **Owners:** AI & Risk Lead, Staff Data Scientist
- **Related issues/specs:** `CONFLICT-014`, `FEAT-PERM-002`, `FEAT-PERM-003`, `src/agent-core/`
- **Evidence:** `src/services/riskService.ts`, `src/services/geminiService.ts`, Seed Briefs 10, 11, 12, 13, 25

## Context

PermitWise introduces automated Feasibility Scoring (Opportunity Score 0–100) and Departure Risk Scoring (Risk Score 0–100) to help developers assess prospective acquisitions in seconds.

Seed briefs 10, 11, 12, and 25 propose relying heavily on multi-agent Large Language Model (LLM) chains to evaluate feasibility, balance trade-offs, and generate overall scores. However, in municipal land use planning and statutory zoning law, unstructured LLM scoring introduces catastrophic risks:
1. **The "Attractive Score Override" Trap:** A property might score exceptionally high across 9 out of 10 metrics (e.g. prime location, high permissible bulk, close to MyCiTi transit, zero slope, excellent stormwater drainage), resulting in an aggregate opportunity score of `88/100 ("High Feasibility")`. However, if the erf is situated inside a Grade 1 Heritage Protection Overlay Zone (HPOZ) where demolition is legally prohibited by the Heritage Western Cape (HWC) authority, or sits entirely inside a 1:50 year floodline high-hazard zone, the site is legally unbuildable for the proposed development. An aggregate numerical score that masks a fatal statutory blocker would mislead investors into catastrophic capital misallocations.
2. **LLM Hallucination of Statutory By-Laws:** Large language models routinely fabricate statutory clauses, invent setback exemptions, or hallucinate municipal precedent percentages when generating natural language summaries.
3. **Black-Box Opacity:** Commercial banks, institutional investors, and municipal planning tribunals reject opaque neural scores; every score point must be mathematically explainable and backed by traceable statutory references.

Confirmed Decision #5 mandates: **"Apply risk-tiered evidence gates: provisional intelligence can have clearly labelled uncertainty; withhold definitive compliance, permitting and buildability conclusions where critical evidence remains unverified."**

## Decision drivers

1. **Absolute Primacy of Statutory Hard Blockers:** A single statutory fatal flaw must immediately cap or invalidate the feasibility verdict, regardless of other favorable factors.
2. **Deterministic, Audit-Proof Math:** All numerical scores (0–100) must be computed by deterministic mathematical functions (Multi-Criteria Decision Analysis, MCDA) with explicit weights, never by an LLM prompt.
3. **AI as an Explainer, Not an Oracle:** The LLM's role is strictly confined to translating deterministic geometric and statutory facts into structured, plain-language executive summaries with mandatory citations.
4. **Prompt Injection & POPIA Defenses:** User inputs (e.g. custom erf queries) must be scrubbed of PII (`scrubParcelData`) and strictly treated as untrusted data.

## Considered options

| Option | Benefits | Costs and risks | Consequences |
|---|---|---|---|
| **A: Pure LLM-Driven Scoring & Analysis (Seed Brief Proposal)** | Extremely fast to prototype with prompt engineering; flexible conversational summaries. | High hallucination rate, non-deterministic scores, impossible to audit, vulnerable to prompt injection, masks statutory fatal flaws. | REJECTED: Legally dangerous and unscientific. |
| **B: Pure Algorithmic Tables (Zero AI)** | 100% deterministic, zero hallucination risk. | Outputs dense, unreadable spreadsheets and raw GIS tables that non-technical developers and investors struggle to interpret quickly. | REJECTED: Poor user experience. |
| **C: Two-Tier Evaluation Architecture: Deterministic Hard Blocker Gate + Explainable MCDA Index + Schema-Validated AI Synthesis (Recommended)** | 100% mathematical integrity; fatal statutory flaws cannot be masked; AI explanations are strictly grounded in verified facts; full compliance with Decision #5. | Requires structured scoring schemas and rigid prompt contracts (`responseSchema`). | **PROPOSED**: The gold standard in high-stakes property intelligence. |

## Decision

Adopt **Option C**: Implement a two-tier evaluation and explainable AI architecture:

### Tier 1: Deterministic Hard Regulatory Blocker Gate (Pre-Flight Filter)
- Before calculating any aggregate feasibility score, the engine evaluates a strict binary checklist of statutory fatal flaws:
  1. `HERITAGE_DEMOLITION_BLOCK`: Erf carries provincial/national heritage status prohibiting proposed envelope alterations.
  2. `COASTAL_HIGH_HAZARD_OVERLAY`: Erf is seaward of the statutory coastal setback line under NEM:ICMA.
  3. `FLOOD_HIGH_HAZARD_ZONE`: Building footprint lies within 1:50 year floodline velocity corridor.
  4. `SERIOUS_TITLE_DEED_RESTRICTION`: Known restrictive covenant prohibiting commercial/subdivision use.
- **The Hard Blocker Rule:** If any Tier 1 condition is met, the system returns:
  - `feasibility_verdict: "STATUTORILY_BLOCKED"`
  - `maximum_permissible_score: 25` (Hard Cap)
  - `blocker_summary: "Statutory Fatal Flaw Detected: [Specific By-Law Clause]. Aggregate score capped at 25."`

### Tier 2: Explainable Multi-Criteria Decision Analysis (MCDA Index)
- If all hard blockers pass, the opportunity and departure risk scores are computed deterministically:
  - **Permit Feasibility Index (0–100):**
    - Zoning Density & Bulk Allowance (30%)
    - Infrastructure & Water/Sewer Servicing Capacity (25%)
    - Transit-Oriented Development PT1/PT2 Parking Relief (20%)
    - Topography, Slope & Excavation Feasibility (15%)
    - Surrounding Land Use Compatibility (10%)
- Every factor exports its sub-score, formula, weight, and data source for full transparency.

### Tier 3: Grounded AI Narrative Synthesis (`geminiService.ts`)
- The LLM (`@google/genai` with `gemini-2.5-flash`) is provided with the *already-computed* Tier 1 blocker verdicts, Tier 2 MCDA numbers, and exact DMS 2015 statutory text snippets.
- The model prompt enforces strict system instructions:
  - Use structured JSON output enforced via `responseSchema`.
  - Prohibit inventing any by-law clauses or unverified facts.
  - Require explicit citations for every recommendation.
  - Automatically append the mandatory non-statutory disclaimer banner.

## Invariants / security implications

- **Advisory Labeling Invariant:** Every AI-generated summary must be explicitly badged in the UI as `AI-generated insight (Advisory only)`.
- **Untrusted Input Scrubbing:** User-submitted text fields must pass through `scrubParcelData` to redact names, phone numbers, and identity numbers before reaching the LLM API.

## Rollout and rollback

- **Rollout:** Deploy in Wave 3 alongside `FEAT-PERM-002` and `FEAT-PERM-003`.
- **Rollback:** If Gemini API experiences upstream 503/quota issues, the platform falls back gracefully to tabular MCDA metrics with `{ fallback: true }`, completely bypassing AI narrative generation without breaking the user experience.

## Verification

- Automated unit test in `capewise-quality.regression.test.ts`:
  - `rule-engine/versioning-and-verdicts`: PASS
  - `agent/tool-policy-denial`: PASS
  - `agent/prompt-injection-resistance`: PASS
  - `agent/empty-evidence-advisory`: PASS

## Consequences and follow-up

- **Positive:** Absolute protection against statutory fatal flaw masking, zero hallucinations in legal scoring, total investor trust.
- **Follow-up:** Update `docs/features/permitwise/FEAT-PERM-002-departure-risk-engine.md` and `FEAT-PERM-003`.
