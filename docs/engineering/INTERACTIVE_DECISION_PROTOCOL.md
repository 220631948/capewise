<!--
FILE: docs/engineering/INTERACTIVE_DECISION_PROTOCOL.md
PURPOSE: Interactive requirements interview protocol, option evaluation, and approval gates for AI coding agents operating on CapeWise.
LAST-VERIFIED: 2026-10-09
CHANGE NOTES: 2026-10-09: Created per Master Task v3.0 interactive engineering governance specification.
-->

# CapeWise Interactive Decision Protocol

This protocol defines how AI coding assistants (Claude Code, Google Antigravity, OpenCode, Codex) conduct structured, high-impact requirements interviews before making consequential product, architectural, or security changes in CapeWise.

---

## 1. Objective and Core Principle

Coding agents must act as thoughtful software architects, not passive order-takers or speculative rewriters. Before modifying application architecture, data models, tenant isolation boundaries, or user journeys, agents must assess unresolved technical decisions through structured dialogue.

**The Golden Rule:** Clarify early with high-impact, actionable trade-offs; never stall routine authorized work with artificial ceremony.

---

## 2. Tool Support & Dispatch Matrix

Agents must invoke native host interactive question mechanisms when available. Always check tool availability before calling.

| Environment / Agent | Preferred Native Mechanism | Fallback Mechanism |
|---|---|---|
| **Google Antigravity / Gemini CLI** | `ask_question` tool | Markdown prompt with numbered options |
| **Claude Code** | `AskUserQuestion` tool | Conversation response with selectable choices |
| **OpenCode** | `question` tool | Standard interactive terminal prompt |
| **Codex** | Platform input modal | Standard text response |
| **Headless / CI / Automated** | Block and fail-safe to READ-ONLY plan | Exit with BLOCKED status and explanation |

**Inspect, never assume.** A tool name in this table is a hint, not evidence that the tool exists in the
current session. Check what the host actually exposes before dispatching, and when nothing is exposed,
ask the structured question directly in the conversation. Verified in this repository's current session:
`AskUserQuestion` is live (multi-question, 2–4 options, `multiSelect`, write-in "Other"). Availability for
Antigravity, OpenCode and Codex is **UNKNOWN from here** — no per-tool config is committed to this repo
(`AGENTS.md` §16), so nobody should read the table above as a promise that those tools are wired up.

---

## 3. Decision Thresholds: When to Interview

**One threshold only.** "Material" is not redefined here. This section applies the existing
`AGENTS.md` §11 Tiered Interactive Scoping ladder — Tier 0 trivial → execute; Tier 1 standard change →
state the breakdown and pause on ambiguity; Tier 2 architectural / multi-file / git / schema / security →
explicit confirmation before edits — and §18.1's "calibrate ceremony to complexity". Adding a second,
competing definition of materiality is prohibited (§19.14 duty 9): if this section and §11 ever disagree,
§11 wins.

### Mandatory Interview Triggers (Tier 2 Decisions)
Agents **MUST** pause and initiate an interactive interview for:
1. **Unresolved Requirements:** Ambiguous business logic, pricing assumptions, or missing acceptance criteria.
2. **Architecture & Stack Boundaries:** Proposing new libraries, services, state management layers, or cloud primitives.
3. **Multi-Tenancy & Authorization:** Modifying custom claims, role definitions (`super_admin`, `tenant_admin`, `standard_user`), or `firestore.rules`.
4. **Data Models & Schema:** Altering Drizzle schemas, database migrations, or persistent Firestore collections.
5. **GIS Coordinate & Computation Contracts:** Changes affecting EPSG:4326 interchange, spatial projection tolerances, or Turf algorithms.
6. **Statutory Rate Tariffs:** Changes to municipal rate factor tables or municipal valuation computation logic.
7. **Breaking API Contracts:** Changing Express route signatures, payload contracts, or response schemas.

### Pre-Approved Work (Do NOT Interview)
Agents **MUST NOT** interrupt work for:
- Tasks explicitly pre-authorized by the user prompt or approved master plan.
- Single-line fixes or localized bug remediation with a proven root cause.
- Routine typecheck, lint, or syntax corrections.
- Updating documentation to match verified code changes.
- Pre-authorized instruction discovery and DevSecOps script setup.

### The documentation exemption does not extend to instruction files

"Isolated documentation update" is exempt above. **Instruction files are executable governance, not
documentation** (`AGENTS.md` §17), so editing any of the following is Tier 2 and always requires the
pre-implementation review, even when the user has broadly authorized "documentation work":

- `AGENTS.md` and any nested `AGENTS.md`
- `CLAUDE.md`, `GEMINI.md`, `.github/copilot-instructions.md`, `.github/instructions/**`
- `.claude/rules/**`
- `.githooks/**` and `.github/workflows/**`
- `docs/engineering/**` governance and domain docs

Rationale: these files steer every future agent session, so their blast radius exceeds most application
changes, and a weakened gate here is how safety rules quietly disappear.

---

## 4. Question Quality & Option Formatting Standards

Questions must be concise, precise, and focused on consequences.

### Rules for Framing Questions
1. **Limit Choices:** Provide 2 to 4 distinct, actionable options.
2. **Always Recommend:** The first option MUST be prefixed with `(Recommended)` and carry an architectural rationale.
3. **Surface Trade-offs:** Every option must summarize trade-offs across performance, security, complexity, and maintainability.
4. **Support Custom Responses:** Never preclude write-in answers; provide a write-in path.
5. **Allow Multi-Select:** When options are orthogonal (e.g. selecting multiple quality gates), enable multi-select checkboxes.
6. **No Settled Questions:** Never ask questions already decided by approved ADRs, specifications in `docs/features/`, or `AGENTS.md` invariants.

### Standard Question Template
```markdown
### Decision: [Title of Architectural or Feature Decision]
**Context:** [1-2 sentences explaining the fork in the road and code affected]

- **Option A (Recommended):** [Clear description of recommended path]
  - *Rationale:* [Why this adheres best to CapeWise invariants]
  - *Trade-offs:* [E.g., Slightly higher initial code volume, but zero runtime overhead]
- **Option B:** [Alternative path]
  - *Rationale:* [Alternative consideration]
  - *Trade-offs:* [E.g., Simpler implementation, but introduces technical debt]
- **Option C:** [Conservative / minimal path]
  - *Rationale:* [Deferral or fallback]
  - *Trade-offs:* [Limits future flexibility]
```

---

## 5. Ten-Step Interview Lifecycle

```mermaid
flowchart TD
    S1[1. Inspect Code & Docs] --> S2[2. Identify Unresolved Ambiguities]
    S2 --> S3[3. Formulate High-Impact Questions]
    S3 --> S4[4. Dispatch Question Tool]
    S4 --> S5[5. Capture & Parse Answer]
    S5 --> S6[6. Update Spec or TDD Plan]
    S6 --> S7{New Material Ambiguity?}
    S7 -- Yes --> S8[7. Ask Targeted Follow-up]
    S8 --> S5
    S7 -- No --> S9[8. Summarize Implementation Scope]
    S9 --> S10[9. Obtain User Approval]
    S10 --> S11[10. Execute & Verify Scope]
```

1. **Inspect Code & Evidence:** Ground all questions in verified source code, existing tests, and approved ADRs. Never speculate on system state.
2. **Identify Unresolved Decisions:** Pinpoint divergences between requirements, existing code, and desired goals.
3. **Formulate High-Impact Questions:** Draft questions adhering to Section 4 formatting.
4. **Dispatch Native Question Tool:** Invoke the available tool from Section 2.
5. **Capture Answers:** Store choices and user explanations in the current plan.
6. **Update Plan / Specification:** Record the chosen approach in the task plan or relevant `docs/plans/` artifact.
7. **Evaluate Follow-ups:** Only trigger follow-up questions if the chosen path creates a new critical, consequential fork.
8. **Summarize Intended Implementation:** Present a tight, bulleted summary of files to be touched and verification tests.
9. **Obtain Authorization:** Secure final approval before executing non-trivial edits.
10. **Implement and Verify:** Deliver the approved scope autonomously. Re-interview only if unexpected breaking issues emerge during implementation.

---

## 6. Durable Decision Recording

Interview outcomes are decisions, not notes, and they land in a tracked register so a fresh clone can
audit them.

1. **Record every Tier 2 answer** in [`DECISION-RECORDS.md`](DECISION-RECORDS.md) using the next free
   `QDR-###` id, with: question, alternatives evaluated, user-selected answer, agent recommendation,
   rationale, affected requirements/tasks, date, approval state, remaining uncertainty.
2. **ID-family ownership.** `QDR-` is reserved for interview decisions. It deliberately does **not** use
   `DEC-`, whose existing rows live in
   [`docs/planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md`](../planning/11-RISK-ASSUMPTION-DECISION-REGISTER.md)
   (that file owns `RES-`, `DEC-`, `RISK-`, `ASM-`, `SRC-`, `OQ-`, `CAP-`). Read that register for the
   current occupancy instead of trusting any count quoted here — an inlined count rots the moment a row
   is added. Never renumber or reuse a family.
3. **A `QDR` row is not an ADR.** If a decision changes a long-term architectural contract, it also needs
   an ADR — in whichever of the three colliding trees owns that concern, cited by full path, never by bare
   `ADR-` number (`AGENTS.md` §19.14 duty 5; map §4.2). Drafting an ADR does not approve it.
4. **Update the plan/spec** in `docs/plans/` or the governing `FEAT-*` spec, and the traceability matrix
   when a feature changed (§19.14 duty 11).
5. **Session note** in `.ai-memory/` per §18.7 — machine-local, never a substitute for the tracked row.

An interview answer authorizes the decision it was asked about and nothing adjacent. It is not permission
to implement an unrelated backlog item, commit, push, merge or deploy.

## 7. Non-negotiable constraints during interviewing

Never present an insecure, destructive or non-compliant option as a choice, and never ask whether an
established control may be bypassed. Tenant isolation, server-side authorization, secret handling, POPIA
obligations, EPSG:4326 interchange and the §11 approval gates are not open questions — if a requirement
conflicts with them, state the conflict and propose a compliant alternative. If two failed attempts occur
on one step, stop and re-plan rather than interviewing the same fork again (§18.1).

## 8. Termination

Stop interviewing when the decision is resolvable from source, an approved ADR, an explicit requirement, or
an answer already recorded. Continue only while a consequential fork remains open. A task is complete when
its acceptance criteria and required gates pass (§18.9) — not when every question has been asked, and not
with an unrun check counted as a pass.
