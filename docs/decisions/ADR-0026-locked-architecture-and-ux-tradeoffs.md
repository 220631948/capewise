<!--
FILE: docs/decisions/ADR-0026-locked-architecture-and-ux-tradeoffs.md
PURPOSE: Record 10 aligned architectural, UX, spatial, and commercial decisions from calibration interview
LAST-VERIFIED: 2026-10-16
STATUS: Approved
-->

# ADR-0026: Locked Architecture and UX Tradeoffs

## Status
Approved (2026-10-16)

## Context
A deep interactive calibration interview was conducted across CapeWise engineering, geospatial, UX, and commercial dimensions to resolve open architectural tradeoffs.

## Decisions

### 1. Statutory Municipal Valuation Rates Reconciliation
- **Decision:** Rates computation in `SpatialComputationService` strictly evaluates property rates against the **current statutory fiscal year tariffs (FY2025/26)** regardless of historical parcel valuation roll cycle date (e.g. GV2018/GV2023).
- **Rationale:** Ensures statutory compliance and uniform billing projections aligned with current municipal tariff bylaws.

### 2. Offline Cadastre Architecture
- **Decision:** Static vector tiles (**PMTiles + ETag**) hosted via CDN/Azure Blob with local browser IndexedDB caching.
- **Rationale:** Minimizes server compute spikes, survives low-bandwidth connections across South Africa, and respects browser memory limits across ~800k parcels.

### 3. Public Landing Hero Spatial UX
- **Decision:** **Lazy Opt-In Canvas**. Render high-fidelity SVG preview by default; mount interactive MapLibre WebGL canvas only upon explicit user engagement or viewport scroll.
- **Rationale:** Protects mobile Core Web Vitals, eliminates unnecessary GPU burn on landing, and eliminates 2026-10-09 DEM/hillshade overhead.

### 4. Section 42 Departure Hard Blockers UX
- **Decision:** **Strict Red Warning Banner**. Immediately halt departure screener when un-waivable statutory blockers occur (e.g., Provincial Heritage Site overlay, unserviced wetland).
- **Rationale:** Prevents non-compliant submission attempts and preserves legal clarity under MPBL §35 and NHRA §34.

### 5. Report Provenance & Legal Non-Repudiation
- **Decision:** **Cryptographic SHA-256 seal** of input parcel data + CoCT snapshot date + valuation matrix version embedded as verification QR code on exported feasibility PDFs.
- **Rationale:** Satisfies banking and conveyancing compliance for tamper-evident documentation.

### 6. AI Agent Spatial Reasoning Boundaries
- **Decision:** **Deterministic Only**. AI agents are strictly forbidden from performing unassisted spatial math or hallucinating zoning bounds. Agents explain verified JSON outputs from deterministic tools (Turf.js, PostGIS, DMS 2015).
- **Rationale:** Upholds D9 provenance mandate: zero unchecked numeric valuations, zoning codes, or coordinates.

### 7. PostgreSQL Multi-Tenant Data Isolation
- **Decision:** **Row-Level Security (RLS)** in PostgreSQL/Drizzle, enforcing `tenantId` parity across all private portfolio layers.
- **Rationale:** Avoids schema-per-tenant migration complexity while maintaining strict data barrier compliance.

### 8. Heavy Spatial Rate Limiting Policy
- **Decision:** **Hard Monthly Quota Cap + HTTP 429**. When heavy spatial compute limits are hit, requests are blocked with upgrade guidance.
- **Rationale:** Protects backend server compute against denial-of-wallet and unbounded buffer calculations.

### 9. Landing Page Conversion Mechanic
- **Decision:** **Live Address / Erf Search Input** above the fold on the landing page hero.
- **Rationale:** Allows property professionals to test real value in under 10 seconds before committing to sign-up.

### 10. Feasibility Dossier Commercialization
- **Decision:** **Freemium Monthly Quota** (e.g. 3 free full dossier PDF exports per user/month, pay-as-you-go / Pro thereafter).
- **Rationale:** Drives viral professional adoption among local architects and conveyancers while protecting unit economics.

### 11. 3D Massing Departure Visualization
- **Decision:** **Split-Screen / Slider Comparison** showing 'As-Is' vs 'Proposed Scheme' building bulk.
- **Rationale:** Clear visual distinction between statutory rights and requested departure envelopes.

### 12. Network Authorization Separation
- **Decision:** **Dual-Token Pipeline**. Public vector base tiles use signed ephemeral CDN tokens; private user layers use Firebase ID tokens.
- **Rationale:** Maximizes edge cache hit ratios while securing proprietary deal room assets.

### 13. Mobile WebGIS Layout Paradigm
- **Decision:** **Bottom-Sheet Drawer**. Map canvas fills viewport; parcel details and feasibility scores slide up smoothly from the bottom.
- **Rationale:** Industry standard mobile ergonomics for map-centric applications.

### 14. Enterprise Audit Logging
- **Decision:** **HMAC Hash Chain** in append-only PostgreSQL ledger table for banking and institutional compliance.
- **Rationale:** Ensures tamper-evident audit trails that prove history has not been altered.
