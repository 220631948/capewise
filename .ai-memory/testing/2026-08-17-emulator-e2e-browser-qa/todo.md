# Task List: CapeWise Full Emulator-First E2E & Browser QA

- [ ] **Phase 1: Environment Discovery & Baseline Audit**
  - [ ] Inspect Firebase emulator status (ports: Auth 9099, Firestore 8080, Functions 5001, Storage 9199, UI 4000, AppHosting 5002)
  - [ ] Inspect Dev Server status (port 3000 / tsx server.ts)
  - [ ] Verify seeded test identities in emulator (`super_admin`, `tenant_admin`, `standard_user`)
  - [ ] Verify local database / Firestore collections and seed dataset availability

- [ ] **Phase 2: Services Startup & Health Verification**
  - [ ] Ensure Firebase Emulator Suite is active
  - [ ] Execute / verify seed script execution against emulator
  - [ ] Ensure full-stack application dev server is healthy and responding

- [ ] **Phase 3: Automated Browser QA Loop (Chrome DevTools / Playwright MCP)**
  - [ ] **Public Routes**: `/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`
  - [ ] **Auth Emulator Sign-in & Session Flow**:
    - [ ] Sign in as `standard_user` (`user@companya.com`)
    - [ ] Verify profile, tenant affiliation, redirect to `/app`
  - [ ] **Standard User Workflows & GIS Controls**:
    - [ ] `/app/map`: Verify MapLibre rendering, layer toggles, parcel inspection popup, drawing tools, spatial buffer
    - [ ] `/app/map3d`: Verify 3D viewport and Deck.gl integration
    - [ ] `/app/projects`, `/app/tasks`, `/app/drawings`, `/app/bookmarks`, `/app/watchlists`, `/app/deals`, `/app/analytics`, `/app/compare`
  - [ ] **Tenant Admin Workflows**:
    - [ ] Sign in as `tenant_admin` (`admin@companya.com`)
    - [ ] Test `/app/tenant-dashboard`, `/app/team`, invite workflow, role permissions, tenant settings
  - [ ] **Super Admin Workflows**:
    - [ ] Sign in as `super_admin` (`fdavids0214@gmail.com`)
    - [ ] Test `/app/admin-dashboard`, `/app/admin-tenants`, `/app/admin-users`, `/app/admin-roles`, `/app/admin-impersonation-logs`
  - [ ] **Tenant Isolation Validation**:
    - [ ] Verify Tenant A user cannot read or access Tenant B resources

- [ ] **Phase 4: Persistence, Console & Network Diagnostic Audits**
  - [ ] Verify Firestore document mutations for created projects/drawings/tasks
  - [ ] Audit browser console logs for uncaught exceptions, WebGL/MapLibre warnings, React runtime errors
  - [ ] Audit network logs for 4xx/5xx or failed API proxy endpoints

- [ ] **Phase 5: Documentation & Final Verification Report**
  - [ ] Update `CLAUDE.md`, `AGENTS.md`, and changelog as needed
  - [ ] Generate comprehensive QA and verification report with actionable evidence
