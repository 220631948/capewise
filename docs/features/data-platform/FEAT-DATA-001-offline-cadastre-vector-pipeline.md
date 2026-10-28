<!--
FILE: docs/features/data-platform/FEAT-DATA-001-offline-cadastre-vector-pipeline.md
PURPOSE: Feature requirements and evidence limits for Offline Provincial Cadastre & Web Worker Hydration Engine.
LAST-VERIFIED: 2026-10-15 (portfolio reconciliation; source inspection only unless separately stated)
AUTHORITY: High (Product Feature Specification)
CHANGE NOTES: 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-28: Fixed mermaid sequenceDiagram parse error in §14 User Flow block — semicolon in message text broke the parser; replaced with comma.
-->

# FEAT-DATA-001 — Offline Provincial Cadastre & Web Worker Hydration Engine

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P2` (Field Mobility Moat & Offline Resilience Standard — Wave 3)
- **Spec Level:** LEVEL A (readiness conditional; see portfolio disposition)
- **Owner:** Principal Geospatial Data Architect / Lead Frontend Performance Specialist
- **Product Domain:** Data Platform & Infrastructure (`DATA`)
- **Source Documents:** `SRC-007`, `SRC-016`, `SRC-023`, `SRC-026`
- **Last Reviewed:** 2026-10-07

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Later offline workflow; no offline freshness promise.
- **Required boundary:** Persist dataset publisher, release/retrieval date, CRS, extent and reuse terms with each offline package. Expired snapshots must remain visibly dated and cannot count as a fresh municipal check.
- **Acceptance / adverse case:** Quota denial/eviction yields an explicit incomplete-package state; resumed partial download is not marked ready; no network cannot produce a live-source verification label.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Executive Summary
The Offline Provincial Cadastre & Web Worker Hydration Engine enables CapeWise to operate reliably in the field where cellular network connectivity is degraded or completely absent. Utilizing background Web Workers (`cadastreHydrationWorker.ts`) and browser IndexedDB storage, it hydrates a compressed Western Cape provincial cadastre dataset (`wcg_provincial_cadastre_seed.json`) in chunks without blocking the main UI thread. When an estate agent or land surveyor is conducting an on-site property inspection in low-coverage areas (e.g. Constantia wine belt, Noordhoek, Atlantic coastal paths), the app continues to resolve erf boundaries, extents, and municipal rates offline.

---

## 2. Customer Problem
Property professionals frequently evaluate parcels on-site in areas with spotty cellular data coverage. When an estate agent or developer stands in front of a plot and opens a web mapping portal that requires live network tile downloads, the map fails to render, leaving them unable to confirm property boundaries, verify erf numbers with the owner, or estimate rates. Competitor portals (Property24, CityMap) become completely useless without an active internet connection.

---

## 3. Target Users
- **Field Real Estate Brokers:** Conducting site walkthroughs with prospective buyers in suburban fringe areas.
- **Land Surveyors & Civil Engineers:** Verifying corner beacons and erf extent on-site.
- **Town Planning Site Inspectors:** Performing physical land use audits.

---

## 4. Jobs To Be Done
- **JTBD 1:** When I am on an undeveloped erf with no cellular data, I want to open CapeWise and see the property boundaries and erf number, so that I can accurately identify the stand with the client.
- **JTBD 2:** When I am on-site without internet, I want to compute estimated property rates and check base zoning, so that I can answer the buyer's questions immediately.
- **JTBD 3:** When I re-enter network coverage, I want my offline bookmarks and site notes to automatically sync to the cloud.

---

## 5. Business Value
- **Mobile Reliability Differentiator:** Positions CapeWise as the only web application in South Africa that functions seamlessly in disconnected field environments.
- **High User Loyalty:** Field agents rely on CapeWise as their dependable daily pocket utility.
- **Zero Server Tile Egress:** Significantly reduces cloud tile hosting costs by serving frequently queried cadastre vectors directly from client storage.

---

## 6. Commercial Model
- **Packaging:**
  - Standard offline caching for current suburb included across all tiers.
  - Suburb-by-suburb pre-downloading and full metropolitan offline package bundled in Professional (R850/mo) and Team (R2,450/mo) subscriptions.

---

## 7. Current CapeWise State
- **Implemented Codebase Assets:**
  - `src/services/offlineCadastreService.ts`: IndexedDB persistence service managing parcel records.
  - `src/workers/cadastreHydrationWorker.ts`: Dedicated Web Worker streaming JSON chunks into IndexedDB off the main thread.
  - `src/data/wcg_provincial_cadastre_seed.json`: Bundled seed dataset containing Western Cape cadastre attributes.
- **Current Limitations:**
  - Storage consumption can exceed 50MB if not pruned; lacks automatic Least Recently Used (LRU) eviction.
  - Delta synchronization (updating only changed parcels when online) is not yet wired.

---

## 8. Gap Analysis
1. Suburb-level offline download manager UI (`OfflineManagerModal.tsx`).
2. LRU storage quota management preventing browser storage eviction.
3. Delta synchronization protocol checking CoCT cadastre mtime timestamps.

---

## 9. In Scope
- Web Worker hydration pipeline processing GeoJSON features into IndexedDB.
- Offline spatial search querying local IndexedDB polygons via Turf.js bounding box checks.
- Visual offline indicator badge in header (`"Offline Mode — Cached Cadastre Active"`).
- Background queue storing user bookmarks and notes created offline, auto-syncing upon network reconnect.

---

## 10. Out of Scope
- Downloading 300GB of satellite aerial photography to the client phone.
- Real-time live deeds transfer queries while disconnected (requires backend API connection).

---

## 11. User Stories
- **`US-FEAT-DATA-01`**: As a field agent, I want to download the "Camps Bay & Bakoven" cadastre package over office Wi-Fi, so that my map loads instantly when I arrive on site.
- **`US-FEAT-DATA-02`**: As a user offline, I want to tap on a parcel and view its Erf number, extent, and `coctFY2025()` rates without seeing network error toasts.
- **`US-FEAT-DATA-03`**: As a user with low device storage, I want to see how much offline data is stored and clear the cache with one click.

---

## 12. Functional Requirements
- **`FR-FEAT-DATA-001`**: The system shall instantiate `cadastreHydrationWorker.ts` in a dedicated Web Worker thread.
- **`FR-FEAT-DATA-002`**: The worker shall stream parcel GeoJSON features in batches of 500 records into IndexedDB table `parcels`.
- **`FR-FEAT-DATA-003`**: In offline mode, map queries shall intercept tile requests and query local IndexedDB spatial bounds.
- **`FR-FEAT-DATA-004`**: The system shall listen to `window.addEventListener('online')` and automatically flush queued offline mutations to Firestore.
- **`FR-FEAT-DATA-005`**: The system shall enforce a strict client storage budget (max 60MB) using LRU record eviction.

---

## 13. Non-Functional Requirements
- **Main Thread Performance:** Hydration worker must consume 0% of the UI main thread; frame rates during panning must remain at 60 FPS while hydration is active.
- **Storage Efficiency:** Spatial geometry coordinates compressed via Delta-encoded integers or TopoJSON quantization.

---

## 14. User Flow

```mermaid
sequenceDiagram
    autonumber
    actor Agent as Field Estate Agent
    participant UI as Map Viewport
    participant Service as offlineCadastreService
    participant Worker as cadastreHydrationWorker
    participant IDB as IndexedDB (Local Storage)

    Note over Agent,UI: Device Loses Cellular Connectivity (Offline)
    UI->>UI: Network drops, status switches to Offline Mode
    Agent->>UI: Clicks parcel Erf 1234 on map
    UI->>Service: queryParcelOffline(lng, lat)
    Service->>IDB: Bounding box query in IndexedDB
    IDB-->>Service: Returns cached Erf 1234 record (Extent, Zoning, Valuation)
    Service->>Service: Evaluates coctFY2025 rates locally
    Service-->>UI: Returns parcel data
    UI-->>Agent: Drawer displays parcel boundary, zoning, and rates instantly
    Agent->>UI: Adds bookmark: "Client interested in Erf 1234"
    UI->>IDB: Saves mutation to offline_sync_queue
    Note over Agent,UI: Device Re-establishes Connection (Online)
    UI->>Service: Flushes offline_sync_queue to Firestore
    UI-->>Agent: Toast: "Offline changes synced successfully"
```

---

## 15. UX / Screen Requirements
- **Offline Status Indicator:**
  - Header badge switches from Green ("Online") to Amber ("Offline — Local Data Active").
- **Offline Download Manager (`OfflineManagerModal.tsx`):**
  - Storage Gauge: `34MB of 60MB Used`.
  - Regional Packages list:
    - `City Bowl & Atlantic Seaboard` (12MB) — Downloaded.
    - `Southern Suburbs` (18MB) — Downloaded.
    - `Northern Suburbs` (24MB) — [Download].
  - "Clear Cache" button.

---

## 16. Data Requirements
- Bundled seed dataset: `wcg_provincial_cadastre_seed.json` (`DATA-011`).
- IndexedDB database: `capewise_offline_db` (Version 2).

---

## 17. Domain Model

```typescript
export interface OfflineParcelRecord {
  id: string;               // Erf Key
  erfNumber: string;
  allotmentArea: string;
  extentM2: number;
  zoningCode: string;
  valuationZar: number;
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  geometry: GeoJSON.Polygon;
  lastCachedAt: number;     // epoch ms
}

export interface OfflineSyncQueueItem {
  id: string;
  collection: 'bookmarks' | 'notes' | 'drawings';
  operation: 'create' | 'update' | 'delete';
  payload: any;
  timestamp: number;
}
```

---

## 18. API Requirements
- `GET /api/cadastre/packages/:suburbCode`: Downloads gzipped binary parcel package.
- `GET /api/cadastre/manifest`: Returns dataset version and checksum for delta checks.

---

## 19. Authorization Matrix
- **`Guest` / Free:** Basic automatic in-memory caching of active viewport.
- **`standard_user` (Pro Tier):** Suburb pre-downloading and full regional offline packages.

---

## 20. Entitlement & Commercial Access
- Gated via `requireEntitlement('offline_data_manager')`.

---

## 21. Integration Requirements
- Web Worker instantiated via Vite syntax: `new Worker(new URL('@/workers/cadastreHydrationWorker.ts', import.meta.url), { type: 'module' })`.

---

## 22. GIS Requirements
- Local point-in-polygon queries executed via `@turf/boolean-point-in-polygon`.

---

## 23. AI Requirements
- AI Agent unavailable offline; displays message: *"AI assistant requires cloud connection."*

---

## 24. Loading, Empty, Error & Offline States
- **Storage Full:** If device storage is full, notifies: *"Browser storage limit reached; evicting oldest suburb to free space."*

---

## 25. Accessibility Requirements
- Offline mode change announced via `aria-live="assertive"`.

---

## 26. Security & Privacy
- Zero sensitive user data or unencrypted credentials stored in client IndexedDB.

---

## 27. Observability & Logging
- Logged upon reconnection: `{ event: 'offline_session_completed', durationMinutes, mutationsSynced }`.

---

## 28. Analytics & Funnel Metrics
- Daily offline query volume and sync queue size.

---

## 29. Acceptance Criteria

**Portfolio acceptance (required in addition to retained target cases):** Quota denial/eviction yields an explicit incomplete-package state; resumed partial download is not marked ready; no network cannot produce a live-source verification label.

- `GIVEN` an agent with network connection severed (airplane mode enabled)
- `WHEN` they search and select a pre-cached erf in Constantia
- `THEN` the parcel boundary and statutory rates render in under 100ms
- `AND` bookmarks created while offline sync to Firestore automatically when network is restored.

---

## 30. Dependencies
- Upstream: `CAP-015` (Hydration Worker), `DATA-011` (Cadastre Seed).

---

## 31. Research Questions
- None. IndexedDB and Web Worker implementation are verified in codebase.

---

## 32. Risks
- Storage eviction by iOS Safari if device storage is under pressure; mitigated by using the Persistent Storage API (`navigator.storage.persist()`).

---

## 33. Rollout Considerations
- Roll out to field brokers in Wave 3.

---

## 34. Success Metrics
- > 99% successful offline sync rate when network reconnects.

---

## 35. Definition of Ready (DoR)
- [x] All 37 sections specified.
- [x] Web Worker code verified in repository.
- [ ] Regional package download endpoints created.

---

## 36. Definition of Done (DoD)
- [ ] Offline spatial search tested in Chrome DevTools offline throttling.
- [ ] IndexedDB storage quota management verified.
- [ ] Background sync queue tested with automated simulation.

---

## 37. Traceability Matrix
- **PRD:** `PRD-FR-034`
- **TRD:** `TRD-PERF-001`
- **FLOW:** `FLOW-017`
- **UX:** `UX-038`
- **DB:** `DB-ENT-020`
- **CAP:** `CAP-015`
- **BACKLOG:** `PBI-025`
- **RESEARCH:** None

---
*End of Feature Specification FEAT-DATA-001*
