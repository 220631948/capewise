<!--
FILE: docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md
PURPOSE: Feature requirements and evidence limits for the partially implemented outbound Model Context Protocol (MCP) property server and deferred commercial expansion.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
-->

# FEAT-DEV-001 — Outbound Model Context Protocol (MCP) Server

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P2` (Developer Platform & AI Agent Ecosystem Standard — Wave 3)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal AI Systems Architect / Senior Backend Engineer
- **Product Domain:** Developer Platform & APIs (`DEV`)
- **Source Documents:** `SRC-007`, `SRC-013`, `SRC-017`, `SRC-023`, `SRC-027` (REV-06)
- **Last Reviewed:** 2026-10-07

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Defer outbound expansion; distinct from external MCP clients.
- **Required boundary:** Preserve synthetic/demo provenance through every tool response; no SR1, R1450000 or 540m² fallback may appear as a verified parcel fact. Record actual transport and auth from source.
- **Acceptance / adverse case:** Query missing zoning/area and assert unknown rather than defaults; a synthetic comparable remains synthetic; unauthorized API key/tenant access fails; proxy allowlist is not claimed to constrain every native fetch.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
CapeWise has a partial outbound MCP transport/tool surface for external AI clients. Current factual defaults and lost synthetic provenance prevent treating its responses as verified property evidence. Source/default remediation, mounted transport/auth tests and client compatibility acceptance are gates before release. Developer subscriptions, metering and expansion remain deferred hypotheses; neither a paid service nor an external inbound MCP client is established. Legacy `coctFY2025()` output cannot certify current rates or legal correctness.

---

## 2. Customer Problem
Candidate users need structured property evidence with clear identity, source dates, coverage and missing-data handling for AI workflows. Accessibility, integration cost and willingness to pay require buyer/provider research; this specification does not establish that municipal APIs are absent or that incumbent interfaces reject AI clients. A tool must expose uncertainty so an external model can distinguish sourced facts from defaults, examples and inference.

---

## 3. Target Users
- **AI Application Developers & Startups:** Building custom real estate chatbots, valuation bots, or automated conveyancing copilots.
- **Enterprise Property Data Teams:** Integrating real-time municipal rates and zoning into internal SAP/Salesforce systems via AI assistants.
- **Power Users using Claude Desktop / Cursor:** Querying property data directly from their local IDE or desktop AI assistant while reviewing investment deals.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I am developing an AI agent in Claude or Cursor, I want to connect the `capewise-mcp` server, so that my agent can autonomously query live erf boundaries and zoning rights in response to natural language prompts.
- **JTBD 2:** When assessing a calculation returned to my AI assistant, I want its tariff/category/rebate/year/source assumptions and method exposed, so that I can identify missing or outdated inputs and obtain independent confirmation. Calling `coctFY2025()` alone establishes neither currency nor legal correctness.
- **JTBD 3:** When I manage an enterprise developer plan, I want to provision scoped API keys with rate limits and usage monitoring, so that my team can safely build on CapeWise infrastructure.

---

## 5. Business Value
- **Revenue hypothesis:** Developer subscriptions and metered queries may support a later offer; demand, support costs, data permissions and contribution are unverified.
- **User outcome hypothesis:** Source-qualified tools may reduce repeated evidence assembly if clients preserve provenance and uncertainty.
- **Operating cost:** Key management, metering, client support and dashboard/accessibility maintenance require validation; headless transport does not eliminate UI or support work.

---

## 6. Commercial Model
- **Developer Subscription (HYPOTHESIS):**
  - **Developer Tier:** `HYPOTHESIS`: **R1,500 / month**, includes 5,000 tool queries/mo, 2 active API keys, standard rate limits (60 req/min).
  - **Metered Overages:** R50 per 1,000 additional queries.
  - **Enterprise API:** Custom pricing (R6,500+/mo) with a proposed bounded query quota, dedicated webhook streaming, and 99.9% uptime SLA.

---

## 7. Current CapeWise State
`src/mcp/capewiseMcpServer.ts` and guarded server transport exist. The server search path can substitute SR1, R1450000 and area 540, and demo provenance is not consistently preserved. This is a trust defect. The inspected transport includes GET SSE and POST messages; it does not establish an inbound client for third-party MCP servers.

---

## 8. Gap Analysis

Preserve source/demo provenance and remove factual-default promotion; validate current SSE/message/API-key behavior rather than add a duplicate remote transport. Metering/key-management policies remain future scope. An external MCP client is a separate capability and not established by this outbound server.

---

## 9. In Scope
- Outbound MCP server exposing standardized tools over stdio and remote SSE HTTP transports.
- Tool schemas: `search_parcels`, `get_parcel_by_id`, `get_zoning_info`, `calculate_property_rates`, `get_comparable_sales`.
- API Key generation, rotation, and revocation in the developer dashboard.
- Per-minute rate limiting (60 req/min) and monthly query quota tracking.
- Strict PII scrubbing on all outgoing MCP tool call payloads (`scrubParcelData`).

---

## 10. Out of Scope
- Hosting external third-party LLMs on CapeWise infrastructure (the MCP server serves tools to external agents).
- Modifying or writing data back to the municipal cadastre via MCP.

---

## 11. User Stories
- **`US-FEAT-DEV-01`**: As an AI developer, I want to add `capewise-mcp` to my `claude_desktop_config.json`, so that Claude can answer questions about Cape Town zoning bylaws.
- **`US-FEAT-DEV-02`**: As an API user, I want my requests authenticated via `Authorization: Bearer <API_KEY>`, so that my usage is tracked against my developer subscription.
- **`US-FEAT-DEV-03`**: As a developer exceeding my rate limit, I want to receive `429 Too Many Requests` with a `Retry-After` header.

---

## 12. Functional Requirements

- **FR-FEAT-DEV-001:** Negotiate protocol/SDK behavior from the actual pinned implementation; the legacy 2024-11-05 label is not a current compatibility certification.
- **FR-FEAT-DEV-002:** Validate schemas, bounded inputs/results and tool privileges; preserve structured unknown/partial/error states.
- **FR-FEAT-DEV-003:** Legacy calculation output must include method/source year/assumptions; never label current property liability without current evidence.
- **FR-FEAT-DEV-004:** Minimize/scrub personal data before LLM egress and preserve original/derived/demo provenance in tool responses.
- **FR-FEAT-DEV-005:** Inspect/test existing GET SSE and POST message routes, session/key/tenant authority and rate limits; do not silently add a second transport.

---

## 13. Non-Functional Requirements
- **Latency:** Tool execution response time must be < 400ms for single parcel queries.
- **Throughput:** Must sustain 200 concurrent tool invocations without degradation.
- **Reliability:** Uptime >= 99.9% for remote MCP endpoints.

---

## 14. User Flow

```mermaid
sequenceDiagram
    autonumber
    actor Agent as External AI Agent (Claude Desktop / Cursor)
    participant Server as CapeWise MCP Server (/api/mcp)
    participant Auth as API Key Guard
    participant Engine as Spatial & Rates Engine

    Agent->>Server: GET /api/mcp/sse (Headers: Bearer cw_live_api_key)
    Server->>Auth: Validate API Key & check rate limits
    Auth-->>Server: Key valid (Tenant: ABC, Quota: 4,200/5,000)
    Server-->>Agent: SSE Connection Established (sessionId)
    Agent->>Server: POST /api/mcp/messages { tool: "get_zoning_info", erf: "1234", suburb: "Camps Bay" }
    Server->>Engine: Lookup DMS 2015 tables
    Engine-->>Server: Returns zoning: "SR1", bulk: 450m², height: 10m
    Server->>Server: PII Scrub & Provenance Tagging
    Server-->>Agent: JSON-RPC Result { content: [{ type: "text", text: "..." }] }
    Agent-->>Agent: Synthesizes natural language answer for end user
```

---

## 15. UX / Screen Requirements
- **Developer Settings View (`src/pages/settings/DeveloperSettingsPage.tsx`):**
  - API Keys table: Key Name, Prefix (`cw_live_...`), Created Date, Last Used, Revoke button.
  - "Generate New API Key" modal with copyable secret.
  - Live Usage Meter: Current billing cycle queries bar (`X of 5,000 used`).
  - Copyable configuration snippets for Claude Desktop and Cursor.

---

## 16. Data Requirements
- API Keys stored hashed (SHA-256) in Firestore `/api_keys/{keyId}`.
- Daily usage metrics logged in `/api_usage/{tenantId}_{date}`.

---

## 17. Domain Model

```typescript
export interface McpApiKeyRecord {
  id: string;
  tenantId: string;
  name: string;
  keyPrefix: string;      // e.g. "cw_live_a1b2"
  hashedSecret: string;   // SHA-256 of full key
  createdAt: string;
  lastUsedAt: string | null;
  rateLimitPerMinute: number;
  monthlyQuota: number;
  isActive: boolean;
}
```

---

## 18. API Requirements
- `GET /api/mcp/sse`: Establishes SSE transport channel.
- `POST /api/mcp/messages?sessionId=<id>`: Receives JSON-RPC messages from client.
- `GET /api/developer/keys`: Lists tenant API keys.
- `POST /api/developer/keys`: Generates new API key; returns plaintext key once.

---

## 19. Authorization Matrix
- **`Guest`:** Forbidden.
- **`standard_user` / `tenant_admin` (Developer Tier):** Up to 2 active keys; 5,000 queries/mo.
- **`super_admin`:** Unlimited keys, platform usage telemetry.

---

## 20. Entitlement & Commercial Access
- Gated via `requireEntitlement('developer_mcp_access')`.

---

## 21. Integration Requirements
- Validate each supported client/version with the implemented transport and auth mechanism before claiming compatibility; configuration examples alone do not establish acceptance.

---

## 22. GIS Requirements
- Output geometries returned in WGS84 GeoJSON format for standard mapping integration.

---

## 23. AI Requirements
- Structured tool descriptions engineered to prevent LLM hallucinations:
  - Explicit parameter types, descriptions, and enum options.
  - Strict advisory disclaimer appended to all returned tool payloads.

---

## 24. Loading, Empty, Error & Offline States
- **Error Responses:** Standard JSON-RPC error codes (`-32602 Invalid params`, `-32603 Internal error`).
- **Rate Limit Response:** `429 Too Many Requests` with JSON body `{ error: "Rate limit exceeded. Max 60 req/min." }`.

---

## 25. Accessibility Requirements
- Developer dashboard conforms to WCAG 2.1 AA keyboard standards.

---

## 26. Security & Privacy
- API keys hashed before storage; plaintext keys never recoverable from database.
- POPIA PII scrubbing enforced across all tool payloads (`RISK-001`).

---

## 27. Observability & Logging
- Metrics: `mcp.query_count`, `mcp.latency_ms`, `mcp.errors_total`, `mcp.tool_distribution`.

---

## 28. Analytics & Funnel Metrics
- Daily active developer keys and top tool invocations tracked.

---

## 29. Acceptance Criteria

Missing parcel/zoning/area/valuation yields explicit absence, never SR1/R1450000/540 as verified facts. Demo comparables remain labelled synthetic. Invalid key/cross-tenant request and unbounded tool query fail. Current transport/SDK compatibility and metering require mounted tests in a separately approved scope. An LLM correctly presenting output cannot be guaranteed by a tool latency test.

---

## 30. Dependencies
- Upstream: `PBI-001` (Route Auth Parity), `PBI-004` (Billing), `CAP-014` (MCP Engine).

---

## 31. Research Questions
- Which client/SDK/transport versions pass mounted compatibility, auth/session isolation and bounded-load checks?
- Can each tool preserve real/demo/derived provenance and return unknown values without factual defaults?
- What data reuse terms, actual provider costs and buyer demand support commercial expansion? RES-026 informs separate external-client research; it is not a pilot prerequisite.

---

## 32. Risks
- Denial-of-service from runaway LLM tool loops; mitigated by strict per-minute rate limits.

---

## 33. Rollout Considerations
- Beta program for 10 PropTech developers in Wave 3.

---

## 34. Success Metrics
- > 50,000 monthly MCP tool queries within 90 days of release.
- > 20 active paying developer organizations.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] `src/mcp/capewiseMcpServer.ts` verified in repository.
- [ ] API Key database schema defined in `05-BACKEND-SCHEMA.md`.

---

## 36. Definition of Done (DoD)
- [ ] Remote SSE transport endpoint tested with Claude Desktop.
- [ ] API key authentication and rate limiting middleware green.
- [ ] Automated integration test suite verifying all 5 tools passing.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-032`
- **TRD:** `TRD-SEC-005`
- **FLOW:** `FLOW-014`
- **UX:** None (Headless API)
- **DB:** `DB-ENT-028`
- **CAP:** `CAP-014`
- **BACKLOG:** `PBI-012`
- **RESEARCH:** RES-026 for separate external MCP evaluation; outbound client/data/commercial acceptance remains open.

---
*End of Feature Specification FEAT-DEV-001*
