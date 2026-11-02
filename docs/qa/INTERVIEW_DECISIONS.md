# CapeWise Architecture & Quality Engineering Decisions Register

**Authority:** User Architectural Interview Loop (`ask_question` / `@grill-me`)  
**Maintained by:** Antigravity Principal QA Orchestrator  
**Last Updated:** 2026-11-02T18:00:12+02:00

---

## Decision Records

### ADR-QA-001: WebGL GPU Memory vs. Navigation State Preservation
- **Question:** How should CapeWise balance WebGL GPU memory retention vs. instant camera/filter state preservation when users switch between `/app/map` and other heavy analysis studios (e.g. `/app/planning`, `/app/parcel`)?
- **Decision:** **Hybrid Retention Strategy**
- **Approved Behavior:** Retain map instance in memory with paused WebGL render loop when navigating to adjacent studios (`/app/planning`, `/app/parcel`); fully unmount only when leaving `/app/*` scope or during low-memory conditions.
- **Affected Files:** `src/pages/app/MapPage.tsx`, `src/components/map/CoreMapViewer.tsx`, `src/layouts/AppLayout.tsx`.
- **Status:** **APPROVED & LOCKED**.

---

### ADR-QA-002: Spatial Feed Outage & Rate-Limit Resilience
- **Question:** When external third-party spatial feeds (e.g., Google Solar, OpenStreetMap Overpass, NASA FIRMS) experience rate limits or network outages, what is the approved product behavior for property dossiers?
- **Decision:** **Fail-soft with Provenance Disclosure**
- **Approved Behavior:** Display cached or synthesized environmental indicators clearly labeled as 'Stale / Unverified' with a 'Refresh from Provider' button, preventing workflow disruption while maintaining strict zero-fiction truth.
- **Affected Files:** `src/components/map/PropertySpatialContextCard.tsx`, `src/services/PropertySpatialContextService.ts`, `server.ts`.
- **Status:** **APPROVED & LOCKED**.

---

### ADR-QA-003: Multi-Tenant RBAC Boundary & Session Invalidation Consistency
- **Question:** For multi-tenant RBAC boundary changes during an active user session (e.g., role demoted from tenant_admin to standard_user, or tenant suspended), what is the desired consistency protocol?
- **Decision:** **Dynamic Revalidation with Non-Destructive State Preservation**
- **Approved Behavior:** Enforce silent token refresh on 401/403 with exponential backoff; if revoked or downgraded, transition gracefully to the restricted access landing without losing uncommitted user form state.
- **Affected Files:** `src/contexts/AuthContext.tsx`, `src/utils/apiConfig.ts`, `src/components/auth/RequireRole.tsx`.
- **Status:** **APPROVED & LOCKED**.

---

### ADR-QA-004: E2E Live Test Suite Authentication Strategy
- **Question:** For automated E2E test runs against the live deployment, how should test worker sessions authenticate to avoid Firebase Auth client-side rate limits (`TOO_MANY_ATTEMPTS_TRY_LATER`)?
- **Decision:** **Automated Playwright `storageState` Fixture**
- **Approved Behavior:** Generate and reuse authenticated browser session `storageState` per role, eliminating UI login hammering and preventing rate-limit false negatives entirely across live test suites.
- **Affected Files:** `e2e-verification/helpers/auth.ts`, `playwright.config.ts`.
- **Status:** **APPROVED & LOCKED**.

---

### ADR-QA-005: Standard User Prohibited Administrative Action UX Pattern
- **Question:** On read-only administrative summary pages accessible to standard users (such as `/app/team` and `/app/permissions`), what UX pattern should be used for prohibited mutation controls (e.g., 'Invite Member', 'Edit Role')?
- **Decision:** **In-Context Tooltip with Provenance & Clear Permission Disclosure**
- **Approved Behavior:** Render disabled action with explanatory tooltip (e.g., 'Standard users can view but not edit tenant team seats. Contact your Organization Admin to request permissions'), maintaining structural layout stability and transparent role education.
- **Affected Files:** `src/pages/TenantUsersPage.tsx`, `src/components/admin/TenantInviteManager.tsx`.
- **Status:** **APPROVED & LOCKED**.

---

### ADR-QA-006: Constrained Viewport (<768px) Responsive GIS UX & Degradation
- **Question:** For mobile and constrained-viewport GIS interactions (<768px width), what is the desired responsive UX and capability boundary for CapeWise?
- **Decision:** **Adaptive Progressive Degradation**
- **Approved Behavior:** On touch/small viewports (<768px), default to 2D vector view with a floating bottom action sheet for parcel details; prompt user before entering high-overhead 3D massing or activating multiple heavy layers.
- **Affected Files:** `src/components/map/MobileMapDrawer.tsx`, `src/pages/app/MapPage.tsx`.
- **Status:** **APPROVED & LOCKED**.

---

### ADR-QA-007: Vector Tile Client Caching & Offline Resilience
- **Question:** What vector tile caching and network retry strategy should be formalized for remote or unstable mobile networks in the Western Cape?
- **Decision:** **LRU Memory + IndexedDB Offline Tile Store**
- **Approved Behavior:** Retain up to 250 vector tile PBFs in memory with automatic LRU eviction and stale-while-revalidate against Azure / Martin tile server, backed by IndexedDB persistent caching for surveyed municipal boundaries.
- **Affected Files:** `src/utils/maplibreConfig.ts`, `src/hooks/useVectorLayer.ts`.
- **Status:** **APPROVED & LOCKED**.
