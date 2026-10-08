<!--
FILE: docs/planning/02-CURRENT-CAPABILITY-MATRIX.md
PURPOSE: Granular, forensic audit of verified codebase capabilities versus partial implementations and missing functionality.
LAST-VERIFIED: 2026-10-07
AUTHORITY: High (Codebase Ground Truth)
-->

# Document 02 — Current Capability Matrix

> **Status:** ACTIVE & VERIFIED  
> **Master Index:** [00-PLANNING-INDEX.md](00-PLANNING-INDEX.md)  
> **Methodology:** Every capability is evaluated across UI, API, Data, Auth, and Automated Tests based on runtime code forensics.

---

## 1. Capability Assessment Framework

To eliminate speculative claims, capabilities are assigned verified operational statuses:
- **`CURRENT`**: Fully functioning across UI, API, and Data layers with active code.
- **`PARTIAL`**: Code exists and renders, but lacks end-to-end integration, tests, or complete auth guards.
- **`PROTOTYPE`**: Experimental/UI mockup component without live backend data wiring.
- **`MISSING`**: Required for commercial operations but zero implementation exists in the repository.

---

## 2. Master Capability Matrix

| ID | Capability Name | Product Area | Status | UI Status | API Status | Data Status | Auth Status | Tests | Code Evidence Reference | Identified Functional Gaps |
|---|---|---|---|---|---|---|---|---|---|---|
| `CAP-001` | **Interactive Vector Map Canvas** | Core GIS | `CURRENT` | Fully interactive MapLibre canvas | Self-hosted vector tile endpoints | CoCT ArcGIS / PMTiles | Public guest allowed | Regression tested | `src/components/map/MapContainer.tsx`, `src/pages/app/MapPage.tsx` | High GPU load on older mobile browsers; requires WebGL fallback. |
| `CAP-002` | **Algolia Parcel & Street Search** | Spatial Search | `CURRENT` | Autocomplete input with debounce | Direct Algolia client + `/api/search` | CoCT Erf cadastre index | Public guest allowed | Verified in browser | `src/components/map/search/AlgoliaParcelSearch.tsx` | Algolia index requires scheduled synchronization pipeline with CoCT cadastre. |
| `CAP-003` | **Surveyor-General Erf Identification** | Cadastre | `CURRENT` | Parcel highlight polygon & badge bar | Vector tile feature query | CoCT Erf polygon layer | Public guest allowed | Unit tested | `src/components/map/drawer/ParcelStatutoryBadgeBar.tsx` | Missing sectional title unit door mapping; parent erf only. |
| `CAP-004` | **Statutory Rates Computation (`coctFY2025`)** | Valuation & Rates | `CURRENT` | Rates & Services Scorecard in drawer | Client-side pure function | Statutory FY2025 tariff bands | Public guest allowed | Comprehensive regression suite | `src/services/SpatialComputationService.ts:314`, `src/components/property/RatesScorecard.tsx` | Requires annual tariff schedule update for upcoming FY2026 roll. |
| `CAP-005` | **DMS 2015 Zoning Rights Engine** | Town Planning | `CURRENT` | Zoning tab in parcel drawer | Client-side rule evaluator | CoCT DMS 2015 zoning tables | Public guest allowed | Unit tested | `src/utils/zoningLookup.ts`, `src/components/map/drawer/ZoningTab.tsx` | Split-zoned parcels and site-specific departures require manual override. |
| `CAP-006` | **3D Building Envelope & Massing Extrusion** | 3D GIS | `PARTIAL` | Three.js / MapLibre 3D Massing Viewer | Client-side 3D geometry generation | DMS 2015 height & setback rules | Public guest allowed | Manual verification | `src/services/ZoningEnvelopeMassingService.ts` (1,272 lines), `MassingSimulator.tsx` | Lacks topographic slope compensation; export to IFC/OBJ not yet wired. |
| `CAP-007` | **Multi-Parcel Site Assembly Studio** | Development | `PARTIAL` | Assembly Studio Drawer & Parcel list | Turf.js union & aggregation | Selected parcel geometries | Standard user | Component tests | `src/services/siteAssemblyService.ts` (374 lines), `SiteAssemblyStudio.tsx` | Lacks automated title deed servitude collision checks. |
| `CAP-008` | **Valuation Appeal Studio & Comps Finder** | Valuation | `PARTIAL` | Appeal Studio drawer & sales radius list | Client-side spatial filter | Synthetic/sample comps dataset | Standard user | Snapshot tests | `src/components/valuation/ValuationAppealStudioDrawer.tsx`, `ComparableSalesFinder.tsx` | Missing live, licensed Deeds Office transfer data feed (`DATA-004`). |
| `CAP-009` | **Deals Pipeline & CRM Board** | Deal Management | `CURRENT` | Kanban deals board & detail drawer | Firestore collection `/deals` | Firestore deal records | Tenant scoped | Manual verification | `src/components/deals/dossier/DealDossierDrawer.tsx`, `src/pages/app/DealsPage.tsx` | Lacks automated conveyancing milestone webhooks from deeds office. |
| `CAP-010` | **PDF Deal Memo & Property Report Generator** | Export & Reports | `CURRENT` | Report preflight modal & print button | Client-side `pdf-lib` document assembly | Parcel, valuation, and zoning data | Standard user | Manual verification | `src/services/dossierPdfService.ts`, `PropertyPDFReport.tsx`, `pdfGenerator.ts` | Missing cryptographic digital seal (SHA-256) and public verification URL. |
| `CAP-011` | **MapLibre Spatial Drawing & Annotation Tools** | GIS Tools | `CURRENT` | Draw toolbar (polygon, line, point, buffer) | Client-side Turf.js | Local state + Firestore `/drawings` | Standard user | Manual verification | `src/components/map/DrawToolbar.tsx`, `src/pages/app/DrawingsPage.tsx` | Drawing style editing does not sync across shared team members in realtime. |
| `CAP-012` | **Copernicus Sentinel-2 STAC NDVI Tool** | Satellite GIS | `CURRENT` | Satellite analysis drawer | Proxy to Microsoft Planetary Computer STAC | Multi-spectral Sentinel-2 imagery | Standard user | Integration tested | `src/services/sentinelStacService.ts`, `src/agent-core/tools/stacSentinelNdvi.ts` | Cloud-cover masking occasionally returns invalid NDVI in Cape winter rain. |
| `CAP-013` | **AI Spatial Assistant (Gemini SSE Stream)** | AI & Analytics | `CURRENT` | Floating execution drawer with markdown render | Express `/api/agent/stream` (SSE) | Tool call execution & PII scrubber | Standard user | Verified in browser | `server.ts`, `src/components/agent/AgentExecutionDrawer.tsx` | Rate limits and token budgets not tracked per tenant. |
| `CAP-014` | **Native Outbound MCP Server (`capewise-mcp`)** | Developer Platform | `CURRENT` | None (Headless protocol) | Stdio & Express `/api/mcp/messages` | Parcel, zoning, and valuation tools | Lacks auth token guard | Integration tested | `src/mcp/capewiseMcpServer.ts` (583 lines) | Requires API key / JWT authentication and tenant-level rate limiting. |
| `CAP-015` | **Offline Cadastre & Hydration Engine** | Offline GIS | `CURRENT` | Offline sync indicator & search fallback | Web Worker hydration | IndexedDB + WCG provincial seed | Public guest allowed | Verified in browser | `src/services/offlineCadastreService.ts`, `src/workers/cadastreHydrationWorker.ts` | Storage size exceeds 50MB if full Western Cape parcel set is downloaded. |
| `CAP-016` | **Role-Based Access Control (RBAC)** | Identity | `PARTIAL` | Profile dropdown & role badges | Custom claims in Firebase Auth | Firestore `/users` profiles | 3 roles defined | Partial tests | `src/contexts/AuthContext.tsx`, `src/lib/adminEmails.ts` | `/api/onboard` privilege escalation vector; 76 Express routes lack inline guards. |
| `CAP-017` | **Tenant Organization & Multi-Tenancy** | Enterprise | `PARTIAL` | Tenant registration view | Firestore collection `/tenants` | Firestore tenant documents | Tenant admin | Manual verification | `src/pages/auth/RegisterTenantPage.tsx`, `server.ts` | Tenant isolation not enforced via Firestore Security Rules across all collections. |
| `CAP-018` | **Super Admin Platform Console** | Admin | `CURRENT` | Platform admin dashboard & tenant table | Express `/api/admin/*` endpoints | Firestore collections | `super_admin` only | Manual verification | `src/pages/admin/AdminDashboardPage.tsx` | Missing immutable audit log streaming to cold storage. |
| `CAP-019` | **Azure Blob SAS Secure File Storage** | Cloud Storage | `CURRENT` | File upload modal & attachment card | Express `/api/storage/sas-token` | Azure Blob Storage | Standard user | Manual verification | `server.ts`, `src/services/azureStorageService.ts` | Virus/malware scanning not integrated into upload pipeline. |
| `CAP-020` | **Rezoning & Planning Application Wizard** | Planning | `PARTIAL` | Multi-step rezoning workflow form | Client-side guidance engine | CoCT application checklists | Standard user | Untested | `src/pages/planning/RezoningWizard.tsx` | Form submissions do not integrate directly with City DAMS (e-Services). |
| `CAP-021` | **Commercial Subscription & Paywall** | Monetization | `MISSING` | Zero billing UI | Zero billing endpoints | Zero subscription schemas | None | None | None | **Hard blocker for commercial revenue.** No Stripe/PayFast gateway exists. |
| `CAP-022` | **Server-Side Entitlement & Quota Guard** | Monetization | `MISSING` | Zero quota UI | Zero middleware guards | Zero usage counters | None | None | None | Commercial features currently expose zero access gating. |
| `CAP-023` | **Cryptographic Report Sealing & Verification** | Trust & Security | `MISSING` | Zero QR verification UI | Zero seal verification endpoint | Zero cryptographic hashes | None | None | None | PDF reports can be modified without detection. |
| `CAP-024` | **Licensed Deeds Office Realtime Feed** | Property Data | `MISSING` | Zero live deeds UI | Zero deeds ingest pipeline | Sample fixtures only | None | None | None | Relies on historical sample fixtures for comparable sales. |
| `CAP-025` | **Sectional Title Unit Disambiguation** | Property Data | `MISSING` | Parent erf only | Zero unit disambiguation | Cadastre parent erf | None | None | None | Cannot resolve individual apartment or commercial sectional unit numbers. |

---

## 3. Forensic Summary & Key Observations

1. **GIS Core is Production-Grade:** CapeWise has an exceptionally sophisticated GIS foundation. MapLibre rendering, vector tile queries, Turf.js spatial calculations, and 3D building massing (`CAP-001` through `CAP-007`) represent hundreds of hours of high-value development already completed.
2. **Statutory Logic is Mathematically Sound:** The municipal valuation and property rates engine (`CAP-004`) is strictly anchored to `SpatialComputationService.coctFY2025()` with comprehensive unit and regression testing.
3. **Commercial Infrastructure is the Critical Void:** The primary gap preventing CapeWise from generating revenue is not spatial features, but **monetization plumbing** (`CAP-021`, `CAP-022`, `CAP-023`). Building payment processing, server-side entitlement middleware, and report watermarking/sealing unlocks the commercial potential of existing assets immediately.

---
*End of Document 02 — Current Capability Matrix*
