<!--
FILE: docs/product/decisions/ADR-0004-ai-evidence-contract.md
PURPOSE: Product architecture decision record (cite by full path; IDs collide across sequences).
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

---
id: ADR-0004
title: AI Evidence Grounding and Citation Contract
status: ACCEPTED
date: 2026-09-22
decision_owner: Lead AI Architect & Urban Intelligence Lead
technical_owner: Fullstack Engineering Team
scope:
  - Generative AI
  - Spatial Agent Core
  - PII Scrubbing
  - Statutory Compliance
related_features:
  - CW-AIX-001
  - CW-AIX-002
  - CW-AIX-003
  - CW-PAR-004
related_workflows:
  - WF-AIX-001
  - WF-EXP-001
supersedes: null
superseded_by: null
review_due: null
---

# ADR-0004: AI Evidence Grounding and Citation Contract

## 1. Decision Summary

Adopt an authoritative, multi-tier evidence grounding and citation contract for all Generative AI outputs within CapeWise. Every AI-generated statement must link to verifiable statutory records (CoCT ArcGIS, FY2025 General Valuation roll, DMS 2015 Scheme rules, or OpenStreetMap), strictly label inferred calculations as illustrative, enforce automated PII redaction before payload dispatch, and refuse speculative valuations.

## 2. Status

`ACCEPTED` (Implemented across `server.ts`, `src/agent-core/`, and `src/services/geminiService.ts`).

## 3. Context

Property intelligence and urban spatial planning in South Africa carry strict legal, statutory, and financial liabilities. Unsubstantiated AI claims regarding property market value, permitted bulk rights, or zoning compliance pose severe legal exposure to users and the platform.

Prior to standardization:
1. LLM responses could hallucinate municipal rates factors or speculate on unverified property valuations.
2. Raw parcel payloads risked leaking private individual ownership records (POPIA violation).
3. AI responses lacked formal distinction between Tier 0 (locally computed Turf.js geometry), Tier 1 (authoritative municipal/OSM records), and Tier 2 (probabilistic AI synthesis).

## 4. Decision Drivers

- **P0 Trust Rule**: Never emit unverified property valuations; ground calculations strictly in `coctFY2025()`.
- **POPIA & Privacy Compliance**: Zero individual PII (names, phone numbers, ID numbers) sent to external LLM providers.
- **Statutory Boundary Adherence**: AI must refuse to declare municipal planning applications "approved" or "legally permitted" without statutory certificates.
- **Traceability**: Every agent response must carry verifiable evidence badges and step-by-step audit trails.

## 5. Constraints and Invariants

- Server-side Gemini calls use official `@google/genai` with `GEMINI_API_KEY` stored strictly in server container environment.
- Client-side AI features route through `/api/gemini` proxy or on-device Firebase AI Logic (`src/lib/firebaseAi.ts`).
- Coordinates adhere strictly to EPSG:4326 `[longitude, latitude]`; `[0,0]` Null-Island coordinates are rejected.
- Responses must adhere to JSON schema or strict Markdown format with statutory disclaimers.

## 6. Considered Options

### Option A: Free-form Prompting with Client-Side Sanitization
- *Pros*: Low development overhead; fast iteration.
- *Cons*: High hallucination risk; potential PII leakage; lack of structured citation data.

### Option B: Multi-Tier Evidence DAG with Server-Side Guardrails (Selected)
- *Pros*: Complete auditability; automated PII redaction via `geminiService.scrubParcelData`; explicit evidence badges; deterministic fallbacks when API keys are absent.
- *Cons*: Requires rigid validation and schema maintenance.

## 7. Decision

Adopt Option B. CapeWise enforces:
1. **Evidence Tiers**:
   - **Tier 0**: Client/server deterministic Turf.js spatial computations (exact areas, buffers, intersections).
   - **Tier 1**: Authoritative open municipal data (CoCT ArcGIS REST services, FY2025 General Valuation rates).
   - **Tier 2**: AI-synthesized spatial insights, clearly labeled with `"AI-generated insight based on available data."`
2. **PII Scrubbing**:
   - Compulsory execution of `scrubParcelData()` removing `ownerName`, `ownerCategory`, `identityNumber`, and phone contacts prior to prompt serialization.
3. **Advisory Language Mandate**:
   - AI instructions forbid phrases like "Approved", "Compliant", "Safe to proceed", or "Legally allowed". Output must state necessary municipal verification steps (e.g., MPBL Section 137 Zoning Certificate, DAMS portal).

## 8. Consequences

### Positive
- Robust protection against statutory liability and POPIA non-compliance.
- High user trust from clear source citations and evidence badges.
- Seamless fallback to deterministic calculations if the Gemini proxy returns quota exhaustion (`429`) or service outage (`503`).

### Negative
- Output flexibility is bounded by rigid prompt instructions and validation schemas.

## 9. Verification Plan

- Unit tests verifying `scrubParcelData` removes all owner identifiers.
- Integration test for `/api/agent/run` confirming evidence citations are present.
- Regression tests asserting `coctFY2025()` is used for all municipal rates calculations.
