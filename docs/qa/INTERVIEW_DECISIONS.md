<!--
FILE: docs/qa/INTERVIEW_DECISIONS.md
PURPOSE: Record user-confirmed architecture and UX decisions from the CapeWise QA interview.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Reconciled earlier unverified QA entries with explicit answers from the current user interview; unanswered proposals remain proposed.
-->

# CapeWise Architecture & Quality Engineering Decisions Register

**Authority:** User Architectural Interview Loop (`ask_question` / `@grill-me`)  
**Maintained by:** Antigravity Principal QA Orchestrator  
**Last Updated:** 2026-11-02  

---

## Decision Records

### ADR-QA-001: WebGL GPU Memory vs. Navigation State Preservation
- **Question:** How should CapeWise balance WebGL GPU memory retention vs. instant camera/filter state preservation when users switch between `/app/map` and other heavy analysis studios (e.g. `/app/planning`, `/app/parcel`)?
- **Decision:** **Retained map with paused render loop; pressure-based unmount fallback**
- **Confirmed Behavior:** Keep the map mounted and pause rendering when navigating to adjacent studios. Unmount only under measured memory pressure and restore camera/filter state when returning.
- **Affected Files:** `src/pages/app/MapPage.tsx`, `src/components/map/CoreMapViewer.tsx`, `src/layouts/AppLayout.tsx`.
- **Status:** **Confirmed**.

---

### ADR-QA-002: Spatial Feed Outage & Rate-Limit Resilience
- **Question:** When external third-party spatial feeds (e.g., Google Solar, OpenStreetMap Overpass, NASA FIRMS) experience rate limits or network outages, what is the approved product behavior for property dossiers?
- **Decision:** **Fail-soft with cached-value provenance**
- **Confirmed Behavior:** Show cached provider values only when prominently labeled stale/unverified and accompanied by an explicit refresh action. This does not authorize synthetic indicators to be presented as observed data.
- **Affected Files:** `src/components/map/PropertySpatialContextCard.tsx`, `src/services/PropertySpatialContextService.ts`, `server.ts`.
- **Status:** **Confirmed**.

---

### ADR-QA-003: Multi-Tenant RBAC Boundary & Session Invalidation Consistency
- **Question:** For multi-tenant RBAC boundary changes during an active user session (e.g., role demoted from tenant_admin to standard_user, or tenant suspended), what is the desired consistency protocol?
- **Decision:** **Immediate protected-action block with draft preservation**
- **Confirmed Behavior:** When role or tenant access is revoked, block protected actions immediately, preserve the draft locally, and clear tenant data. Silent token refresh is not the confirmed behavior for this scenario.
- **Affected Files:** `src/contexts/AuthContext.tsx`, `src/utils/apiConfig.ts`, `src/components/auth/RequireRole.tsx`.
- **Status:** **Confirmed**.

---

### ADR-QA-004: E2E Live Test Suite Authentication Strategy
- **Question:** For automated E2E test runs against the live deployment, how should test worker sessions authenticate to avoid Firebase Auth client-side rate limits (`TOO_MANY_ATTEMPTS_TRY_LATER`)?
- **Decision:** **One real UI sign-in per role, then isolated session reuse**
- **Confirmed Behavior:** Exercise the real UI sign-in once per role, then reuse that role's isolated browser session state across route tests to limit repeated auth attempts.
- **Affected Files:** `e2e-verification/helpers/auth.ts`, `playwright.config.ts`.
- **Status:** **Confirmed**.

---

### ADR-QA-005: Standard User Prohibited Administrative Action UX Pattern
- **Question:** On read-only administrative summary pages accessible to standard users (such as `/app/team` and `/app/permissions`), what UX pattern should be used for prohibited mutation controls (e.g., 'Invite Member', 'Edit Role')?
- **Decision:** **Read-only view with explained disabled mutations**
- **Confirmed Behavior:** Standard users may view `/app/team` and `/app/permissions`; mutation controls should be disabled and their restriction explained.
- **Affected Files:** `src/pages/TenantUsersPage.tsx`, `src/components/admin/TenantInviteManager.tsx`.
- **Status:** **Confirmed**.

---

### ADR-QA-006: Constrained Viewport (<768px) Responsive GIS UX & Degradation
- **Question:** For mobile and constrained-viewport GIS interactions (<768px width), what is the desired responsive UX and capability boundary for CapeWise?
- **Decision:** **Proposed: adaptive progressive degradation**
- **Proposed Behavior:** The 2D default, bottom-sheet parcel details, and confirmation before high-overhead 3D or multiple heavy layers have not been confirmed by the user. The user separately confirmed that mobile landing map/data value should appear higher in the first viewport.
- **Affected Files:** `src/components/map/MobileMapDrawer.tsx`, `src/pages/app/MapPage.tsx`.
- **Status:** **Proposed — needs user decision**.

---

### ADR-QA-007: Vector Tile Client Caching & Offline Resilience
- **Question:** What vector tile caching and network retry strategy should be formalized for remote or unstable mobile networks in the Western Cape?
- **Decision:** **Proposed: LRU memory + IndexedDB offline tile store**
- **Proposed Behavior:** The tile count, IndexedDB persistence, and stale-while-revalidate policy have not been confirmed by the user; profile existing behavior and document licensing/freshness before proposing implementation.
- **Affected Files:** `src/utils/maplibreConfig.ts`, `src/hooks/useVectorLayer.ts`.
- **Status:** **Proposed — needs evidence and user decision**.

---

### ADR-QA-008: Public and App Route Indexing Boundary
- **Question:** Should the guest-capable `/app/map` route be indexed?
- **Decision:** Keep all `/app/*` surfaces, including `/app/map`, `noindex`; index public landing, source, and verification pages.
- **Confirmed Behavior:** The map is an interactive workspace surface even when a guest can open it. Verify rendered metadata rather than relying on `robots.txt` alone.
- **Status:** **Confirmed**.

---

### ADR-QA-009: LCP Sign-off Budget
- **Question:** Which LCP measurement determines acceptance across public and authenticated routes?
- **Decision:** Field p75 LCP at or below 2.5 seconds across routes.
- **Confirmed Behavior:** Lighthouse lab results diagnose problems but do not determine sign-off.
- **Status:** **Confirmed**.

---

### ADR-QA-010: Mobile Landing First Viewport
- **Question:** Should the editorial space above the mobile landing hero remain?
- **Decision:** Move the map/data value higher in the first viewport.
- **Confirmed Behavior:** Retain the established visual direction while reducing the gap and showing the map/data value earlier.
- **Status:** **Confirmed**.

---

### ADR-QA-008: Public and App Route Indexing Boundary
- **Question:** Should the guest-capable `/app/map` route be indexed?
- **Decision:** Keep all `/app/*` surfaces, including `/app/map`, `noindex`; index public landing, source, and verification pages.
- **Confirmed Behavior:** The map is an interactive workspace surface even when a guest can open it. Verify rendered metadata rather than relying on `robots.txt` alone.
- **Status:** **Confirmed**.

---

### ADR-QA-009: LCP Sign-off Budget
- **Question:** Which LCP measurement determines acceptance across public and authenticated routes?
- **Decision:** Field p75 LCP at or below 2.5 seconds across routes.
- **Confirmed Behavior:** Lighthouse lab results diagnose problems but do not determine sign-off.
- **Status:** **Confirmed**.

---

### ADR-QA-010: Mobile Landing First Viewport
- **Question:** Should the editorial space above the mobile landing hero remain?
- **Decision:** Move the map/data value higher in the first viewport.
- **Confirmed Behavior:** Retain the established visual direction while reducing the gap and showing the map/data value earlier.
- **Status:** **Confirmed**.
