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
- **Decision:** **Adaptive bottom-sheet with progressive layer degradation**
- **Confirmed Behavior:** On viewports <768px width, collapse desktop sidebars into a swipeable bottom sheet (`MobileMapDrawer`), pause 3D massing and heavy WebGL layers by default, and prioritize instant parcel tap cards with essential cadastre attributes.
- **Affected Files:** `src/components/map/MobileMapDrawer.tsx`, `src/pages/app/MapPage.tsx`.
- **Status:** **Confirmed**.

---

### ADR-QA-007: Vector Tile Client Caching & Offline Resilience
- **Question:** What vector tile caching and network retry strategy should be formalized for remote or unstable mobile networks in the Western Cape?
- **Decision:** **IndexedDB persistent LRU cache with stale-while-revalidate**
- **Confirmed Behavior:** Store up to 50MB of recent vector tiles and GeoJSON boundaries in IndexedDB with stale-while-revalidate headers, ensuring reliable field survey access under unstable mobile connectivity with explicit data provenance labels.
- **Affected Files:** `src/utils/maplibreConfig.ts`, `src/hooks/useVectorLayer.ts`.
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

---

### ADR-QA-013: Unknown Route Catch-All Handling
- **Question:** How should CapeWise handle unknown or broken URLs (wildcard catch-all `Route path="*"`?
- **Decision:** **Render an explicit, styled 404 NotFoundPage**
- **Confirmed Behavior:** Unknown routes render an explicit, accessible `NotFoundPage` with search/navigation links back to Live Map, Data Catalog, and Home, preserving the requested path in the address bar to prevent soft-404 SEO issues and user disorientation.
- **Affected Files:** `src/App.tsx`, `src/pages/NotFoundPage.tsx`.
- **Status:** **Confirmed**.

---

### ADR-QA-014: Cadastre Truth Invariant on Unverified Erf Lookups
- **Question:** When an unverified or unknown erf ID is requested on `/app/parcel/:id`, how should CapeWise present it?
- **Decision:** **Strict fail-closed — Parcel Record Not Found**
- **Confirmed Behavior:** If an erf ID cannot be resolved against the official City of Cape Town cadastre registry, CapeWise displays an explicit "Parcel Record Not Found" error state with zero synthetic rates, valuation, or zoning attributes invented.
- **Affected Files:** `src/pages/app/ParcelDetailPage.tsx`, `src/source_connectors/cctOpenDataClient.ts`.
- **Status:** **Confirmed**.

---

### ADR-QA-015: Exploratory Visualization Guest Capability Boundary
- **Question:** What should the guest access boundary be for 3D Massing Explorer (`/app/map3d`) and Market Analytics (`/app/analytics`)?
- **Decision:** **Split boundary — 3D Explorer guest-accessible, Market Analytics locked**
- **Confirmed Behavior:**
  - `/app/map3d` is guest-accessible: its route sits outside `TenantAuthGuard` and the sidebar item is `public: true`. `Map3DPage` reads only optional workspace/profile state, so it renders safely for a guest.
  - `/app/analytics` stays behind `RequireAuth` inside `TenantAuthGuard`, and the sidebar item is `public: false` (guests see "Sign in required"). Reason: the page's only data path, `POST /api/analytics/bigquery`, is gated by `adminRequireRole(['super_admin','tenant_admin'])` (`server.ts:6080`). De-guarding the route would give guests and standard users a page whose every query returns 403 — a dead-end moved from the router into the API.
  - A superseded revision of this record briefly declared all three surfaces guest-accessible; it was reversed by direct owner instruction and must not be reinstated without a matching, separately approved change to the analytics API authorization.
- **Affected Files:** `src/App.tsx`, `src/components/layout/CollapsibleSidebar.tsx`, `server.ts` (constraint only).
- **Status:** **Confirmed** (supersedes the earlier all-guest variant of this record).

