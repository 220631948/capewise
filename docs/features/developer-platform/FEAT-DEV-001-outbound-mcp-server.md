<!--
FILE: docs/features/developer-platform/FEAT-DEV-001-outbound-mcp-server.md
PURPOSE: Level A Implementation-Ready Feature Specification for the Production Outbound Model Context Protocol (MCP) Property Server.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Product Feature Specification)
-->

# FEAT-DEV-001 — Production Outbound Model Context Protocol (MCP) Server

## Document Control
- **Status:** `PARTIAL` (Core tools implemented in `src/mcp/capewiseMcpServer.ts`; API key auth and remote SSE transport required)
- **Priority:** `P2` (Developer Platform & AI Agent Ecosystem Standard — Wave 3)
- **Spec Level:** LEVEL A (Implementation-Ready)
- **Owner:** Principal AI Systems Architect / Senior Backend Engineer
- **Product Domain:** Developer Platform & APIs (`DEV`)
- **Source Documents:** `SRC-007`, `SRC-013`, `SRC-017`, `SRC-023`, `SRC-027` (REV-06)
- **Last Reviewed:** 2026-10-07

---

## 1. Executive Summary
The Production Outbound Model Context Protocol (MCP) Server (`capewise-mcp`) positions CapeWise as the premier programmatic spatial data provider for external artificial intelligence agents. By implementing the open Model Context Protocol standard developed by Anthropic, it enables AI developer tools (Claude Desktop, Cursor, OpenAI Agents, LangChain) to query official City of Cape Town cadastral erf boundaries, DMS 2015 town planning zoning rights, and canonical `coctFY2025()` municipal rates. Monetized via developer subscriptions (R1,500/month) with metered API query limits, it establishes an enduring developer moat across Africa's PropTech landscape.

---

## 2. Customer Problem
Software developers, proptech founders, and enterprise real estate teams building custom AI workflows or automated property intelligence bots cannot access reliable, structured spatial property data for Cape Town. Existing municipal portals offer no machine-readable APIs, while incumbent deeds aggregators (Lightstone) provide legacy SOAP/XML interfaces locked behind prohibitive enterprise contracts that reject modern AI agent tool-calling patterns. External LLM agents hallucinate property rates, zoning bylaws, and erf boundaries when answering urban property queries.

---

## 3. Target Users
- **AI Application Developers & Startups:** Building custom real estate chatbots, valuation bots, or automated conveyancing copilots.
- **Enterprise Property Data Teams:** Integrating real-time municipal rates and zoning into internal SAP/Salesforce systems via AI assistants.
- **Power Users using Claude Desktop / Cursor:** Querying property data directly from their local IDE or desktop AI assistant while reviewing investment deals.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I am developing an AI agent in Claude or Cursor, I want to connect the `capewise-mcp` server, so that my agent can autonomously query live erf boundaries and zoning rights in response to natural language prompts.
- **JTBD 2:** When my AI assistant recommends an investment property, I want it to invoke canonical `coctFY2025()` rates math, so that financial pro-forma estimates are legally and mathematically sound.
- **JTBD 3:** When I manage an enterprise developer plan, I want to provision scoped API keys with rate limits and usage monitoring, so that my team can safely build on CapeWise infrastructure.

---

## 5. Business Value
- **Developer ARR Stream:** Generates high-margin recurring SaaS revenue from developer licenses (R1,500/mo) and metered usage overages (R50 per 1,000 queries).
- **Ecosystem Standard:** Solidifies CapeWise as the definitive spatial intelligence layer for autonomous AI agents operating in South Africa.
- **Zero UI Maintenance:** High customer lifetime value with zero frontend UI overhead or design churn.

---

## 6. Commercial Model
- **Developer Subscription (HYPOTHESIS):**
  - **Developer Tier:** `HYPOTHESIS`: **R1,500 / month**, includes 5,000 tool queries/mo, 2 active API keys, standard rate limits (60 req/min).
  - **Metered Overages:** R50 per 1,000 additional queries.
  - **Enterprise API:** Custom pricing (R6,500+/mo) with unlimited queries, dedicated webhook streaming, and 99.9% uptime SLA.

---

## 7. Current CapeWise State
- **Implemented Codebase Assets:**
  - `src/mcp/capewiseMcpServer.ts` (583 lines): Mature native implementation using `@modelcontextprotocol/sdk`.
  - Tools Implemented:
    - `search_parcels`: Queries erf numbers by suburb and text search.
    - `get_parcel_by_id`: Retrieves parcel boundaries, extent, and allotment area.
    - `get_zoning_info`: Evaluates DMS 2015 zoning rights, permissible bulk, and setbacks.
    - `calculate_property_rates`: Computes canonical `coctFY2025()` monthly rates and rebates.
    - `get_comparable_sales`: Retrieves spatial comparable sales within radius.
- **Current Limitations:**
  - Operates primarily via stdio transport; lacks production-hardened Server-Sent Events (SSE) remote HTTP transport.
  - Lacks tenant-scoped API key authentication and rate limiting (`ENAB-013`).

---

## 8. Gap Analysis
1. Remote HTTP/SSE transport endpoint in Express (`POST /api/mcp/messages` with auth guard).
2. API Key management dashboard in user settings (`/app/settings/api-keys`).
3. Rate limiting and usage metering middleware (`ENAB-005`, `ENAB-013`).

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
- **`FR-FEAT-DEV-001`**: The server shall implement the MCP 2024-11-05 protocol specification via `@modelcontextprotocol/sdk`.
- **`FR-FEAT-DEV-002`**: The server shall expose tool schemas with strict JSON Schema parameter validation for all inputs.
- **`FR-FEAT-DEV-003`**: The server shall enforce `coctFY2025()` for all rates calculations returned to LLMs.
- **`FR-FEAT-DEV-004`**: The server shall scrub all natural person title deed owner names from tool responses to comply with POPIA (`RISK-001`).
- **`FR-FEAT-DEV-005`**: The server shall expose `GET /api/mcp/sse` and `POST /api/mcp/messages` supporting remote SSE connections.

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
- Fully compatible with Anthropic Claude Desktop (`claude_desktop_config.json`) and Cursor Composer.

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
- `GIVEN` a developer with an active API key configuring Claude Desktop
- `WHEN` Claude invokes `calculate_property_rates` for Erf 1234
- `THEN` the MCP server returns the canonical `coctFY2025()` breakdown in < 350ms
- `AND` Claude correctly presents the monthly rates to the user without hallucination.

---

## 30. Dependencies
- Upstream: `PBI-001` (Route Auth Parity), `PBI-004` (Billing), `CAP-014` (MCP Engine).

---

## 31. Research Questions
- None. Protocol standard is verified and implemented in `capewiseMcpServer.ts`.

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
- **RESEARCH:** None

---
*End of Feature Specification FEAT-DEV-001*
