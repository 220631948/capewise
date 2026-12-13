<!--
FILE: docs/specifications/03-APP-FLOW.md
PURPOSE: The movement layer of the CapeWise specification spine — how actors actually enter,
  navigate, transact, fail and recover inside the application, modelled as named flows.
LAST-VERIFIED: 2026-11-14 (FLOW-013 audit-write error path re-verified against the working tree; sign-in return and recovery-focus scope 2026-10-17; full census 2026-10-08 against src/App.tsx, src/main.tsx, src/layouts/{AppLayout,PublicLayout}.tsx,
  src/components/{RequireAuth,TenantSwitcher}.tsx, src/components/auth/*, src/components/layout/*,
  src/components/map/rail/LeftDiscoveryRail.tsx, src/contexts/{AuthContext,useProfile,ConnectionHealthContext,
  ImpersonationContext}.tsx, src/hooks/*, src/pages/**, firestore.rules, server.ts, firebase.json — otherwise unchanged)
CHANGE NOTES:
  - 2026-11-14 (FLOW-013 only, source-verified): the impersonation audit path now POSTs to `/api/admin/audit-log`; it no longer writes Firestore from the browser, failures throw client-side and return HTTP 500 server-side, and actor/IP/role are stamped server-side. Other flows and the historical census remain unchanged.
  - 2026-10-17 (scoped browser QA): sign-in return navigation now retains internal pathname,
    query, and hash; password-recovery dismissal restores its opening button's focus.
    FLOW-011's project-page fixture finding is superseded by the scoped amendment below.
    Other census findings and verification dates remain the historical baseline below.
  - 2026-10-13 (PBI-014 only, QDR-025): appended a scoped FLOW-008 amendment; original census preserved. Policies QDR-020..024 are approved, architecture ADR-005 remains Proposed, runtime proof NOT RUN.
  - 2026-10-08 (Task #6 factual re-derivation only — no flow, requirement or design decision changed):
    `MapPage.tsx` line count corrected 7,183 → **7,210** in §5 (route table) and §6 (Mermaid node);
    FACT `wc -l src/pages/app/MapPage.tsx`, identical at HEAD.
  - 2026-10-08 §5 orphaned map-composition modules corrected 1,014 → **1,214** lines
    (`MapCanvasZone` 339 + `MapSearchZone` 167 + `MapStatusZone` 310 + `MapToolsZone` 398;
    `wc -l src/pages/app/map/*.tsx`). The "unmounted" finding itself is re-confirmed by
    `MapPage.tsx:281-283`.
  - 2026-10-08 re-verified as already correct and left unchanged: `@mapbox/mapbox-gl-draw` 1.5.2
    (`package.json:31`); the EPSG:4326 `[lng, lat]` + Null-Island + `<50 000 m` radius guards and
    `steps: 64` (`spatialAnalysisBus.ts:129,351,397`); `useParametricBuffer` 500 m default
    (`src/hooks/useParametricBuffer.ts:73`); `validateGeometry` at `SpatialComputationService.ts:404`;
    `toEPSG3857` latitude clamp ±85.0511 (`:379-380`); the `coctFY2025()` 0.0063/0.0126 pair and
    `DMS_ZONING_DATABASE` **20** zones (`ZoningEnvelopeMassingService.ts:188-678`); the `'SR1'`
    fabricated-default defect (`src/services/planning/PlanningScreeningService.ts:128-130`);
    10 `CRITICAL_UTILITY_POIS` (`MapPage.tsx:457-468`); agent registry **15** tools + **6** MCP tools
    (`src/mcp/capewiseMcpServer.ts:114,238,315,387,472,523`, `MAX_STEPS = 8` at
    `src/agent-core/governor/BudgetGovernor.ts:28`); `/api/planning` 15 routes, 0 guarded; and
    `App.tsx:223` for the `/app/map` route.
  - Minor citation drift noted, NOT rewritten (±1 line, outside the assigned claim families, and
    `MapPage.tsx` is a merge-conflict hotspot another agent may be touching): `calculateLiveMeasurement`
    is at `MapPage.tsx:1005`, not `:1006`; `CRITICAL_UTILITY_POIS` opens at `:457`, not `:458`.
  - First version. Owns FLOW-001..FLOW-020.
  - Every flow is described as built today, including the dead ends; target behaviour is labelled PROPOSED.
  - Route inventory derived by reading App.tsx route elements, not from any existing route doc.
-->

# Capewise Application Flow Specification

## Document Control

| Field | Value |
|---|---|
| Status | Draft. Current behaviour is cited to `file:line`; every recommendation is labelled PROPOSED |
| Version | 0.1 |
| Audience | Frontend engineers implementing screens, QA deriving test cases, designers, the product owner, coding agents |
| Last updated | 2026-10-07 (Africa/Johannesburg) |
| Related documents | [01 PRD](./01-PRODUCT-REQUIREMENTS.md) · [02 Technical Requirements](./02-TECHNICAL-REQUIREMENTS.md) · [04 Design Brief](./04-DESIGN-BRIEF.md) · [05 Backend Schema](./05-BACKEND-SCHEMA.md) · [06 Implementation Plan](./06-IMPLEMENTATION-PLAN.md) |
| Conventions | Actor codes **G**uest / **AU** standard_user / **TA** tenant_admin / **SA** super_admin / **XA** external agent. Status tags per [01 §Document Control](./01-PRODUCT-REQUIREMENTS.md). Entity IDs (`DB-ENT-*`) are defined in [05](./05-BACKEND-SCHEMA.md); technical IDs (`TRD-*`) in [02](./02-TECHNICAL-REQUIREMENTS.md); screen-level design detail in [04](./04-DESIGN-BRIEF.md). |

**Scope note.** This document describes *movement*: entry, transitions, decisions, validation,
state, failure and recovery. It does not restate why a feature exists ([01](./01-PRODUCT-REQUIREMENTS.md))
or how the server implements it ([02](./02-TECHNICAL-REQUIREMENTS.md)). Where a flow is broken today,
the breakage is described in the flow rather than hidden in a "future work" section, because a QA
engineer or agent needs to know what actually happens.

## 1. Purpose

CapeWise is one React SPA with two shells (public and authenticated) served by Firebase Hosting,
talking to one Express API on Azure App Service plus Firestore directly from the browser. Four
things make a flow document necessary rather than decorative:

1. **The route tree is large and unevenly guarded.** 59 `<Route>` elements mount 45 distinct screens
   (`src/App.tsx:204-300`); only one screen (`/app/map`) deliberately skips both auth guards, and
   no admin screen has a *route-level* role guard. Behaviour therefore depends on which guard a
   route sits inside, not on its path.
2. **Navigation has three independent sources.** The sidebar (`CollapsibleSidebar.tsx`), the map
   discovery rail (`LeftDiscoveryRail.tsx`) and per-page `navigate()` calls each carry their own
   destination lists. They disagree — one of them links to a route that does not exist.
3. **Client-side gates are advisory.** Firestore rules and the server's `requireAuth` middleware are
   the real barriers ([02 §14](./02-TECHNICAL-REQUIREMENTS.md)). Several screens look like they
   enforce roles but do not, so "who can reach this screen" must be answered twice: what the UI
   permits, and what the data layer allows.
4. **The primary loop is spatial, not form-based.** The core journey ends in geometry, a valuation
   figure and a provenance statement, and it degrades silently when upstream data is missing
   (see the parcel-resolution ladder, §9 FLOW-005).

This document is the source of the `FLOW-nnn` identifiers used by
[01 §25](./01-PRODUCT-REQUIREMENTS.md), [05 §24](./05-BACKEND-SCHEMA.md)
and [06 §22](./06-IMPLEMENTATION-PLAN.md).

## 2. Actors

| Code | Actor | Established by | Reaches |
|---|---|---|---|
| **G** | Guest — no Firebase session | `App.tsx:223` mounts `/app/map` with neither guard | `/`, `/sign-in`, `/sign-up`, `/register-tenant`, `/sources`, `/sources/:id`, `/app/map` |
| **AU** | `standard_user` claim, tenant-bound | `firestore.rules:82-126`, `src/contexts/useProfile.ts:181-184` | Every `/app/*` route that tenancy permits |
| **TA** | `tenant_admin` claim | same | AU set + `/app/team*`, `/app/roles*`, `/app/permissions`, `/app/settings`, `/app/tenant-dashboard` |
| **SA** | `super_admin` claim | same | All of the above + `/app/admin-*`, `/app/workspaces` |
| **XA** | External MCP/agent client | `src/mcp/`, `server.ts` `/api/mcp/*` | Tool surface only, no UI |
| **SYS** | The app itself: token refresh, health polling, persistence debounce, offline queue | `AuthContext.tsx:158-172`, `ConnectionHealthContext.tsx:55-101`, `useMapSessionPersistence.ts` | Background transitions in every flow |

Two role vocabularies exist in the client and they are **not** interchangeable. Claims use
`super_admin | tenant_admin | standard_user` (`src/lib/firebase.ts:210`, `firestore.rules:89,113`).
Several tenant-admin screens compare against `owner | admin | viewer | superadmin` instead
(`TenantAddUserPage.tsx:73`, `TenantUserRolePage.tsx:97`, `TenantRoleEditPage.tsx:136`,
`TenantUsersPage.tsx:136`). Consequences are recorded inside FLOW-012 rather than as a general
warning, because they are only visible at the step level.

## 3. Entry Points

Only entry points that exist in code are listed.

| # | Entry point | Mechanism | Landing state | Evidence |
|---|---|---|---|---|
| E-1 | Public landing | Any host root `/` | `LandingPage` (the only eagerly imported screen) | `App.tsx:69,207` |
| E-2 | Direct URL to any route | Client-side routing after SPA fallback | That route, subject to its guards | `firebase.json` rewrites `** → /index.html` |
| E-3 | Sign-in / sign-up | `/sign-in`, `/sign-up` | Form; on success `Navigate` to `state.from` | `RequireAuth.tsx:87-91`, `SignInPage.tsx:120` |
| E-4 | URL aliases | `/login`, `/signin`, `/signup`, `/admin-*` (5) | `<Navigate>` redirects | `App.tsx:209,211,292-296` |
| E-5 | Public org self-provisioning | `/register-tenant` → `POST /api/register-tenant` | Claims minted, custom-token sign-in | `RegisterTenantPage.tsx:80`, `server.ts:5825` |
| E-6 | Invite code (Express path) | `/auth/onboard` → `POST /api/invite/validate` | Tenant attached, claims rewritten | `OnboardPage.tsx:350-402`, `server.ts:7086` |
| E-7 | Invite code (Callable path) | `InviteTokenField` → `validateInviteCode` | Profile updated, claims minted | `OnboardPage.tsx:72-174`, `functions/src/invite.ts:106-190` |
| E-8 | Cross-screen handoff | `navigate('/app/map', { state: { focusErf \| focusDrawing \| focusAnnotation \| queryErfNumber } })` | Map centres on the object | `AppLayout.tsx:258-266`, `DealsPage.tsx:475`, `DrawingsPage.tsx:92`, `AnnotationsPage.tsx:87`, `WatchlistsPage.tsx:76` |
| E-9 | Deep link to an object | `/app/parcel/:parcelId`, `/app/areas/:areaId`, `/sources/:sourceId`, `/app/projects/:projectId` | Object screen, or its not-found branch | `App.tsx:267,270,214,252` |
| E-10 | Keyboard palette | Cmd/Ctrl+K opens `OmniSearchPalette` from anywhere inside the authenticated shell | Search overlay | `OmniSearchPalette.tsx:205-210`, mounted `AppLayout.tsx:257-267` |
| E-11 | Library tab param | `/app/library?tab=…` | Filtered saved-items view | `LibraryPage.tsx:71-75` (only entry point for 5 routes) |
| E-12 | Impersonation | Server-minted custom token replaces the session | Target's view with a banner | `ImpersonationContext.tsx:142-202`, `server.ts:7916-7990` |
| E-13 | Service worker | `/sw.js` registered at boot | Cached shell on reload | `main.tsx` (`/sw.js`) |

**Absent, deliberately not invented:** email magic links, OAuth callbacks with a server-side
redirect route, SAML/Azure AD sign-in (documented as planned only), payment or billing entry,
QR/deep-link app handoff, and any invitation *email* send path. Invitation flows accept a code
that must already have been delivered out of band — TBD: how a code reaches the invitee
(§Appendix A, OQ-F02).

**Unknown-path behaviour (CURRENT).** `App.tsx:299` maps `*` → `/`. Any mistyped path — including
`/app/anync` or the broken `/app/appeals` link — ejects the user from the authenticated shell onto
the public landing, with no 404 screen and no return path. PROPOSED: a `NotFound` screen inside
`AppLayout` that preserves the shell, with `/app/*` unknowns handled separately from public 404s
(IMP item in [06 §13](./06-IMPLEMENTATION-PLAN.md)).

## 4. Route Inventory

`Auth` column uses the shorthand: `—` none, `PL` `PublicLayout`, `AL` `AppLayout` shell,
`RQ` `RequireAuth`, `TA-u` `TenantAuthGuard` (tenancy membership only, `TenantAuthGuard.tsx:115-124`),
`S?` self-declared role check inside the screen.

### 4.1 Public routes

| Route | Screen | Actor | Auth | Purpose | Source |
|---|---|---|---|---|---|
| `/` | `src/pages/Landing.tsx` | G, all | PL | Marketing landing with one live GIS proof card | `App.tsx:207` |
| `/sign-in` | `src/pages/SignInPage.tsx` | G | PL+lazy | Email/password, Google, password reset | `:208` |
| `/signin` | redirect | G | PL | Alias → `/sign-in` | `:209` |
| `/sign-up` | `src/pages/SignUpPage.tsx` | G | PL+lazy | Account creation; `displayName` not collected | `:210` |
| `/signup` | redirect | G | PL | Alias → `/sign-up` | `:211` |
| `/register-tenant` | `src/pages/RegisterTenantPage.tsx` | G | PL+lazy | Public organisation provisioning | `:212` |
| `/sources` | `src/pages/SourcesPage.tsx` | G | PL+lazy | Public data catalogue, 300 ms debounced search | `:213` |
| `/sources/:sourceId` | `src/pages/SourceDetailPage.tsx` | G | PL+lazy | Single source metadata | `:214` |

### 4.2 Identity and onboarding

| Route | Screen | Actor | Auth | Purpose | Source |
|---|---|---|---|---|---|
| `/auth/onboard` | `src/pages/auth/OnboardPage.tsx` (1,557 L) | any signed-in | RQ only, **outside** the shell | Attach to or create a tenant; redeem an invite | `:218` |

### 4.3 Work surfaces (authenticated shell)

| Route | Screen | Actor | Auth | Purpose | Source |
|---|---|---|---|---|---|
| `/app` | shell + `IndexRedirect` | all | AL | Role-based landing | `:221-222,152-161` |
| `/app/map` | `src/pages/app/MapPage.tsx` (7,210 L — corrected from 7,183; FACT 2026-10-08 `wc -l src/pages/app/MapPage.tsx`, clean at HEAD) | **G allowed** | AL only | The GIS workstation: layers, tools, rails, agent | `:223` |
| `/app/dashboard` | `DashboardPage.tsx` | AU+ | AL+TA-u+RQ | Command Center, quick project create | `:227` |
| `/app/planning` | `PlanningPage.tsx` (1,222 L) | AU+ | AL+TA-u+RQ | Planning Intelligence, 11 studio tabs | `:228` |
| `/app/map3d` | `Map3DPage.tsx` | AU (SA blocked) | AL+TA-u+RQ+nested Suspense | Google photoreal 3D | `:239-249` |
| `/app/projects` | `ProjectsPage.tsx` | AU+ | AL+TA-u+RQ | Project list and create | `:251` |
| `/app/projects/:projectId` | `ProjectDetailPage.tsx` | AU+ | AL+TA-u+RQ | 4-tab project workbench | `:252` |
| `/app/tasks` | `TasksPage.tsx` | AU+ | AL+TA-u+RQ | Tasks and subtasks, drag reorder. **Zero inbound links** | `:253` |
| `/app/parcel/:parcelId` | `ParcelDetailPage.tsx` | AU+ | AL+TA-u+RQ | 9-tab parcel dossier | `:267` |
| `/app/deals` | `DealsPage.tsx` (1,130 L) | AU+ | AL+TA-u+RQ | 10-stage CRM board + grid + export | `:268` |
| `/app/areas` | `AreaIndexPage.tsx` | AU+ | AL+TA-u+RQ | Placeholder shell, self-labelled DEMO | `:269` |
| `/app/areas/:areaId` | `AreaDetailPage.tsx` | AU+ | AL+TA-u+RQ | 7 tabs, 1 live (environmental) | `:270` |
| `/app/analytics` | `AnalyticsPage.tsx` (1,960 L) | AU+ | AL+TA-u+RQ | Market analytics + BigQuery/Python sandboxes | `:271` |
| `/app/compare` | `ComparePage.tsx` | AU+ | AL+TA-u+RQ | Side-by-side up to 4 items with weighting | `:272` |
| `/app/library` | `LibraryPage.tsx` | AU+ | AL+TA-u+RQ | Unified saved items, 5 tabs, read-only by design | `:282` |
| `/app/drawings` | `DrawingsPage.tsx` | AU+ | AL+TA-u+RQ | Drawing manager | `:262` |
| `/app/annotations` | `AnnotationsPage.tsx` | AU+ | AL+TA-u+RQ | Annotation manager | `:263` |
| `/app/bookmarks` | `BookmarksPage.tsx` | AU+ | AL+TA-u+RQ | Bookmark cards | `:264` |
| `/app/watchlists` | `WatchlistsPage.tsx` | AU+ | AL+TA-u+RQ | Watchlists + match log | `:265` |
| `/app/saved-maps` | `SavedMapsPage.tsx` | AU+ | AL+TA-u+RQ | Saved map gallery | `:266` |
| `/app/heritage` | `HeritagePage.tsx` | AU+ | AL+TA-u+RQ | NHRA/HPOZ screener (first step broken, FLOW-018) | `:283` |
| `/app/rezoning-wizard` | `planning/RezoningWizard.tsx` | AU+ | AL+TA-u+RQ | 5-step statutory wizard | `:284` |
| `/app/planning/wizard` | same component | AU+ | AL+TA-u+RQ | Duplicate mount | `:285` |
| `/app/profile` | `ProfilePage.tsx` (626 L) | AU+ | AL+TA-u+RQ | Identity, avatar, map prefs, notifications, theme | `:274` |

### 4.4 Tenant administration

| Route | Screen | Actor | Auth | Purpose | Source |
|---|---|---|---|---|---|
| `/app/tenant-dashboard` | `TenantDashboard.tsx` | TA intended; **AU reaches it** | AL+TA-u+RQ, `S?` none | Org summary, team, audit | `:238` |
| `/app/team` | `TenantUsersPage.tsx` | AU+ | AL+TA-u+RQ | Member directory, actions gated by `canManage:88` | `:254` |
| `/app/team/invite` | `TenantAddUserPage.tsx` | TA intended | AL+TA-u+RQ | Invite; submit blocked by `owner/admin` vocabulary | `:255` |
| `/app/team/:uid/edit` | `TenantUserRolePage.tsx` | TA intended | AL+TA-u+RQ | Change one member's role | `:256` |
| `/app/roles` | `TenantRolesPage.tsx` | TA intended | AL+TA-u+RQ | Custom role list/delete | `:257` |
| `/app/roles/new` | `TenantRoleEditPage.tsx` | owner only (client claim) | AL+TA-u+RQ | 24 permission toggles | `:258` |
| `/app/roles/:roleId/edit` | same component | as above | AL+TA-u+RQ | Edit role; system roles read-only | `:259` |
| `/app/permissions` | `TenantPermissionsPage.tsx` | AU+ | AL+TA-u+RQ | Static 8-permission catalogue (divergent, FLOW-012) | `:260` |
| `/app/settings` | `TenantSettingsPage.tsx` (1,042 L) | TA intended; **AU reaches it** | AL+TA-u+RQ, `S?` none | 5 tabs incl. privacy, API keys, logo | `:261` |

### 4.5 Platform administration

| Route | Screen | Actor | Auth | Purpose | Source |
|---|---|---|---|---|---|
| `/app/admin-dashboard` | `SuperAdminDashboard.tsx` | SA intended; **AU reaches the render** | AL+TA-u+RQ, `S?` data-fetch only | Platform diagnostics, create-user | `:231` |
| `/app/admin-tenants` | `TenantsPage.tsx` | SA intended | AL+TA-u+RQ, `S?` fetch only | Tenant CRUD; non-SA sees an infinite spinner | `:232` |
| `/app/admin-users` | `SuperAdminUsersPage.tsx` | SA | AL+TA-u+RQ, `S?` yes (`:77`) | User directory, impersonation, RBAC sync | `:233` |
| `/app/admin-roles` | `SuperAdminRolesPage.tsx` | SA intended | AL+TA-u+RQ, `S?` none | Static role matrix (4th permission catalogue) | `:234` |
| `/app/admin-impersonation-logs` | `ImpersonationLogsPage.tsx` | SA | AL+TA-u+RQ, `S?` fetch only | Impersonation audit | `:235` |
| `/app/workspaces` | `admin/WorkspacesPage.tsx` | SA/TA intended | AL+TA-u+RQ, `S?` **dead** (function-as-boolean) | Seat governance | `:286` |
| `/app/admin-workspaces` | same component | as above | AL+TA-u+RQ | Duplicate mount | `:287` |

### 4.6 Diagnostics and quality surfaces

| Route | Screen | Actor | Auth | Purpose | Source |
|---|---|---|---|---|---|
| `/app/data-status` | `DataStatusDashboard.tsx` | AU+ (nav hides for non-admins) | AL+TA-u+RQ | Source health manifest (static) + tile recompute | `:275` |
| `/app/verification` | `FeatureVerificationPage.tsx` (967 L) | AU+ (nav `adminOnly`) | AL+TA-u+RQ | Diagnostics Lab assertions | `:273` |
| `/app/feature-verification` | redirect | any | TA-u only | Alias → `/app/verification` (guard runs first) | `:279` |

### 4.7 Redirects

| From | To | Note | Source |
|---|---|---|---|
| `/signin`, `/signup` | `/sign-in`, `/sign-up` | URL resilience | `:209,211` |
| `/app/feature-verification` | `/app/verification` | Inside the tenancy group, so a guest is bounced to `/sign-in` first | `:279` |
| `/admin-dashboard`, `/admin-tenants`, `/admin-users`, `/admin-roles`, `/admin-impersonation-logs` | `/app/admin-*` | Outside `AppLayout`, so no shell chrome on the hop | `:292-296` |
| `/app` (index) | `admin-dashboard` / `tenant-dashboard` / `map` | Role + `browseMode === 'admin'` | `:152-161` |
| `*` | `/` | Also swallows unknown `/app/*` | `:299` |

### 4.8 Unreachable or phantom destinations

| Destination | Status | Evidence |
|---|---|---|
| `/app/appeals` | **No route.** Linked from the map rail; lands on the public | `LeftDiscoveryRail.tsx:334-346` |
| `/app/projects/new` | **No route.** Resolves as `projectId = "new"` → "Project not found" | `ParcelDetailPage.tsx:376`, `ProjectDetailPage.tsx:200-207` |
| `/app/tasks` | Route + screen exist; no inbound link at all | grep excluding `App.tsx` = 0 |
| `/app/heritage`, `/app/rezoning-wizard`, `/app/planning/wizard`, `/app/workspaces`, `/app/admin-workspaces` | Reachable only by typing the URL | header comments only |
| `/app/compare` | Reachable only through `CompareTray`, despite a sidebar CHANGE NOTE claiming otherwise | `CollapsibleSidebar.tsx:44,180-183` |
| `src/pages/app/map/{MapCanvasZone,MapSearchZone,MapStatusZone,MapToolsZone}.tsx` | **1,214** lines of extracted map composition (339 + 167 + 310 + 398; corrected from 1,014 — FACT 2026-10-08 `wc -l src/pages/app/map/*.tsx`, identical at HEAD), **unmounted** | `MapPage.tsx:281-283` |

## 5. Information Architecture / Sitemap

### 5.1 Shell topology (CURRENT)

```mermaid
flowchart TD
    BOOT["Browser loads index.html - main.tsx"] --> INT["installApiFetchInterceptor + analytics init + sw.js"]
    INT --> EB["Global ErrorBoundary"]
    EB --> PROV["Provider stack: Motion, Auth, Profile, Workspace, ConnectionHealth, Compare, Environmental, Impersonation, Theme, OverlayRegistry, Toaster"]
    PROV --> ROUTER["BrowserRouter with one root Suspense"]
    ROUTER --> PUB["PublicLayout shell - eager"]
    ROUTER --> APP["AppLayout shell - lazy"]
    ROUTER --> ONB["OnboardPage - RequireAuth only, no shell"]
    ROUTER --> RED["Redirect set: aliases plus catch-all to landing"]
    PUB --> L1["Landing, SignIn, SignUp, RegisterTenant, Sources"]
    APP --> G1["General browse group: map, planning, map3d, areas"]
    APP --> G2["Pipelines: dashboard, deals, projects, analytics"]
    APP --> G3["Studio: library plus its five deep links"]
    APP --> G4["Lab - adminOnly: data-status, verification"]
    APP --> G5["Tenant admin suite: tenant-dashboard, team, roles, permissions, settings"]
    APP --> G6["Super admin suite: admin-dashboard, tenants, users, roles, impersonation-logs, workspaces"]
    G1 --> MAP["MapPage 7210 lines - also reachable by guests"]
```

Provider order matters for flows: `ImpersonationProvider` sits **inside** `ProfileProvider` and
`AuthContext`, so an impersonated session is resolved after profile flags exist
(`App.tsx:191-312`). `CompareTray` is mounted inside `<main>` (`AppLayout.tsx:372`), which is why
the compare tray follows the user across every `/app/*` screen rather than living on `/app/compare`.

### 5.2 Sidebar navigation model (CURRENT)

```mermaid
flowchart LR
    SIDEBAR["CollapsibleSidebar - 23 entries"] --> COND{"browseMode and role"}
    COND -->|"isSuperAdmin and admin"| SA["Group A: 5 super-admin items"]
    COND -->|"isTenantAdmin and admin"| TA["Group B: 5 tenant-admin items"]
    COND -->|"everyone else"| GEN["Group C: spatial, pipelines, studio, lab"]
    SIDEBAR --> BOTTOM["Always: sources catalogue, profile"]
    SIDEBAR --> FOOT["Footer: mode toggle for admins, TenantSwitcher, user card, SignOutButton when signed in"]
    GEN --> LOCK{"isLocked when no user and not public"}
    LOCK -->|"yes"| DISABLED["Disabled hash link with lock icon"]
    LOCK -->|"public true"| CLICK["Clickable: map, map3d, analytics"]
    CLICK --> BOUNCE["map3d and analytics sit behind TenantAuthGuard, so guests bounce to sign-in"]
```

The gate that *works* is `adminOnly` on the `lab` group (`CollapsibleSidebar.tsx:196,306`). The
per-item `roles` field is declared (`:132`) and never set by any of the 23 entries, so the
`hasAccess` expression at `:342` reduces to `true` — the per-item RBAC filter is inert (FLOW-020).

### 5.3 Three navigation sources (CURRENT)

```mermaid
flowchart TD
    A["Sidebar - 23 entries"] --> R["Route tree"]
    B["Map left rail - 4 page links plus 5 in-map tool toggles"] --> R
    B --> X["appeals - no route, ejects to public"]
    C["Per-page navigate calls - header search, bell, avatar, tray, library tabs, list rows"] --> R
    D["Breadcrumb primitives - built, exported, used by zero pages"] -.->|"not wired"| R
    E["Hand-rolled breadcrumbs on parcel and area detail"] --> R
```

Consequence for QA: a route can be simultaneously reachable (typed URL), unlinked (no nav entry),
and mis-linked (nav entry pointing at a nonexistent route). Test discovery and reachability
separately; §4.8 is the authoritative list of the mismatches found.

## 6. Global Navigation Model

| Aspect | Current behaviour | Evidence | Problem it creates |
|---|---|---|---|
| Primary nav | Left sidebar with 4 collapsible groups, default expansion hardcoded (`spatial/superadmin/tenantadmin: true`, `pipelines/studio/lab: false`) | `CollapsibleSidebar.tsx:106-113` | The two most-used product areas (pipelines, studio) start collapsed for every user, every session |
| Secondary nav | In-map tool strip and rail toggles (`layers`, `search`, `filters`, `bookmarks`, `projects`) | `LeftDiscoveryRail.tsx:224-288` | In-map state and URL state are separate; there is no path for "bookmarks panel open" |
| On map routes | The desktop sidebar is **suppressed** on any path containing `/map` (`isMapRoute` substring test); the mobile drawer is `md:hidden`, so on desktop `/app/map` there is no sidebar at all. `sidebarContent` is plumbed through `WorkspacePanelLayout` and never passed by `MapPage` | `AppLayout.tsx:140,158-164`, `WorkspacePanelLayout.tsx:253,741`, `MapPage.tsx:3646` | The default landing screen has no tenant switcher, no role navigation, no sign-out, and only four rail quick-jumps — one of them broken |
| Breadcrumbs | Component library exports 7 primitives; zero pages import them. Parcel and area detail hand-roll `Link` + `ChevronRight` | `ui/Breadcrumb.tsx:94`, `ui/index.ts:68`, `ParcelDetailPage.tsx:213-217`, `AreaDetailPage.tsx:91-94` | "Where am I in this object" is implemented twice and inconsistently |
| Tabs | Plain `<button>` strips; no `role="tablist"`/`aria-selected` | `AreaDetailPage.tsx:124-137`, `PlanningPage.tsx:383-393`, `ProjectDetailPage.tsx:265-307` | Keyboard and AT users get no tab semantics (FLOW-020) |
| Mobile | `md:hidden` drawer with backdrop, spring slide, close button with `aria-label` | `AppLayout.tsx:167-207` | Works, and is the only sidebar on map routes |
| Contextual actions | Header search hands off to the map via `navigate(state)`; bell → `/app/watchlists`; avatar → `/app/profile` (a single button, not a menu) | `AppLayout.tsx:258-266,322-332,336-352` | Avatar affordance looks like a menu and is not; watchlists is the notification destination rather than a panel |
| Back | Native history only. No in-app back affordance; cross-screen handoffs push new entries rather than replacing | React Router defaults | Returning from the map to a list loses the map's transient selection; see FLOW-004 |
| Command palette | Cmd/Ctrl+K opens omnisearch inside the shell | `OmniSearchPalette.tsx:205-210` | The only keyboard-first navigation path; not advertised (FLOW-020) |
| Deprecated surface | `OmniSearchCommandPalette.tsx` renders `null` with a one-time warn; nothing imports it | `:57-63` | Dead file kept "for import-compat" |
| Shell status surfaces | Auth-not-ready spinner, offline strip, impersonation banner, profile-error banner with reload, three different Suspense fallbacks | `AppLayout.tsx:112-124,213-218,220,223-236,359-368`, `App.tsx:132-139,241-245` | Three fallbacks with different appearance = inconsistent "system is working" signal ([04 §17](./04-DESIGN-BRIEF.md)) |

## 7. Authentication Flow

### 7.1 Session establishment (CURRENT)

Firebase Auth is the identity provider. Persistence is `browserLocalPersistence`
(`src/lib/firebase.ts:100-103`) — a **local** session, not a server session, so there is no
server-side logout or session store. Authorization rides on custom claims (`role`, `tenantId`,
`superadmin`) plus a Firestore profile mirror.

```mermaid
sequenceDiagram
    participant B as Browser
    participant AC as AuthContext
    participant FA as Firebase Auth
    participant FS as Firestore
    participant API as Express API
    B->>AC: mount, provider init
    AC->>FA: onIdTokenChanged first event
    FA-->>AC: user object
    Note over AC: authInitialized true, claims loop starts
    loop up to 30 attempts, 200 ms apart, about 6 s
        AC->>FA: getIdToken (first cached, later force refresh)
        FA-->>AC: decoded claims
        alt claims has role or tenantId
            AC->>AC: cache in localStorage capewise_cached_claims, resolve ready
        else no claims yet
            AC->>FS: read user_profiles uid
            alt profile exists with tenantId
                FS-->>AC: synthesize claims locally from profile
                Note right of AC: role fallback viewer - a profile-derived claim
            else profile doc missing
                AC->>AC: break, treat as new user
            end
        end
    end
    AC->>B: isAuthReady, guards stop spinning
    B->>API: each call attaches Authorization Bearer idToken manually
```

Two properties of this loop are load-bearing for every other flow:

- **Claims-first, profile-second** is the *intent* ([01 PRD-BR-005/006](./01-PRODUCT-REQUIREMENTS.md),
  `AGENTS.md §6`), but when claims are absent the loop **synthesizes claims from the Firestore
  profile** (`AuthContext.tsx:247-269`). That makes `user_profiles/{uid}` and `users/{uid}` an
  authorization input, which is exactly why the `isSelfEscalatingCreate()` denylist in the rules
  exists (`firestore.rules:176-186`).
- **No automatic bearer injection.** `installApiFetchInterceptor` rewrites `/api/*` to the API base
  for `fetch` **and** XHR but passes headers through untouched (`src/utils/apiConfig.ts:116-119`).
  Every call site must add its own token. Where a call site reads a global that does not exist —
  `CreateUserModal.tsx:90` reads `window.firebaseAuthToken`, which is never assigned anywhere —
  the header becomes `Bearer undefined`, `verifyIdToken` throws and the server answers 401
  (`src/server/authGuard.ts:98-102`). That is a whole feature that cannot work (FLOW-015).

### 7.2 Route decision flow (CURRENT)

```mermaid
flowchart TD
    START["Navigate to a path"] --> WHICH{"Public, onboard, or app path"}
    WHICH -->|"/, sign-in, sign-up, register-tenant, sources"| PUB["Render inside PublicLayout"]
    WHICH -->|"/auth/onboard"| RQ1{"RequireAuth"}
    WHICH -->|"/app, admin aliases"| AL["AppLayout lazy shell"]
    AL --> IDX{"Path is /app index"}
    IDX -->|"yes"| ROLE{"role and browseMode"}
    ROLE -->|SA and admin| DASH["Navigate to admin-dashboard"]
    ROLE -->|TA and admin| TDASH["Navigate to tenant-dashboard"]
    ROLE -->|"otherwise"| MAP["Navigate to map"]
    IDX -->|"no"| GUARD{"Which guard wraps the route"}
    GUARD -->|"/app/map - none"| GUEST["Render for guest and signed-in alike"]
    GUARD -->|"TA-u group"| TAG{"TenantAuthGuard"}
    GUARD -->|"RQ only"| RQ2{"RequireAuth"}
    TAG -->|"not signed in"| SI["Navigate to sign-in with from state"]
    TAG -->|"superadmin or dev bypass"| PASS["Pass with no tenant"]
    TAG -->|"profile or claims has tenantId"| RQ3{"RequireAuth"}
    TAG -->|"no tenant"| ONB["Redirect to auth/onboard, with loop guard"]
    RQ2 --> R["Screen renders"]
    RQ3 --> R
    RQ1 --> R
    PUB --> R
```

`RequireAuth` performs **no** role or tenant check (`RequireAuth.tsx:93`, explicit in its header).
`TenantAuthGuard` proves tenancy *membership string* only and short-circuits for
`isSuperAdmin` (`TenantAuthGuard.tsx:101-124`). Therefore no `/app/admin-*` route is protected from
an `AU` by routing; only screen-internal checks and the data layer stop them ([02 §14](./02-TECHNICAL-REQUIREMENTS.md)).

### 7.3 Failure, expiry and logout (CURRENT)

| Condition | What happens today | Evidence |
|---|---|---|
| Wrong credentials | Field-level error plus a diagnostics panel; no account enumeration | `SignInPage.tsx:90-95` |
| Already signed in, hits `/sign-in` | Restore the internal `state.from` pathname, query, and hash; use `/app/map` when no valid internal path is available | `src/pages/SignInPage.tsx:132-143`; browser QA 2026-10-17 restored `/app/projects?view=grid#project-list` |
| Password-recovery dialog closes | Restore focus to the button that opened recovery, including the invalid-credential alert action | `src/pages/SignInPage.tsx:96-102` and `DialogContent.onCloseAutoFocus`; Escape from the normal recovery action retested 2026-10-17 |
| Guarded route, no session | `Navigate to="/sign-in"` carrying `state.from` | `RequireAuth.tsx:87-91` |
| Firestore `permission-denied` / `auth/*` | `handleFirestoreError` dispatches window event `auth-required`; provider force-refreshes the token | `safeFirestore.ts:128-132`, `AuthContext.tsx:158-172` |
| Claims unresolved after ~6 s | Provider resolves "ready" anyway; screens render with whatever profile flags exist | `AuthContext.tsx:221-288` |
| Profile read fails | Shell banner with "Re-sync Session" that calls `window.location.reload()` — a full reload, not a re-resolve | `AppLayout.tsx:223-236` |
| Logout | `signOut`, claims cache cleared, legacy `capewise_dev_user` purged, all map local state (localStorage + IndexedDB) cleared, then `navigate('/signin')` — an alias hop costing one extra redirect | `AuthContext.tsx:358-368`, `SignOutButton.tsx:55-56` |
| Impersonated session ends | `stopImpersonation` returns `createCustomToken(adminUid)` with no extra claims, restoring the admin's *stored* claims, not the prior session | `server.ts:7394-7416` |
| Dev escape hatches | `capewise_force_bypass_errors` localStorage flag bypasses tenancy; `window.__capewise_dev_mode` unlocks error simulation and HUD telemetry | `TenantAuthGuard.tsx:101-111`, `OnboardPage.tsx:1276-1285`, `Map3DPage.tsx:410` |

PROPOSED (TRD-SEC-001, TRD-INT-006): treat `auth-required` as a first-class UI state instead of a
silent refresh; show an explicit "session expired, sign in again" overlay that preserves the
current map view. Never allow an unauthenticated guest to see a control that writes — today
`/app/map` does exactly that (FLOW-001).

## 8. Onboarding Flow

`OnboardPage` is the only screen that can mint a tenancy for an existing account, and it renders
**outside** `AppLayout` (`App.tsx:218`) — deliberately, so an abandoned step never leaves a broken
shell. Six branches exist (all paths and writes cited from pack evidence, verified against
`server.ts:6984-7218`, `server.ts:5825-5866`, `firestore.rules:202-227`):

| Branch | Client action | Server action | Documents written | Claims written |
|---|---|---|---|---|
| Auto-skip | Non-SA with `user.tenantId` or `claims.tenantId` → `navigate('/app/map')` (`OnboardPage.tsx:247-263`) | — | — | — |
| Join existing workspace | `POST /api/onboard {tenantId, tenantName, role:'tenant_admin'}` (`:405-464`) | `server.ts:6984` | `tenants/{t}`, `users/{uid}`, `user_profiles/{uid}`, `layer_preferences/{uid}` | `{role, tenantId}` + custom token |
| Create new workspace | `POST /api/onboard {tenantId: generatedClientSide, …, preferences}` (`:467-556`) | same | same 4 docs | same. **`preferences` is never read server-side** — dead payload |
| Redeem invite (Express) | `POST /api/invite/validate {inviteCode}` (`:350-402`) | `server.ts:7086` | the 4 docs + `tenant_invites/{code}` counter | `{role, tenantId}` + token |
| Redeem invite (Callable) | `validateInviteCode` (`:72-174`) | `functions/src/invite.ts:106-190` | `tenant_invites/{code}`, `user_profiles/{uid}` only | `{tenantId, role}` |
| Register organisation | `POST /api/register-tenant {tenantName}` | `server.ts:5825` | `tenants/{t}`, `users/{uid}` (`.set()` full overwrite) | `{role:'tenant_admin', tenantId}` + token |

Notable properties, each of which is a flow-level risk rather than a stylistic one:

- **The onboarding endpoint can mint privilege and move tenants (CRITICAL, CURRENT).**
  `server.ts:7011` computes `targetRole = decodedToken.role || body.role || 'tenant_admin'`. A freshly
  signed-up account has no `role` claim, so the **request body's `tenant_admin` wins** and is written
  into custom claims (`:7073-7074`) — `tenant_admin` is precisely the value `firestore.rules:113`
  treats as tenant authority over drawings, projects, roles, config, quota, `erfs`,
  `source_catalog` and `ai_configurations`. An account that already has a role cannot upgrade it here,
  but it **can retarget its `tenantId`** to any value, including identifiers harvested from
  `GET /api/workspaces` (`server.ts:5875-5926`), after which `isTenantMember` /
  `isDocTenantMember` (`firestore.rules:118-126`) admit it to that tenant's data. No invitation,
  membership record or tenant-existence check is consulted anywhere in the path. This breaks the
  enforcement triangle AGENTS.md §6 makes mandatory; the client-side rules denylist
  (`isSelfEscalatingCreate()`) cannot help because the server writes with the Admin SDK, which
  bypasses rules. PROPOSED remediation is the P0 head of [06 §14](./06-IMPLEMENTATION-PLAN.md).
  TBD: whether "join by self-declaration" was ever an intended product decision (OQ-F04).
- **`/register-tenant` is reachable by a guest** and self-assigns `tenant_admin`
  (`server.ts:5825-5866`) — same mechanism, different door.
- **Two hardcoded backdoor invite codes** are auto-seeded on demand and mint
  `standard_user` / `tenant_admin` claims for two named tenants
  (`server.ts:7108-7136,7214-7215`), with no expiry and no per-user uniqueness. The literals are not
  reproduced here (security policy); their presence in committed source is itself the finding.
- **`/api/admin/bootstrap`** now requires an ID token plus `super_admin`/`tenant_admin` role and is
  rate-limited (`adminBootstrapLimiter`); the shared secret remains a second factor (VQ-002). It can
  create Auth users, mint `super_admin` claims (only a `super_admin` actor may do so) and returns a
  live password-reset link to the caller. TBD whether the secret is provisioned in the live
  deployment; if unset the route 503s and is effectively disabled (OQ-F05).
- **Authorization can be decided from a fabricated profile.** `useProfile` synthesizes a fallback
  profile carrying `tenantId: 'tenant_companya'` and an email-derived role after 2 500 ms, on any
  listener error, or **immediately when `navigator.webdriver` or a Lighthouse UA is detected**
  (`useProfile.ts:108-159`). `TenantAuthGuard` and roughly twenty UI gates consume those flags
  (`TenantAuthGuard.tsx:110-124`), so a slow or blocked network produces an admin-looking,
  tenant-resolved session client-side. Firestore and the API still enforce claims, so this is a
  UI-state and phishing surface rather than a direct data breach — INFERRED from the two-layer
  enforcement. It also means **automated browser tests do not exercise the same session state as real
  users**, which matters for the verification plan in [06 §15](./06-IMPLEMENTATION-PLAN.md).
- **Email is still an authorization signal in the client** even though the rules forbid it
  (`firestore.rules:61-67`): `AuthContext.isSuperAdmin()` returns true on `isAdminEmail`
  (`AuthContext.tsx:386`), `useProfile` auto-promotes by email and attempts a self-write of
  `role:'super_admin'` (`:188-201`), and four addresses are compiled into the bundle
  (`src/lib/adminEmails.ts:22-37`). The repo's own guardrail test only inspects `server.ts` and
  `firestore.rules` (`security-guardrails.test.ts:329,350`), so the client is unguarded. Flow effect:
  the *landing* role redirect (`App.tsx:152-161`) can be triggered by an email string rather than a
  claim.
- **Required fields are minimal.** `POST /api/onboard` needs `tenantId` + `tenantName`; `role` is
  optional but allowlisted to `['standard_user','tenant_admin','super_admin']`
  (`server.ts:6999-7002`). There is **no email verification, no display-name collection and no
  invitation requirement**. Because sign-up never collects `displayName`
  (`SignUpPage.tsx:157-208`), `defaultProfileFor` writes `fullName: ''`
  (`src/lib/firebase.ts:246`) — the profile starts empty by construction.
- **A sign-up caller can ask to be `super_admin`.** The allowlist *permits*
  `role:'super_admin'` on `/api/onboard`, and `/register-tenant` is reachable by a guest and
  self-assigns `tenant_admin`. The rules block a *self-escalating Firestore create* but the server
  path writes claims with Admin SDK, which bypasses rules. PROPOSED: restrict the self-service
  allowlist to `standard_user` + `tenant_admin`, and require a claim-verified `super_admin` for any
  `super_admin` grant ([06 §14](./06-IMPLEMENTATION-PLAN.md), TRD-SEC-003).
- **Two invite paths with different write sets.** The Callable path does not touch `users/{uid}`
  or `layer_preferences`, so an invite redeemed through Cloud Functions produces a different
  identity shape from the same action through Express. INFERRED: one of the two is stale; TBD which
  is the intended production path (OQ-F03).

## 9. Primary User Journeys

Twenty flows cover every reachable destination in the route inventory. Each is described as built
today; `Related requirements` uses the IDs defined in
[01 §12/§14](./01-PRODUCT-REQUIREMENTS.md), [02](./02-TECHNICAL-REQUIREMENTS.md) and
[05 §5](./05-BACKEND-SCHEMA.md). Flows are written at step level because the defects are one or two
steps deep and invisible at journey altitude.

### FLOW-001 — Entry and guest use of the map workstation

| Field | Specification |
|---|---|
| Objective | Reach a usable map of Cape Town parcels without an account, and decide whether to sign in |
| Actor | G (also the landing path for AU/TA/SA) |
| Trigger | E-1 landing CTA "Open the map", E-2 direct `/app/map`, or E-3 redirect chain |
| Preconditions | None. `App.tsx:223` mounts `/app/map` inside `AppLayout` with neither `RequireAuth` nor `TenantAuthGuard` |
| Starting state | Unauthenticated SPA, `PublicLayout` or `AppLayout` chrome, `AuthContext` lazy init deferred (`requestIdleCallback`, 2 000 ms / 3 000 ms fallback — `AuthContext.tsx:174-194`) |
| Main path | 1 Landing renders hero + live GIS card. 2 CTA → `/app/map`. 3 `MapPage` defers canvas mount (`setTimeout` 50 ms, `MapPage.tsx:590`) and reveals the basemap at 120 ms (`:1107`). 4 Vector cadastre tiles load from `/api/tiles/properties/{z}/{x}/{y}.pbf` (no token needed). 5 Click a parcel → FLOW-005 ladder. 6 Layer panel, search rail and tools are fully interactive |
| Decision points | D1 Does the guest try to **save**? → the affordance is present, the write throws. D2 Does the guest open the sidebar? → there is no sidebar on map routes (§6) |
| Validation | Coordinate and geometry validation only (FLOW-006); **no auth validation gate exists on this path** |
| Alternate paths | Landing → `/sources` catalogue (public read). Landing → `/register-tenant` (FLOW-003). `isMapRoute` keeps the mobile drawer as the only nav |
| Error paths | E1 Guest clicks Save / Bookmark / Add to project → hook throws `"Must be logged in."` (`useSavedMaps.ts:151`, `useDrawings.ts:143`, `useBookmarks.ts:146`, `useAnnotations.ts:162`) with **no sign-in prompt** and no visible failure surface beyond a console error. E2 Read hooks silently `return` (`useProjects.ts:79,116,129`) so lists appear empty rather than locked. E3 WebGL unavailable → canvas fallback screen (`MapPage.tsx:4448-4451`) |
| Recovery paths | Manual: sign in via `/sign-in` (the guest has no in-page path to it on desktop map). PROPOSED: intercept write attempts with a sign-in dialog that preserves the current selection and camera |
| Completion state | Guest is looking at a real parcel with valuation and zoning, or is silently blocked from persisting anything |
| Side effects | localStorage session writes; IndexedDB cache; Firestore `userPreferences` writes are correctly skipped for guests (`MapPage.tsx:2291-2308` debounce + gate) |
| Data Read | `erfs` via tile route, `/api/proxy` ArcGIS parcel + zoning queries, `source_catalog` (public read), static `VERIFIED_SOURCES` seed |
| Data Written | Nothing persistent (by design). `diagnostics` is creatable by any authenticated user only (`firestore.rules:457`) |
| Notifications | 16 toast call sites exist in `MapPage`; none fire for the guest-write refusal |
| Permission checks | Route level: none. Server: tile endpoints have no detectable identity check ([02 §12](./02-TECHNICAL-REQUIREMENTS.md)). Client: hooks throw |
| Related requirements | PRD-FR-007, PRD-FR-037 · PRD-NFR-004 · TRD-ARCH-001, TRD-INT-001, TRD-PERF-001 · DB-ENT-020 · [01 §11](./01-PRODUCT-REQUIREMENTS.md) Decision D-01 · Phase 2 |

### FLOW-002 — Sign-up → first useful session

| Field | Specification |
|---|---|
| Objective | Go from no account to a tenant-scoped session that can save work |
| Actor | G → AU |
| Trigger | `/sign-up` submit, or Google popup from `/sign-in` / `/sign-up` |
| Preconditions | Firebase Auth email/password provider enabled in the project — TBD, console state is not in the repo (OQ-F01) |
| Starting state | `SignUpPage` form: email, password, confirmPassword. **No `displayName` field** (`SignUpPage.tsx:157-208`) |
| Main path | 1 `createUserWithEmailAndPassword`. 2 Client mirrors `users/{uid}` + `user_profiles/{uid}` with `standard_user` and no `tenantId` (`src/lib/firebase.ts:243-260`, `firestore.rules:202-227` allow this least-privilege shape). 3 Guard or `IndexRedirect` sends the user to `/auth/onboard`. 4 Onboard branch chosen → §8. 5 `POST /api/onboard` writes 4 docs + custom claims + `createCustomToken`. 6 `signInWithCustomToken` **replaces the session** (`OnboardPage.tsx:442,534`). 7 Landing on `/app/map` with claims present |
| Decision points | D1 Join existing tenant vs create new vs redeem invite. D2 Whether to skip onboarding (auto-skip only when a tenant already exists) |
| Validation | Client: email/password shape. Server: `tenantId` + `tenantName` required (`server.ts:6988-6991`), `role` allowlisted (`:6999-7002`). No email verification, no tenant existence check, no uniqueness check beyond client-side (`OnboardPage.tsx:477-495`) |
| Alternate paths | Google sign-in (`signInWithPopup`, 15 scopes requested incl. `gmail.send`, `drive.file`, `chat.messages`, `contacts.readonly` — `firebase.ts:174-190`; identity is all the flow needs). Password reset dialog from `/sign-in` |
| Error paths | E1 Partial creation: auth user exists, Firestore mirror write denied → identity with no profile; the claims loop then breaks out and treats the user as new (`AuthContext.tsx:270-275`) — DB-TXN risk recorded in [05 §12](./05-BACKEND-SCHEMA.md). E2 `/api/onboard` 400 when the client sends `role:'user'` or `'owner'` (the vocabulary the tenant pages use) — silent form failure. E3 `displayName` stays empty so every downstream personalisation shows blank |
| Recovery paths | Re-run onboarding (idempotent upserts); profile banner "Re-sync Session" reloads the page rather than re-resolving |
| Completion state | Claims `{role, tenantId}` live; `userPreferences/{uid}` and `layer_preferences/{uid}` seeded; user is on the map |
| Side effects | Session swap invalidates any prior token; `capewise_cached_claims` written to localStorage |
| Data Read | `user_profiles/{uid}` during the claims loop |
| Data Written | `users/{uid}`, `user_profiles/{uid}`, `layer_preferences/{uid}`, `tenants/{tenantId}` (create path), custom claims server-side |
| Notifications | Onboarding modal auto-opens for any signed-in user lacking `hasCompletedOnboarding` (`OnboardingModal.tsx:88-110`) and writes both the localStorage flag and the Firestore field on completion (`:117,121-127`) |
| Permission checks | Rules `isOwner(uid) && isRequestUidMatch() && (isSuperAdmin() \|\| !isSelfEscalatingCreate())` (`firestore.rules:204,217`); the server path bypasses rules via Admin SDK |
| Related requirements | PRD-FR-001, PRD-FR-002, PRD-FR-004, PRD-FR-039 · PRD-BR-005, PRD-BR-006 · TRD-SEC-001, TRD-SEC-003, TRD-INT-006 · DB-ENT-001/002/004 · Phase 1 |

### FLOW-003 — Tenant creation and configuration

| Field | Specification |
|---|---|
| Objective | Stand up a new organisation with its roles, config and members |
| Actor | SA intended; **G via `/register-tenant` and AU via `/auth/onboard` in practice** |
| Trigger | `/register-tenant` submit or onboard "create workspace" modal |
| Preconditions | Authenticated session (except `/register-tenant`, which mints one) |
| Starting state | Tenant does not exist; no membership records |
| Main path | 1 `POST /api/register-tenant {tenantName}` (`server.ts:5825`). 2 Server derives `tenantId`, writes `tenants/{tenantId}` (`:5843`) and `.set()` overwrites `users/{uid}` (`:5862`). 3 Claims `{role:'tenant_admin', tenantId}` minted (`:5850-5851`) + custom token (`:5866`). 4 Tenant admin later edits `/app/settings` (5 tabs) and seeds members via `/app/team/invite` |
| Decision points | D1 `tenantId` strategy — the onboard path **generates it client-side** (`OnboardPage.tsx:236-244`). D2 Whether the created tenant carries preferences (it cannot; the server ignores `preferences`) |
| Validation | `tenantName` only server-side. Duplicate name/ID checks exist in the client and nowhere else |
| Alternate paths | SA creates tenants from `/app/admin-tenants` with direct `addDoc(collection(db,'tenants'))` — permitted by rules (`firestore.rules:241`) but duplicating the server path with a different write set |
| Error paths | E1 Seat/`maxSeats` governance lives in `WorkspacesPage` writing `tenants/{id}` directly (`:145-148`); a rules denial is caught and re-toasted as "Seat Allocation Saved (Local)" (`:159-168`) — the user believes it persisted. E2 `preferences` silently dropped. E3 `ratesFramework` and `defaultZoom` from onboarding are written by other endpoints with different values (`server.ts:7050` writes 12; `useProfile.ts:116` says 14) |
| Recovery paths | None; the failed seat write leaves optimistic local state until reload |
| Completion state | Tenant exists with a `tenant_admin` member; config, roles and quota subcollections empty until first use |
| Side effects | `defaultZoom`/basemap defaults written to `userPreferences` |
| Data Read | `tenants/{t}`, `tenants/{t}/roles`, `tenants/{t}/config`, `tenants/{t}/system_internal/quotaUsage` |
| Data Written | DB-ENT-005..010 |
| Notifications | Toast on success; none on rules failure |
| Permission checks | `firestore.rules:239-243` (create super_admin only, update tenant_admin-or-SA); server-side: none on the create path beyond auth |
| Related requirements | PRD-FR-003, PRD-FR-026, PRD-FR-027 · PRD-BR-005 · TRD-SEC-003 · DB-ENT-005..010 · Phase 3 |

### FLOW-004 — Preference change and workspace restore

| Field | Specification |
|---|---|
| Objective | Reopen the workstation exactly where it was left — camera, theme, base map, layers, opacities |
| Actor | AU (guest writes are correctly skipped) |
| Trigger | Any change to camera / theme / layer / opacity, or a fresh page load |
| Preconditions | Valid session; `userPreferences/{uid}` reachable |
| Starting state | State hydrated from three places: Firestore (authoritative), `capewise_map_session_state` localStorage, IndexedDB layer-preference mirror |
| Main path | 1 User pans/zooms → `viewState` effect debounces 2 000 ms with epsilon guards (lat/lng 0.0001, zoom 0.1) and an `isLighthouseAudit` gate (`MapPage.tsx:2291-2308`). 2 `defaultViews`, `opacities`, `mapTheme`, `baseMap` each debounce at 2 000 ms (`:2149,2247,2262,2277`). 3 A **sixth** writer pushes environmental opacities from `EnvironmentalContext.tsx:97-105` on the same interval, gated downstream (`useLayerPreferences.ts:287-290`). 4 localStorage session path debounces at 1 000 ms (`useMapSessionPersistence.ts:169`). 5 On next load, Firestore wins the conflict and restores the shell |
| Decision points | D1 Whether the change is per-user or per-project — project map autosave is a separate 2 000 ms writer (`useAutoSaveProjectMap.ts:57`). D2 Drawing/annotation/saved-map writes are deliberately **not** debounced (`useDrawings.ts:159,174,180`) because they are instant-feedback inputs (AGENTS.md §9 C) |
| Validation | EPSG:4326 range and Null-Island guards on coordinates before any write (`types/domain.ts:157-173`, five inconsistent thresholds — [02 §10](./02-TECHNICAL-REQUIREMENTS.md)) |
| Alternate paths | `/app/profile` writes the same preference family from a form; `ThemeToggle` segmented control writes `mapTheme` including `system` |
| Error paths | E1 Two sessions editing simultaneously = last write wins, no conflict detection ([05 §13](./05-BACKEND-SCHEMA.md)). E2 Legacy `layer_preferences/{uid}` read-migration (`useLayerPreferences.ts:190-199`) can present a stale value when `userPreferences` write failed. E3 Offline queue may replay out of order — TBD behaviour (OQ-F06) |
| Recovery paths | Firestore is the recovery source; clearing localStorage restores from the server on next load |
| Completion state | Camera, theme, basemap, layer set and opacities identical across devices |
| Side effects | IndexedDB mirror, `capewise_layer_prefs_{uid}` |
| Data Read | DB-ENT-003, DB-ENT-004 |
| Data Written | DB-ENT-003 (`userPreferences/{uid}`), DB-ENT-004 (legacy), `saved_projects/{id}` via autosave (DB-ENT-011) |
| Notifications | None — persistence is intentionally invisible |
| Permission checks | Rules: `isOwner(uid) \|\| isSuperAdmin()` (`firestore.rules:228-235`) |
| Related requirements | PRD-FR-015, PRD-FR-016, PRD-FR-035, PRD-FR-036 · PRD-NFR-004, PRD-NFR-011 · TRD-PERF-004 · DB-ENT-003/004/010/014/015/018 · Phase 4 |

### FLOW-005 — Parcel identification (the primary loop's first step)

| Field | Specification |
|---|---|
| Objective | Resolve a human query (erf number, address, suburb, SG26 coordinate, lat/lng, or a click) to exactly one parcel and centre the map |
| Actor | G, AU |
| Trigger | OmniSearch (`/` or Cmd/Ctrl+K), erf search field, map click, deep link `/app/parcel/:parcelId` |
| Preconditions | None for the read path |
| Starting state | Map at current camera, no `activeParcel` |
| Main path | 1 Query enters the palette. 2 Provider fan-out: Algolia index, CoCT cadastre via `/api/proxy`, OSM/geocoder, offline IndexedDB cache. 3 Ranked candidates shown. 4 Selection → `navigate('/app/map', {state:{focusErf}})` or direct drawer open. 5 `getLiveErfRecord(lng,lat,feature)` ladder runs (§ below). 6 `RightDetailDrawer` renders identity, valuation, zoning. 7 `activeParcel` seeds FLOW-006..FLOW-010 |
| Decision points | D1 Which provider wins when several return results. D2 Whether to accept a synthetic record as "identified" — today it is accepted |
| Validation | `isValidWgs84` before the ladder; otherwise `reprojectLoToWgs84` runs first and may return the hardcoded `[18.4241, -33.9249]` on invalid output (`cctOpenDataClient.ts:183`) |

```mermaid
flowchart TD
    Q["Query or map click"] --> V{"isValidWgs84"}
    V -->|"no"| PROJ["reprojectLoToWgs84 - may return a fixed default coordinate"]
    V -->|"yes"| CACHE{"LRU erfRecordCache 300 entries, 15 min"}
    PROJ --> CACHE
    CACHE -->|"hit"| DONE["Render PropertyDetail"]
    CACHE -->|"miss"| T2["Tier 2 synthetic CADASTRE_PARCELS_STORE, 6 fixtures"]
    T2 --> PX["Promise all parcel plus zoning queries via api/proxy, outSR 4326"]
    PX -->|"features returned"| DONE
    PX -->|"empty or throws"| FB["getDynamicFallbackRecord fabricates erf, street number, suburb, fixed valuation, 25 m circle"]
    FB --> FLAG["status demo, provenance synthetic-fixture-fallback"]
    FLAG --> DONE
```

| Field | Specification (continued) |
|---|---|
| Alternate paths | Parallel offline ladder in `useErfSearch`: IndexedDB (10 seed records only) → Algolia/Google → `searchCCTParcels`. Header search hands off to the map (E-8) |
| Error paths | E1 No match → the ladder still produces a *record*, so "not found" is unreachable for a click on empty ground: `getDynamicFallbackRecord` (`cctOpenDataClient.ts:591-716`) invents an erf number with `Math.random`, a suburb by lat/lng box match, a fixed valuation and a 25 m radius circle as the boundary. E2 `useErfSearch.ts:396-397` pushes `generateSyntheticErfRecord(...)` into **parsed live results**. E3 `capeTownMunicipalSearch.ts:293` labels data `'2023 GV Roll'` while the statutory year in code is FY2025. E4 `formatSg26Code` zero-pads (`types/domain.ts:310-320`) so distinct parcels can collide on one displayed code |
| Recovery paths | PROPOSED: make absence a terminal state — "no cadastral record found for this query" with the searched value echoed; never synthesise a key (PRD-BR-001). The quality suite already asserts synthetic records must carry `status:'synthetic'` (`capewise-quality.regression.test.ts:898`), so the guard exists but is bypassed on the live parse path |
| Completion state | `activeParcel` set; detail drawer open; downstream flows unlocked |
| Side effects | LRU cache write; `verified_locations` public-read checks; diagnostics entries |
| Data Read | `erfs`, `source_catalog`, Algolia index, CoCT ArcGIS REST, OSM, IndexedDB offline store |
| Data Written | None in the happy path; bookmarks/projects in the follow-on steps |
| Notifications | Search failures surface as a toast in the palette; synthetic fallback surfaces as none |
| Permission checks | `enforceSearchAccess` on `/api/search` — no token + tenantId → 401, no token + no tenant → anonymous, tenant mismatch → 403 (`authGuard.ts:148-171`). Tile and proxy endpoints have no equivalent gate |
| Related requirements | PRD-FR-008, PRD-FR-028 · PRD-BR-001, PRD-BR-004, PRD-BR-008 · TRD-INT-001, TRD-PERF-002, TRD-SEC-007 · DB-ENT-020, DB-ENT-102..104 · Phase 1 (**P0 trust defect**) |

### FLOW-006 — Draw, buffer, measure, select

| Field | Specification |
|---|---|
| Objective | Produce a spatial result (buffer, intersection, distance, area) and keep it |
| Actor | AU (guest sees the tools; saves throw — FLOW-001) |
| Trigger | Map tool strip / `DockedHUDToolbar`; Cmd shortcuts in-panel |
| Preconditions | Map canvas mounted, WebGL available |
| Starting state | No active geometry; tool mode `select` |
| Main path | 1 Choose mode — `select`, `draw`, `measure`, `buffer` are **mutually exclusive** (`DockedHUDToolbar` header invariant). 2 Draw with Mapbox GL Draw 1.5.2 + snap mode (`snapPx 15` scanning every layer id starting `layer-`) + rectangle mode (`DrawControl.tsx:221-233`). 3 `validateGeometry` runs null/type/coord-count/`turf.kinks`/bbox checks (`SpatialComputationService.ts:404-515`). 4 Buffer: `useParametricBuffer` (default 500 m) → `turf.buffer` at 64 steps, hard cap `< 50 000 m` (`spatialAnalysisBus.ts:351,397,129`). 5 Proximity: `queryNearbyFeatures:167`, `queryIntersectingFeatures:258` (true `booleanIntersects`); `queryFeaturesInPolygon:215` is centroid-only and labelled legacy. 6 `SiteMeasurementHUD` shows length/area/perimeter in m/ft/ha/acre plus coverage ratio against `selectedErfArea`, driven by `MapPage.calculateLiveMeasurement:1006`. 7 Proximity alerts fire against 10 hardcoded `CRITICAL_UTILITY_POIS` (`MapPage.tsx:458-469`). 8 Persist → DB-ENT-012/013 |
| Decision points | D1 Turf on the client vs PostGIS server-side — the server functions are PLANNED and unapplied ([02 ADR-004](./02-TECHNICAL-REQUIREMENTS.md)). D2 Whether to keep the deprecated radius path (`showLegacyRadiusPath`, localStorage `capewise:legacy-radius`, `:1396`) |
| Validation | Geometry self-intersection **only for Polygon/MultiPolygon**; no ring-closure or orphan-vertex check on this path (the stricter `assertValidGeometry` + `validatePolygonRing` lives in `ZoningEnvelopeMassingService.ts:845-910` and is used by massing, not by drawing) |
| Alternate paths | Multi/lasso/box selection modes (`useSpatialSelection.ts:75`); saved drawings re-open from `/app/drawings` |
| Error paths | E1 A topology failure throws `TopologyFailure` in the filter path (`utils/spatialFilter.ts:210-213`) — surfaced as a toast, geometry discarded. E2 Two selection-highlight render paths exist (MapPage-internal `:4901` plus lazy `SelectionHighlightLayers`) so a selection can appear twice or not at all after a tile reset. E3 Turf work runs on the **main thread**: `spatialWorkerBridge` is imported only by the unmounted `MapToolsZone` ([02 §11](./02-TECHNICAL-REQUIREMENTS.md)) |
| Recovery paths | Drawing state is local until save; a failed save leaves the geometry on canvas with no retry affordance |
| Completion state | Persisted drawing/annotation scoped to `ownerUid` + `tenantId`, and a count/area result visible in the drawer |
| Side effects | `localStorage` layer group state; vector-layer reload on `moveend` after 500 ms (`useVectorLayer.ts:557-559`); coordinate throttling `useCoordinateThrottling(lat,lng,0.00001)` (`MapPage.tsx:530`) |
| Data Read | Active vector layers, `imported_geojson` features, `erfs` tiles |
| Data Written | DB-ENT-012, DB-ENT-013, optionally DB-ENT-025 evidence and DB-ENT-011 project linkage |
| Notifications | Toasts on buffer complete, on save, on topology failure |
| Permission checks | `firestore.rules:290-305` — owner+tenant create, owner-or-tenant-admin update |
| Related requirements | PRD-FR-009, PRD-FR-014 · PRD-BR-001 · TRD-ARCH-002, TRD-PERF-003 · DB-ENT-012/013, DB-ENT-208 (P) · Phase 5 |

### FLOW-007 — Valuation, rates and zoning as one decision unit

| Field | Specification |
|---|---|
| Objective | Answer "what is this worth, what do I pay, and what can I build" for one parcel |
| Actor | AU (Valuer / Planner personas) |
| Trigger | `activeParcel` set (FLOW-005); drawer tabs; `/app/parcel/:parcelId` |
| Preconditions | Roll value and zoning resolvable — **not guaranteed** |
| Starting state | Drawer on Overview |
| Main path | 1 Statutory value read from the roll record. 2 Taxable base = `max(value − 300 000, 0)` for residential (PRD-BR-002). 3 Rate factor from `coctFY2025()` (0.0063 residential / 0.0126 commercial) — the canonical entry point. 4 `monthlyPropertyRatesZar = taxable × factor / 12`. 5 Fixed water + electricity + refuse overheads added. 6 Zoning tab: DMS2015 code, primary/consent/prohibited uses, coverage, height, FAR, three setbacks, density from `DMS_ZONING_DATABASE` (20 zones). 7 Massing preview hands off to FLOW-019 |
| Decision points | D1 Commercial vs residential classification: zoning-code membership test, not a land-use field — the industrial band has no representation at all ([01 §21](./01-PRODUCT-REQUIREMENTS.md)). D2 Which FY band applies — `COCT_VALUATION_BANDS` aliases FY2025 |
| Validation | None at this step. `zoning?`, `municipalValue?`, `marketValue?` are all optional in `PropertyDetail`, so absence is representable but not always displayed |
| Alternate paths | `/api/valuation/*` for anomaly flagging (FLOW-020 in doc 02's inventory — unauthenticated today). `/app/analytics` for area-level price per m². `TaxUDZSimulator` agent tool for UDZ scenarios |
| Error paths | E1 Unknown zoning → `'SR1'` (`PlanningScreeningService.ts:128-130`) — asserts a statutory fact that does not exist. E2 Missing area → `500` m² (`:132`). E3 Missing roll value → `2100000` while the same record is stamped `status:'live'`, `verificationStatus:'verified-source-record'` (`cctOpenDataClient.ts:759,763,775`). E4 `status:'statutory_verified'` assigned with no verification step (`useErfSearch.ts:150,371`). E5 Four inline `isCommercial ? 0.0126 : 0.0063` copies live in `server.ts` planning routes plus `LiveMvpGisCard.tsx` and the PostGIS function — the P0 TRUST debt. E6 A compliance sentence is emitted from a template (`:163 "Compliant with primary rights. Proceed to architectural elevation review."`), violating the advisory-only guardrail |
| Recovery paths | None today — a wrong figure looks authoritative. PROPOSED: every absent statutory input renders as "not recorded (source, date)", and the compliance language is replaced with "indicative rights, subject to a land-use scheme search" (TRD-SEC-007, SC items in [05 §23](./05-BACKEND-SCHEMA.md)) |
| Completion state | Analyst holds a valuation, monthly rates, zoning rights and their provenance — or should |
| Side effects | Compare tray auto-add; bookmark prompt; evidence capture in `/app/projects/:id` |
| Data Read | `erfs`, `property_data` tile source, `/api/planning/*` valuation routes, `COCT_TEMPORAL_VALUATION_BANDS` |
| Data Written | DB-ENT-015 (bookmark), DB-ENT-025 (evidence), DB-ENT-016 (deal) on user action |
| Notifications | Drawer loading skeletons; no notice when a value is fabricated |
| Permission checks | `firestore.rules:353` (`erfs` read: any authenticated; admin write) — **but tiles and planning routes are readable anonymously** |
| Related requirements | PRD-FR-010, PRD-FR-011, PRD-FR-040, PRD-FR-028 · PRD-BR-002, PRD-BR-003, PRD-BR-004 · TRD-ARCH-003 · DB-ENT-202/209 (P) · Phase 1 (**P0 integrity**) |

### FLOW-008 — Comparables, compare set and the deal pipeline

| Field | Specification |
|---|---|
| Objective | Rank comparable evidence, then track a parcel through acquisition |
| Actor | AU (Property Analyst, Acquisition Lead) |
| Trigger | Comparables tab; "Add to compare"; `/app/deals`; `/app/compare` |
| Preconditions | Parcel resolved; ≥1 comparable source reachable |
| Starting state | Compare tray empty; deals board showing fixtures banner |
| Main path | 1 Comparables computed by distance + value + date weighting → 0-100 score (`PropertyDetail.comparableSales`). 2 Add up to 4 items to the tray (`CompareTray.tsx:104`, mounted inside `<main>` so it follows across screens). 3 `/app/compare` scores with tenant-configurable weights. 4 "Add to deal" creates DB-ENT-016 with `stage: Lead`. 5 Board advances stages next/prev/direct with `stageHistory` entries. 6 Batch advance for a selection. 7 CSV / JSON / GeoJSON export (`cadastreExportService`). 8 Locate-on-map hands off (E-8) |
| Decision points | D1 Accept demo fixtures into totals — the board labels them and excludes them from production totals (`DealsPage.tsx:167,315,375,616-619`, the repo's best disclosure example). D2 Owner-only vs tenant-visible deals: rules allow tenant-member read |
| Validation | `Deal.value` numeric; `stage` constrained to the 10-value `DealStage` enum; `tenantId` fallback is hardcoded `'tenant_companya'` in `useDeals.ts:161` — a cross-tenant data-integrity hazard |
| Alternate paths | Watchlists (`/app/watchlists`) automate the same comparison against `match_logs`; the header bell is the notification route to it (`AppLayout.tsx:322-332`) |
| Error paths | E1 Empty comparable set renders as a blank list rather than "no comparable sales within threshold" (`ParcelDetailPage.tsx:189 transactions: []`). E2 Mock comparables with id `comp-mock-1` and `amenitiesCount={12} // Mocked count` are rendered in the drawer (`RightDetailDrawer.tsx:1137,1891`) indistinguishable from real ones. E3 `stageHistory` is client-writable in any order — no server-side transition check. E4 Rules permit tenant-member update of another user's deal only via `isTenantAdmin`, so a `standard_user` editing a peer's deal gets a rules denial surfaced as a generic error |
| Recovery paths | Reload re-reads Firestore; optimistic board state can diverge until refresh |
| Completion state | A ranked comparable set with sources, and a deal positioned in a stage with history |
| Side effects | `match_logs` appends (delete forbidden, `firestore.rules:345`); notifications badge count from `useNotifications` `onSnapshot` over `match_logs` (`useNotifications.ts:45-68`) |
| Data Read | `erfs`, `property_data`, `deals`, `match_logs`, `watchlists` |
| Data Written | DB-ENT-015/016/018/019 |
| Notifications | Toast on stage change; bell dot for unread match log |
| Permission checks | `firestore.rules:325-330` (owner+tenant create; owner-or-tenant-admin update **and** request tenant match) |
| Related requirements | PRD-FR-012, PRD-FR-015 · PRD-BR-003 · TRD-ARCH-003, TRD-INT-003 · DB-ENT-016/018/019 · Phase 4 |

### FLOW-009 — Area and market analytics

| Field | Specification |
|---|---|
| Objective | Move from one parcel to a place-level market picture |
| Actor | AU (Investor, Risk Analyst) |
| Trigger | `/app/analytics`; `/app/areas` → `/app/areas/:areaId`; agent "average price in X" (FLOW-014) |
| Preconditions | Regional data present |
| Starting state | Region selector at its default |
| Main path | 1 Select region. 2 Static `REGIONAL_MARKET_DATA` renders price bands and trends. 3 "AI insight" calls `geminiService` → `/api/gemini` `insights`. 4 BigQuery tab posts `/api/analytics/bigquery` and surfaces the server's `data.simulated` flag (`AnalyticsPage.tsx:910-922`). 5 Export the panel |
| Decision points | D1 Trust the benchmark: `TimeSeriesSliderHUD.tsx:97` is labelled "mock/calculated" in copy — good disclosure, but the number is still presented in a chart. D2 Whether `areaSummary` results come from live aggregation or the Gemini summary tool |
| Validation | None — the region list is a literal array |
| Error paths | E1 `/app/areas` has **no data layer at all** (`AreaIndexPage.tsx:41-45`), a disabled Filters button and a deep link to a fabricated `cbd-precinct` id. E2 `/app/areas/:areaId` shows "Not available from source" on 4 fields and static copy on 5 of 7 tabs; "Link to Project" has no `onClick` (`:114-117`); the provenance tab renders a card with `sourceId: "missing"`. E3 The Python tab is a client-side simulated terminal (`addLineWithDelay`, `setTimeout`) executing nothing (`:785,822,995,1852-1945`) |
| Recovery paths | PROPOSED: either wire `areas` to `gemini_area_summary` + `areaSummary` cache or hide the nav entry until it has data (OQ-F07) |
| Completion state | A stated market position for a geography, with a visible evidence tier — or an honest "no data connected" |
| Side effects | None persistent |
| Data Read | `REGIONAL_MARKET_DATA`, `/api/analytics/*`, `/api/gemini`, cached `areaSummary` (planned) |
| Data Written | Nothing in the current path (a real implementation would write `gis_reports`) |
| Notifications | Skeletons ×11; error strings in 12 places; no toast on simulated results |
| Permission checks | `/api/analytics/*` has no detectable guard; `/api/gemini` is rate-limited but not authenticated — see [02 §12](./02-TECHNICAL-REQUIREMENTS.md) |
| Related requirements | PRD-FR-018, PRD-FR-028 · PRD-BR-004 · TRD-INT-004, TRD-INT-002 · DB-ENT-029 · Phase 5 |

### FLOW-010 — Export a dossier and seal the evidence

| Field | Specification |
|---|---|
| Objective | Hand somebody else the decision, with sources and unknowns attached |
| Actor | AU (Due Diligence Lead), SA |
| Trigger | `ExportDataModal`, dossier panel, PDF button on parcel detail, report generator |
| Preconditions | An analysis with at least one parcel |
| Starting state | Export modal with scope selector |
| Main path | 1 Choose scope: drawings / selected-parcel / active-layers. 2 Choose format: `geojson \| kml \| csv` (`ExportDataModal.tsx:73,214-226`). 3 For CSV: BOM + RFC4180, headers `Longitude (EPSG:4326)` / `Latitude (EPSG:4326)` (`cadastreExportService.ts:126-127`). GeoJSON carries `datum: 'WGS84 / EPSG:4326'` (`:337`); JSON carries `spatialReference` (`:387`). 4 For a dossier: `ReportGeneratorPanel` + `dossierPdfService` (pdf-lib) → `gis_reports` record. 5 Map snapshot: `canvas.toDataURL('image/png')` + synthetic anchor click, which requires `preserveDrawingBuffer: true` (`MapPage.tsx:3495-3508,4486`) |
| Decision points | D1 Whether an export is a convenience download or an *evidentiary artefact* — the product claims the latter ([01 PRD-GOAL-003](./01-PRODUCT-REQUIREMENTS.md)). D2 Print path: `window.print()` on planning (`PlanningPage.tsx:1135`) vs no print stylesheet for the map |
| Validation | Attribute presence only; no completeness or provenance check before export |
| Alternate paths | Deals-board export (FLOW-008); compare-page CSV (`ComparePage.tsx:146-158`) |
| Error paths | E1 `active-layers` scope **emits fabricated features** into the file (`ExportDataModal.tsx:157-198`) — the hardcode list in [02 §10](./02-TECHNICAL-REQUIREMENTS.md) of synthetic map layers exports as if it were data. E2 KML writer interpolates `<name>${name}</name>` **unescaped** (`utils/geoExport.ts:107+`) — markup injection into a downstream GIS tool. E3 The dossier contains no hash/seal step, so a printed figure cannot be verified against the roll that produced it |
| Recovery paths | None needed for the download; PROPOSED: content-hash the dossier payload and print the hash (DB-ENT-204 planned `evidence` table is the natural home) |
| Completion state | A file the analyst can defend, or today a file that mixes live, cached and synthetic content without labels |
| Side effects | `gis_reports` document; browser download |
| Data Read | Drawings, active layers, `PropertyDetail`, evidence records |
| Data Written | DB-ENT-029 |
| Notifications | Toast on success; none on partial data |
| Permission checks | `firestore.rules:417` report read = owner or super_admin |
| Related requirements | PRD-FR-025, PRD-FR-028 · PRD-BR-003, PRD-BR-004 · TRD-INT-005 · DB-ENT-029, DB-ENT-025, DB-ENT-204 (P) · Phase 5 |

### FLOW-011 — Work objects: project, task, note, observation, lead

| Field | Specification |
|---|---|
| Objective | Turn an analysis into a durable container that a team can pick up |
| Actor | AU |
| Trigger | `/app/projects` create; dashboard quick-create; "Add to project" from parcel/bookmark; `/app/tasks`; `/app/parcel/:id` tabs |
| Preconditions | Session with a tenant |
| Starting state | Empty list or an existing project |
| Main path | 1 `createProject` writes DB-ENT-011 with `ownerUid` + `tenantId`. 2 Open `/app/projects/:projectId` (4 tabs: overview, evidence, findings, attachments). 3 Add evidence → DB-ENT-025; upload an image via FLOW-016. 4 Tasks: create, subtask, drag-reorder (`dnd-kit`) → DB-ENT-017, owner-scoped. 5 Notes/observations/leads on the parcel screen write **two stores at once** — Firestore DB-ENT-031..033 and Postgres DB-ENT-102..104 via `/api/db/*` |
| Decision points | D1 Is a "workspace" a separate object from a project? `WorkspacesPage` models tenants-as-workspaces (`WorkspaceRecord` local interface, `:41-50`) while `saved_projects` is the real container — one entity, two vocabularies (OQ-F08). D2 Attach evidence to the project or to the parcel |
| Validation | Client form checks; `propertyId` is a free-text erf/parcel string in Postgres with no FK to a parcel master (DB-CON in [05 §8](./05-BACKEND-SCHEMA.md)) |
| Alternate paths | Deep link from `/app/map` project toggle; `useAutoSaveProjectMap` persists the map state into the project every 2 000 ms |
| Error paths | E1 Delete is two awaits with no transaction: Firestore doc then SQL row (`src/db/operations.ts:259-271`) → ghost row on partial failure (DB-TXN-002). E2 `ProjectDetailPage` seeds a **fixed fixture** (`propertySampleProps`, Erf 1029 / R1,450,000 / 480 m², `:207-214`) and the findings tab hardcodes `projectId \|\| 'proj-default'` and `propertyId="wcgp-1029"` (`:542-546`) — evidence can be filed against a synthetic project. E3 `/app/projects/new` from the parcel page is a broken route (§4.8). E4 Tasks have zero inbound navigation, so the object exists but is undiscoverable |
| Recovery paths | List refetch; no undo for delete |
| Completion state | A project with parcels, evidence, notes and tasks visible to the tenant |
| Side effects | `property_attachments` metadata; audit entries on admin actions |
| Data Read | `saved_projects`, `tasks`, `project_evidence`, `property_notes`, `field_observations`, `property_leads` |
| Data Written | DB-ENT-011/017/025/026/031/032/033 + DB-ENT-102/103/104 |
| Notifications | Toast on create/save/delete |
| Permission checks | Projects owner+tenant create, owner-or-tenant-admin update (`firestore.rules:282-287`); tasks owner-only read/write (`:333`); notes/observations/leads tenant-or-owner (`:433-449`) |
| Related requirements | PRD-FR-013, PRD-FR-017, PRD-FR-019 · PRD-BR-005, PRD-BR-007 · TRD-ARCH-002, TRD-ARCH-004 · DB-ENT-011/017/025/031..033 · Phase 4 |

**Scoped amendment — 2026-10-17, ProjectDetailPage only:** The fixed project evidence,
findings, Erf 1029 report preview, and automatic verification-success toast described in
E2 have been removed. New projects start without synthetic findings. The evidence tab
reads existing project uploads through `useProjectEvidence`, labels them unverified, and
shows load errors separately from an empty library. Finding synthesis, agent verification,
report preview and publication preflight remain visibly unavailable until a real parcel
binding and persisted verification records exist. The owner explicitly selected this
bounded repair instead of implementing a new evidence/report persistence workflow.
Existing upload controls remain; no collection schema, rules, tariff or authorization
contract changed. Browser checks covered an empty QA-owned project, persisted-media
loading after refresh, blocked finding/report actions, and mobile header layout. This
amendment does not promote the broader report pipeline, storage upload or other historical
FLOW-011 claims to verified status.

### FLOW-012 — Tenant administration (members, roles, settings, consent)

| Field | Specification |
|---|---|
| Objective | A `tenant_admin` manages who is in the organisation and what it may do |
| Actor | TA (intended), AU (reaches every screen) |
| Trigger | Sidebar "Tenant Admin Suite" after flipping `browseMode` to admin |
| Preconditions | `tenant_admin` claim |
| Starting state | `/app/tenant-dashboard` |
| Main path | 1 Flip browse mode (footer toggle, admins only, `CollapsibleSidebar.tsx:265-301`). 2 `/app/team` lists members (`getTenantUsers`). 3 `/app/team/invite` submits email + role. 4 `/app/roles` creates/edits a custom role with permission toggles. 5 `/app/settings` edits org fields, security toggles, privacy, API keys, logo. 6 Analytics consent for POPIA is a settings decision consumed by `ga4AnalyticsHelper` |
| Decision points | D1 Which role vocabulary applies — see the error paths. D2 Whether the permission bitmask is meaningful (`calculatePermissionsMask` ignores unknown ids) |
| Validation | `server.ts:6999-7002` allowlist on the role string; rules pin `role`, `isSuperAdmin`, `tenantId` on self-update but **not** `roles[]`, `superadmin` or `crudPermissions` (`firestore.rules:205-210,218-223`) — those three are unpinned and currently inert because nothing reads them |
| Alternate paths | SA path: `/app/admin-users` → `/api/admin/sync-user-roles`, `/api/admin/fix-user-mismatch` |
| Error paths | E1 **A real `tenant_admin` cannot use the tenant pages.** `TenantAddUserPage.tsx:73`, `TenantUserRolePage.tsx:97` and `TenantRoleEditPage.tsx:136` gate on `profile?.role ∈ {owner, admin}` (or `owner` only) — values no claim-writing endpoint ever produces. The legitimate admin is blocked; a user with a fabricated profile claiming `owner` is not. E2 `TenantUsersPage.tsx:136` compares `profile?.role === 'superadmin'` — dead branch, so the global team view never runs. E3 **Four divergent permission catalogues**: `src/lib/tenancy.ts:68-78` (canonical, 8 ids, bitmask), `TenantPermissionsPage.tsx:39-62` (invents `run_analysis`, `verify_osint`, `edit_settings`; omits 4 real ids), `TenantRoleEditPage.tsx:59-78` (24 entries; 16 colon-form ids silently dropped by the mask), `SuperAdminRolesPage.tsx:41-70` (`read:all_tenants`, `bypass:isolation` — enforced nowhere). E4 `removeMemberFromTenant` sets `tenantId: null, role: null` — denied by rules unless SA, surfaced as a generic error. E5 API keys in `/app/settings` are `useState`-only, minted with `Math.random().toString(16)` ×28 under a `cw_live_` prefix (`:118,208-214`) and never honoured server-side; "revoked" is a state filter. E6 Logo upload produces a `FileReader` base64 preview that is never persisted (`:125`). E7 `CreateUserModal` sends `Bearer undefined` → always 401 (§7.1) |
| Recovery paths | None. The screens present success states for writes that rules rejected |
| Completion state | Members and roles configured — achievable only via the SA sync endpoints or direct Firestore by an SA today |
| Side effects | `auditLogs` entries (any tenant member may create, none may update — `firestore.rules:260-265`) |
| Data Read | `tenants/{t}`, `tenants/{t}/roles`, `user_profiles`, `users` |
| Data Written | DB-ENT-005..008, DB-ENT-001/002 |
| Notifications | Toasts on save; inline error text only for gate failures |
| Permission checks | Rules: `isTenantAdmin(t)` for roles/config/update; create tenant = SA only. Server: `/api/admin/*` behind `adminRequireRole`. **Route-level: none** |
| Related requirements | PRD-FR-005, PRD-FR-022, PRD-FR-026, PRD-FR-038 · PRD-BR-005, PRD-BR-006, PRD-BR-009 · TRD-SEC-002, TRD-SEC-003, TRD-SEC-008 · DB-ENT-005..009/027 · Phase 3 |

### FLOW-013 — Impersonation and support access

| Field | Specification |
|---|---|
| Objective | An administrator reproduces a user's exact view to diagnose a report |
| Actor | SA (and TA within its own tenant, server-enforced) |
| Trigger | "Impersonate" on `/app/admin-users` or `/app/team` |
| Preconditions | Verified `super_admin` or `tenant_admin` claim |
| Starting state | Admin session, general browse mode |
| Main path | 1 `impersonateUser(targetUid)` → `POST /api/auth/check-user-exists` → `POST /api/auth/impersonate`. 2 Server resolves identity claims-first (`server.ts:7928-7933`); `!isSuper && !isTenantAdmin` → 403 (`:7936-7939`); auto-provisioning only for SA (`:7945-7951`); a TA must match the target's `customClaims.tenantId` (`:7963-7967`). 3 `impersonation_logs` written via Admin SDK (`:7969-7973`). 4 `createCustomToken(targetUid, {impersonatedBy, impersonatorRole, tenantId, role: targetClaims.role \|\| 'user'})` (`:7976-7983`). 5 Client `signInWithCustomToken` — a **full session swap**. 6 `ImpersonationBanner` renders in the shell (`AppLayout.tsx:220`) |
| Decision points | D1 Read-only? `isReadOnly` is a **client boolean** keyed on the impersonator's role (`ImpersonationContext.tsx:88`); no server enforces read-only, so write ability is the *target's* claims. D2 Whether an SA may impersonate to view a map at all — the SA map barrier (FLOW-019) pushes support toward impersonation as the only working path, generating audit noise |
| Validation | Claims check server-side; no re-authentication step (no step-up), no expiry, no per-session consent record |
| Alternate paths | Tenant switcher (`TenantSwitcher.tsx:140-207`) is effectively impersonation of a *tenant* rather than a user: it POSTs `/api/onboard` with the target `tenantId` and re-mints claims — with no membership check and no audit entry |
| Error paths | E1 The audit UI renders **fabricated rows** because `impersonation_logs` has no `firestore.rules` match and is therefore unreadable by any client, including an SA (`ImpersonationLogsPage.tsx:61-76`) — and the fallback rows contain a personal email address committed in source. E2 The browser-side audit path (`auditService.logAction`) performs no direct Firestore write: it requires an authenticated session and POSTs to `POST /api/admin/audit-log`, throwing on a missing session or a non-2xx response (`AuditService.ts:72-100`); the route stamps actor identity, role, `req.ip` and user agent from the verified token/request, so the client `ipAddress` field is unused, and it answers HTTP 500 when the entry was not persisted (`server.ts:2885-2958`). E3 `stopImpersonation` mints a bare token for the admin, relying on stored claims; if the admin abandons the session mid-flight, nothing revokes it (`revokeRefreshTokens` is only called by `/api/admin/force-password-reset`) |
| Recovery paths | Banner "Exit impersonation" → token swap back; a hard reload lands on the restored session |
| Completion state | Admin saw the target's UI; a trustworthy audit record **should** exist |
| Side effects | Full session replacement; claims cache rewritten |
| Data Read | `user_profiles/{target}`, `impersonation_logs` (unreadable) |
| Data Written | `impersonation_logs` (server), audit log docs (server route; client POST) |
| Notifications | Banner while active; toast on start/end (client-generated) |
| Permission checks | Server 403 unless SA or same-tenant TA; client banner only |
| Related requirements | PRD-FR-006, PRD-FR-027 · PRD-BR-005 · TRD-SEC-006, TRD-OBS-002 · DB-ENT-034/035/008 · Phase 3 |

### FLOW-014 — Ask the spatial agent (and the MCP path)

| Field | Specification |
|---|---|
| Objective | Answer a natural-language spatial question with evidence, not prose |
| Actor | AU in the rail; XA over MCP |
| Trigger | Typing into `UnifiedIntelligenceRail`; or an external MCP client |
| Preconditions | In-app: a session. MCP: a credential (or nothing, outside production — see error paths) |
| Starting state | Empty rail, no active run |
| Main path | 1 `POST /api/agent/stream` (or `/api/agent/run` for a single JSON reply). 2 Server constructs the engine per request and resolves `ctx = {userId, tenantId, sessionId, traceId, budgetRemainingCent}`. 3 Dual-mode planner: deterministic slot/regex parser first, `gemini-3-flash-preview` JSON-DAG fallback. 4 DAG validator rejects plans over 8 steps. 5 Loop executes planned steps, each calling a registry tool (15 tools in-app; 6 on the MCP surface). 6 SSE frames `run_start`, `step_start`, `evidence_captured` (dedupe-novel ids only), `step_complete` (full result), `done`, or `error` with code `LOOP_EXECUTION_FAILURE` (`loop.ts:103,119,153,170,206,216`). 7 Rail renders steps plus an answer carrying an evidence tier or `[general knowledge]` |
| Decision points | D1 Deterministic vs LLM plan. D2 Which tool answers — `parcel_lookup` throws when `deps.parcelLookup` is missing (`parcelLookup.ts:82`), so a plan that includes it fails that step. D3 Whether to write evidence to `project_evidence` |
| Validation | A missing `$step` reference **fails fast** — the engine never fabricates input (D9). Zod schemas on all 6 MCP tools. `assertValidCoordinates` rejects Null Island at \|·\|<0.001 for MCP tools 2/3/5/6 (`capewiseMcpServer.ts:81-101,259,342,489,547`) |

```mermaid
sequenceDiagram
    participant U as Analyst
    participant R as Intelligence Rail
    participant S as Express api/agent/stream
    participant E as agent-core loop
    participant T as Tool registry
    participant X as Upstream data
    U->>R: "buffer 800m around Erf 1029"
    R->>S: POST with bearer idToken
    S->>E: createEngine, ctx budget 200 cent
    E-->>R: SSE run_start
    loop up to MAX_STEPS 8
        E-->>R: step_start
        E->>T: tool call
        T->>X: ArcGIS, OSM, STAC, Algolia
        X-->>T: features
        T-->>E: result plus evidence tier
        E-->>R: evidence_captured, step_complete
    end
    E-->>R: done with answer
    R->>R: read data lines only, render answer
```

| Field | Specification (continued) |
|---|---|
| Alternate paths | `/api/gisAgent` (legacy single-shot) is still called from `MapPage.tsx:3471`. `/api/gemini` actions `parseQuery`/`chat`/`insights`/`areaSummary` bypass the agent loop entirely. `PlanningAgentRuntime` is a second deterministic, non-LLM runtime |
| Error paths | E1 **Budget is decorative**: all 15 tools declare `costEstimateCent: 0` and the server hardcodes `budgetRemainingCent: 200` with no per-tenant lookup (`server.ts:4919,5106`), so `totalCostCent` is always 0 and D8/D20's pre-execution estimator cannot trip. E2 The `> MAX_STEPS` overflow badge is unreachable (plans are pre-sliced and validated). E3 `loop.ts:141` discards `reservation.allowed` and `governor.rollback()` has no caller — a latent leak masked by zero costs. E4 The client reads only `data:` lines and ignores `event:`/`id:` (`UnifiedIntelligenceRail.tsx:231-232`), has no reconnect, and `activeRunId` is written but never read — the server's `Last-Event-ID` replay buffer (`server.ts:4966-4971,5002-5006`) is **built and unused**. E5 TTL pruning runs only when a new stream is created, so replay-only requests never free sessions. E6 `reasoning_token` is declared in the event union but emitted by nothing. E7 **MCP auth is optional outside production** and accepts a plaintext hardcoded dev key literal (`server.ts:5138-5141`); the key may also be passed as a URL query parameter (`:5135`), which intermediaries log. No tenant scoping exists inside any MCP tool — results are global, and upstream errors leak raw messages to the client (`:309,381,517,577`). E8 MCP `get_property_dossier` **invents identity** when unresolved (`erf '1029'`, `Cafda Village, Retreat`, `SR1`, `R1,450,000`, `:280-284`) and `search_parcels` falls back to the same synthetic fixture set |
| Recovery paths | PROPOSED: wire the existing replay buffer (send `Last-Event-ID`, reconnect on drop); put the `budgetRemainingCent` behind a per-tenant value and give tools real costs before claiming cost control (D8/D20) |
| Completion state | A streamed, step-visible answer whose numbers each carry a tier — or an answer whose numbers came from a fixture |
| Side effects | In-memory `agentRunSessions`; SSE keep-alive every 15 000 ms; `project_evidence` write if the user saves |
| Data Read | Agent tool sources: CoCT ArcGIS, OSM/Overpass, STAC/Sentinel-2, Algolia, solar/air-quality, Gemini |
| Data Written | `project_evidence`, `ai_configurations` (admin), diagnostics |
| Notifications | Step badges in the rail; error frame renders a retryable message |
| Permission checks | `requireAuth` on `/api/agent/*` — **absent today**; MCP accepts no credential outside production |
| Related requirements | PRD-FR-020, PRD-FR-021, PRD-FR-022, PRD-FR-028 · PRD-BR-003, PRD-BR-004 · TRD-INT-002, TRD-SEC-005, TRD-SEC-007 · DB-ENT-025/027/028 · Phase 6 |

### FLOW-015 — Platform administration

| Field | Specification |
|---|---|
| Objective | Operate the whole multi-tenant platform: tenants, users, roles, audit |
| Actor | SA |
| Trigger | Sidebar Group A; root aliases `/admin-*` |
| Preconditions | `super_admin` claim (not enforced at route level) |
| Starting state | `/app/admin-dashboard` (index redirect target when `browseMode === 'admin'`) |
| Main path | 1 Read platform diagnostics. 2 `/app/admin-tenants` CRUD tenants. 3 `/app/admin-users` list, impersonate, sync claims (`/api/admin/sync-user-roles`, `/api/admin/fix-user-mismatch`). 4 `/app/admin-roles` shows the canonical role matrix. 5 `/app/admin-impersonation-logs` searches the audit. 6 `/app/workspaces` allocates seats. 7 Diagnostics Lab `/app/verification` runs RBAC/tenant-isolation/OSINT/analytics assertions and compiles a role mask |
| Decision points | D1 Which admin screen is authoritative for tenants: `TenantsPage` (direct Firestore) vs `WorkspacesPage` (also direct Firestore, different shape) vs `/api/register-tenant` (server) — three write paths, one collection. D2 Whether `/app/verification` is a product feature or an internal QA tool ([01 §24](./01-PRODUCT-REQUIREMENTS.md)) |
| Validation | Server: `adminRequireRole` on `/api/admin/*` (`server.ts:484`). Client: mixed and partly dead |
| Alternate paths | `soft-delete` manager, `UserAuthSqlMismatchPanel`, `FirebaseAuthUsersTable`, `SuperAdminAuditDashboard` — each render-gated `if (!isSuperAdmin) return null` |
| Error paths | E1 `TenantsPage` sets `loading = true` (`:61`) and returns before clearing it for non-SAs (`:82`) → an **infinite spinner** for anyone else, rather than an access-denied screen. E2 `SuperAdminDashboard` gates only the log fetch, so the layout and affordances render for everyone, and its four headline KPIs are static literals (4 tenants / 28 users / 412 meters / 98.4 %) because `setStats` is never called (`:63-68,136-139`). E3 Read failures substitute **fabricated rows** in three of six admin screens (`:87-92`, `:94-98`, `:70-73`). E4 The seat write path in `WorkspacesPage` is dead-guarded (§4.5) and masks a rules denial as "Saved (Local)". E5 `/api/admin/sync-user-roles` with no `targetUid` rewrites claims for up to 1 000 accounts serially with no confirmation and no audit record (`server.ts:7786-7847`). E6 `CreateUserModal` cannot succeed at all (`Bearer undefined`) |
| Recovery paths | Manual reload; no idempotency keys on the bulk sync |
| Completion state | Platform config correct — realistically, an admin needs direct Firestore or server access to achieve it |
| Side effects | Claim rewrites; `diagnostics` writes; tenant doc updates |
| Data Read | `tenants`, `users`, `user_profiles`, `impersonation_logs`, `diagnostics`, `/api/admin/user-mismatch-report` |
| Data Written | DB-ENT-001/002/005/034/035/037 |
| Notifications | Toasts on save; no alert on bulk claim rewrite |
| Permission checks | Server role middleware; rules for direct writes; **no route guard** — the reachable-by-anyone problem in §7.2 |
| Related requirements | PRD-FR-027, PRD-FR-003, PRD-FR-029 · PRD-BR-005, PRD-BR-006 · TRD-SEC-002, TRD-SEC-003, TRD-SEC-006 · DB-ENT-005..009/034/035 · Phase 3 |

### FLOW-016 — Import a layer and upload a file

| Field | Specification |
|---|---|
| Objective | Get tenant-owned geospatial data and documents into the workspace |
| Actor | TA/AU |
| Trigger | Open-data portal import; attachment upload on a project; avatar upload on profile |
| Preconditions | Authenticated (except the avatar path's storage target, see errors) |
| Starting state | No imported layer; no attachment |
| Main path | 1 **GeoJSON import**: parse → validate topology → write `imported_geojson/{layerId}` then chunked `features/{featureId}` → render as a tenant vector layer served by `/api/tiles/:layerId/{z}/{x}/{y}.pbf` and `/api/layers/*`. 2 **Binary upload**: `POST /api/storage/azure/sas` (Firebase ID-token gated, confined to `users/{uid}/`) → browser `PUT` direct to the private Azure container → record metadata in `property_attachments`. 3 `useStorage` abstracts the provider; `VITE_STORAGE_PROVIDER=azure` is mandatory in production builds because the Firebase Storage bucket is not provisioned |
| Decision points | D1 Which storage provider — Firebase path exists but cannot succeed, so auto-fallback is a dead branch. D2 Whether a layer is tenant-wide or owner-private (`ownerId` check at `firestore.rules:378`) |
| Validation | `useVectorSchemaValidation` attribute check (`ActiveVectorLayer.tsx:92-99`); placeholder-rectangle filter drops axis-aligned 5-point rings > 0.01° (`:108-126`); SAS confinement to `users/{uid}/` is the server-side boundary |
| Alternate paths | `/api/process-geojson` for server-side parsing; `openaerialmap`/`nasa-gibs` raster sources; contours layer expects `/api/tiles/contours/...` which has **no matching route** and therefore returns 204 |
| Error paths | E1 Feature writes are tenant-admin-only, so an AU import creates the layer doc and fails on features — partial layer. E2 **Avatar upload bypasses the storage abstraction**: `ProfilePage.tsx:120-124` calls `ref(storage, 'avatars/{uid}/…')` + `uploadBytes` directly against `firebase/storage`, outside the documented `users/{uid}/{namespace}/` convention and against a bucket that is not provisioned — so it fails in production. E3 A blob PUT that succeeds but whose metadata write fails leaves an unreferenced blob (DB-TXN-003). E4 `storage.rules` is 26 lines and grants no authenticated user any write (`storage.rules:14-25`) — so the direct Firebase path is doubly dead; the Azure SAS path is the only working upload. E5 Large imports have no chunking progress UI |
| Recovery paths | Re-upload; no resume, no dedupe |
| Completion state | A tenant layer rendered on the map with a source record, or an attachment listed on the project |
| Side effects | `Cache-Control: public, max-age=300` on generated tiles — a **cross-tenant leakage surface** for tenant layers, because the tile route has no identity check |
| Data Read | `imported_geojson`, Azure container, `source_catalog` |
| Data Written | DB-ENT-023/024/026, Azure blobs |
| Notifications | Toast on success; silent on partial failure |
| Permission checks | `firestore.rules:375-383`; `/api/storage/azure/sas` token-gated; tile route: none |
| Related requirements | PRD-FR-023, PRD-FR-024 · PRD-BR-005, PRD-BR-007 · TRD-INT-007, TRD-SEC-004 · DB-ENT-023/024/026 · Phase 5 |

### FLOW-017 — Health, offline, degraded and recovery

| Field | Specification |
|---|---|
| Objective | Keep working, or say plainly what is unavailable |
| Actor | AU/G; SYS |
| Trigger | Network loss, upstream outage, slow API |
| Preconditions | Prior visit for cache warmth |
| Starting state | Shell mounted, `ConnectionHealthContext` polling |
| Main path | 1 Context probes `/api/health` plus dependency status and assigns `operational \| degraded \| offline` (`ConnectionHealthContext.tsx:138-216`). 2 Shell shows the offline strip (`AppLayout.tsx:213-218`) and a connectivity badge (`:290-315`). 3 Firestore errors route through `safeFirestore` (quota/unavailable flags, no hot loops). 4 Offline cadastre reads come from IndexedDB (`offlineCadastreService.ts` — 10 seed records only). 5 `npm run smoke` probes the deployed API after release |
| Decision points | D1 Show cached data labelled as cached vs an empty map — the cache path does not label. D2 Retry vs back off: `isQuotaExceeded`/`isUnavailable` avoid hot loops, but there is no generic retry policy |
| Validation | Payload bounds and timeouts on most upstream fetches; measured exceptions exist (Earth Engine tile proxy has no timeout) |
| Alternate paths | Service worker cached shell; localStorage map session |
| Error paths | E1 The "Syncing Gateways…" indicator is **unreachable**: `isAnyChecking` tests `status === 'checking'` and nothing ever assigns it (`AppLayout.tsx:110,134-136` vs `ConnectionHealthContext.tsx:55-101`). E2 `EnvWarningBanner` is implemented but never mounted (`main.tsx:153`), so a missing Google Maps key produces a blocking message rather than a guided fix. E3 Chunk-load failures are special-cased as "Network Error" in the global boundary — accurate but terminal, with a reload only. E4 Traffic overlay is a hardcoded 1×1 transparent PNG (`server.ts:4485-4489`), so "traffic" renders as an empty layer with no unavailability notice. E5 `firestore` offline queue behaviour with out-of-order replay is TBD (OQ-F06) |
| Recovery paths | Automatic on reconnect for health state; manual reload for the boundary; `auth-required` event for token failures |
| Completion state | The user knows which numbers on screen are current, cached, degraded or absent |
| Side effects | IndexedDB writes; `diagnostics` docs (any authenticated create) |
| Data Read | `/api/health`, IndexedDB, tile cache (dead — `MapContainer.tsx` unmounted) |
| Data Written | DB-ENT-037 |
| Notifications | Offline strip, badge, toasts on upstream fallback (`{fallback:true}` 200s) |
| Permission checks | None required; `/api/health` is dependency-free and public by design |
| Related requirements | PRD-FR-037, PRD-FR-029, PRD-FR-034 · PRD-BR-004 · TRD-OBS-001, TRD-REL-001, TRD-REL-003 · DB-ENT-037 · Phase 2 |

### FLOW-018 — Planning workflows (rezoning, heritage, library)

| Field | Specification |
|---|---|
| Objective | Produce a statutory application draft or a heritage determination for a parcel |
| Actor | AU (Urban Planner, Land Surveyor) |
| Trigger | `/app/planning` studio tabs; `/app/rezoning-wizard`; `/app/heritage`; `/app/library` |
| Preconditions | A parcel; the DMS2015 zone table loaded locally |
| Starting state | Wizard seeded with a hardcoded example (Erf 2415, Claremont, SR1 → GR2, `RezoningWizard.tsx:69-88`) |
| Main path | 1 Step 1 Cadastre & Baseline: `handleErfLookup` → `searchCCTParcels`. 2 Step 2 Proposed Rights: coverage %, height, FAR, setbacks; departures computed from `calculateStatutoryBulk` (`:90-102`). 3 Step 3 Departure Analysis: read-only gap table. 4 Step 4 SPLUMA principles: five free-text fields. 5 Step 5 "AI Motivation Draft". 6 Terminal button "Complete & Export Summary". 7 Separately, `PlanningPage` runs 11 studios (MCDA housing ranking, infrastructure simulation, report generate/cancel, print) |
| Decision points | D1 Whether the wizard is a draft tool or a submission tool — it is neither persisted nor exportable. D2 Whether `heritage` grading is a heuristic or a spatial determination |
| Validation | Extent/setback arithmetic against `DMS_ZONING_DATABASE`; nothing validates the free-text SPLUMA answers |
| Alternate paths | `/app/planning/wizard` is a duplicate mount of the same component; `PlanningScreeningService` runs the same statutory logic for the drawer |
| Error paths | E1 **Step 1 can never succeed**: `searchCCTParcels` resolves a `{type:'FeatureCollection', features:[…]}` object, and the wizard tests `parcels.length > 0` (`:106-107`) → the else-branch toast always fires. `HeritagePage.tsx:91` is worse: no `await` before `parcels[0]`. The correct consumption pattern exists elsewhere (`useErfSearch.ts:288`, `capewiseMcpServer.ts:184`). E2 Step 5's "AI" draft is a template literal inside `setTimeout(…, 600)` with no API call anywhere in the file (`:127-161`) and hardcodes the sentence "Rezoning from SR1 to GR2" regardless of the user's inputs (`:136`). E3 The claimed **step 6 does not exist** — the header advertises six steps, the stepper has five (`:180-205`), and the terminal button emits a toast saying "Rezoning Dossier Saved — Application parameters stored in project" with **no write in the file** (`:521-527`). E4 Heritage screening is a 6-suburb substring test plus `extent > 5000`, with no HPOZ geometry intersection, and shows a seeded Bo-Kaap result before any search (`:63-82`). E5 `PlanningPage` falls back to `CADASTRE_PARCELS_STORE[0]` — 6 synthetic fixtures — so the "top-25 housing MCDA" ranks at most 6 fake parcels (`:154-190`). E6 `PlanningScreeningService` unknown zoning → `'SR1'`, missing area → `500` m², and a template compliance sentence (`:128-163`) |
| Recovery paths | None; the toast claims success |
| Completion state | A departure schedule the planner can act on — currently only on screen, never in a record |
| Side effects | Report generation for planning studies writes `gis_reports` |
| Data Read | `DMS_ZONING_DATABASE`, `COCT_HERITAGE_BOUNDARIES` (registry, unused by the heritage page), cadastre fixtures, `/api/planning/*` (15 routes, 0 guarded) |
| Data Written | `participatory_submissions` (DB-ENT-030) via the moderated path; nothing from the wizard |
| Notifications | Toasts on each wizard step; none warn that nothing is saved |
| Permission checks | Wizard: authenticated tenant member. Submissions: tenant read, `tenant_admin`/SA write moderation (`firestore.rules:425-430`) |
| Related requirements | PRD-FR-030, PRD-FR-031, PRD-FR-032, PRD-FR-010 · PRD-BR-002, PRD-BR-003, PRD-BR-010 · TRD-ARCH-003, TRD-SEC-007 · DB-ENT-030 · Phase 7 |

### FLOW-019 — 3D massing, oblique and the cadastral cache

| Field | Specification |
|---|---|
| Objective | See the building envelope a zoning code implies, in 3D, and offline |
| Actor | AU (Urban Designer); SA is blocked |
| Trigger | `/app/map3d`; massing panel on `/app/map`; zoning-envelope layer |
| Preconditions | `VITE_GOOGLE_MAPS_PLATFORM_KEY` for the photoreal path; WebGL2 |
| Starting state | 2D MapLibre canvas |
| Main path | 1 `ZoningEnvelopeMassingService` resolves the zone (20 DMS2015 base zones) and builds `createZoningEnvelopeFeature` with extrusion props (`height`, `baseHeight: 0`, `color: #0e98d9`, `opacity: 0.45`, `edgeColor: #0284c7`, `edgeWidth: 2.5`). 2 `calculateBuildableFootprint` insets by `effectiveSetback = (street + common) / 2` using a negative Turf buffer, picks the largest polygon, flags `isConstrained` when buildable < 30 m² or sterilised ≥ 75 %, and returns one of 8 documented degradation shapes. 3 Camera config switches 45° pitch (3D) or pitch 0 with a 650 ms transition (2D). 4 Fill-extrusion + line layers render on MapLibre (`MapPage.tsx:5441-5462`). 5 `/app/map3d` hands the viewport to Google Maps `CoreMapViewer` (`APIProvider` mounted there, `:80`) and hides the MapLibre canvas with `display: none` |
| Decision points | D1 MapLibre extrusion vs Google photoreal — they are different products with different failure modes. D2 Whether an SA should be locked out at all |
| Validation | `assertValidGeometry` + `validatePolygonRing` (≥4 points, closed ring) with typed errors `SpatialThresholdFailure` / `SpatialBoundaryFailure` / `ZoningEnvelopeGeometryError` (`:845-910`); `validateCoordinateTuple` Null-Island at \|·\|<1e-7 (`:817-839`) — a **third** threshold value |
| Alternate paths | DEM hillshade from `s3.amazonaws.com/elevation-tiles-prod/terrarium` (terrarium encoding, maxzoom 15); Earth Engine historical raster proxy; offline cadastre IndexedDB |
| Error paths | E1 **Super admins are blocked from both flagship GIS surfaces** — "SuperAdmin 3D Map Barrier Mode" (`Map3DPage.tsx:124-155`) and a near-duplicate in `MapPage.tsx:3598-3640` — labelled "System Invariant Enforced" with no spec reference (OQ-F09). E2 A missing Google key renders a blocking "3D map unavailable" message rather than degrading to 2D (`CoreMapViewer.tsx:70-78`). E3 `avgElevation` / `maxSlope` answer "Unavailable — Earth Engine terrain computation not implemented" (`server.ts:5333-5342`) — honest, but it is a sold capability. E4 Terrain heights come from OSM only. E5 The offline ladder reads IndexedDB with **10 seed records**. E6 `pmtiles://` protocol is registered but no source uses it and no `.pmtiles` file exists — Decision D18's hybrid tiling is aspirational. E7 Six map-adjacent modules are unwired (`useVectorTileCache`, `useGoogleMapTiles`, `MapContainer` + tile cache, `MapController`, `ObliqueViewer`, `BaseMapToggle`), so the planned offline tile cache and the Google session-tile path have no consumer |
| Recovery paths | 2D fallback must be the default; today it requires the user to navigate away |
| Completion state | A massing envelope with a stated buildable area and its constraint reason |
| Side effects | Camera state persistence (FLOW-004); Google Maps session tokens (`/api/maps/session`) |
| Data Read | `DMS_ZONING_DATABASE`, `COCT_UDZ_GEOJSON` via `/api/layers/udz`, OSM heights, DEM raster |
| Data Written | Nothing unless the user saves a drawing or bookmark |
| Notifications | Typed spatial failures surface as toasts in the massing panel |
| Permission checks | Route: `AL+TA-u+RQ` plus nested Suspense; barrier is a client boolean keyed on `browseMode` |
| Related requirements | PRD-FR-033, PRD-FR-010, PRD-FR-034 · PRD-BR-001, PRD-BR-003 · TRD-PERF-005, TRD-INT-001 · DB-ENT-020, DB-ENT-201 (P) · Phase 7 |

### FLOW-020 — Keyboard and assistive traversal of the shell

| Field | Specification |
|---|---|
| Objective | Complete the primary loop without a pointer, and know what changed |
| Actor | AU using a keyboard or screen reader |
| Trigger | Tab into the app; Cmd/Ctrl+K |
| Preconditions | Any screen inside `AppLayout` |
| Starting state | Document body; first focusable is the skip link |
| Main path | 1 Skip link → `#main-content` (`AppLayout.tsx:147-152`, `role="main"` at `:357`; public equivalent `PublicLayout.tsx:56-61`). 2 Header order: mobile menu, omnisearch, brand (hidden), gateway pill, connectivity badge, theme toggle, bell, avatar. 3 Cmd/Ctrl+K opens the palette from anywhere (`OmniSearchPalette.tsx:205-210`). 4 Sidebar group headers are `<button aria-expanded>`. 5 Drawer/dialog focus management comes from the Radix-based primitives in `src/components/ui` |
| Decision points | D1 Whether to use the palette (fast, undiscoverable) or the sidebar (visible, absent on map routes) |
| Validation | Forms report errors inline; `aria-label` on tab containers |
| Alternate paths | Touch targets are 44 px in the shell; `focus-visible:ring-focus-ring` is the standard focus treatment |
| Error paths | E1 **Per-item nav RBAC is inert** (`CollapsibleSidebar.tsx:132,342`) so an AU tabbing through the sidebar encounters admin destinations as if they were theirs. E2 Two hand-rolled overlays lack `role="dialog"`, focus trap and Escape handling: `WorkspacesPage` seat modal (`:331-375`) and `DashboardPage` create-project modal (`:98-154`) — keyboard users can tab behind them. E3 Tab strips on area/parcel/planning/project detail are plain buttons with no `role="tablist"` / `aria-selected`. E4 Sidebar group toggle has no `aria-controls` pairing for its animated region (`:314-325`). E5 Guests see disabled `#` links with a lock icon but no explanation of how to unlock (`:346,352,388-390`). E6 On `/app/map` desktop there is no sidebar at all, so keyboard navigation into the tools depends on the canvas' own focus handling — the least-tested path in the app. E7 `land`-marker and drawer lazy boundaries mean focus can land on an unmounted element while a chunk loads |
| Recovery paths | Skip link is the escape hatch for long header sequences |
| Completion state | A keyboard-only user can search a parcel, inspect it, save a bookmark and reach a report |
| Side effects | None unique to this flow |
| Data Read | N/A |
| Data Written | N/A |
| Notifications | Toasts exist but no `aria-live` announcement contract is documented for the drawer/agent rail — TBD (OQ-F10) |
| Permission checks | Should gate reachable focus; today it gates only the `lab` group's visibility |
| Related requirements | PRD-NFR-002, PRD-NFR-003, PRD-NFR-001 · TRD-A11Y-001, TRD-A11Y-002, TRD-A11Y-003 · [04 §22](./04-DESIGN-BRIEF.md) · Phase 2 |

## 10. CRUD Workflows

The pattern is consistent: reads are hooks with silent guest returns; writes throw when signed out;
ownership is `ownerUid` + `tenantId`; deletion is hard and immediate (no soft-delete column exists
except the SA `SoftDeleteManager` over tenant docs).

| Object | Create | View | Edit | Archive | Delete | Restore | Notes |
|---|---|---|---|---|---|---|---|
| Project DB-ENT-011 | Form / dashboard quick-create | `/app/projects/:id` 4 tabs | Settings + auto-saved map | — | Owner or tenant_admin | — | Deleting orphans evidence and attachments silently |
| Task DB-ENT-017 | Inline create | `/app/tasks` | Inline + subtasks + reorder | `isArchived` column exists in Postgres notes, not tasks | Owner only | — | No inbound nav; owner-only means no team visibility |
| Drawing DB-ENT-012 | Map draw tool | `/app/drawings`, map layer | Edit dialog, reorder | — | Owner or tenant_admin | — | Not debounced on save (deliberate) |
| Annotation DB-ENT-013 | Map tool / drawer | `/app/annotations` | Edit dialog | — | Owner or tenant_admin | — | Shares the `shared_annotations` synthetic layer problem |
| Bookmark DB-ENT-015 | Map / parcel | `/app/bookmarks`, library | Upgrade to live parcel | — | Owner | — | Per-card live upgrade = N network probes (N+1) |
| Watchlist DB-ENT-018 | Form | `/app/watchlists` | Mark-read | — | Owner | — | `match_logs` delete forbidden by rules |
| Saved map DB-ENT-014/010 | "Save map" | `/app/saved-maps` | Rename | — | Owner (ConfirmDialog) | — | Presets are tenant-subpath scoped |
| Deal DB-ENT-016 | "Add to deal" | Board + grid | Stage change, fields | — | Owner or SA | — | `stageHistory` order is unenforced |
| Note DB-ENT-031/102 | Parcel tab | Parcel tab / list | Inline, pin, archive (`isArchived`, `isPinned`) | Yes | **Two stores, no transaction** | Un-archive | Read orders `is_pinned, created_at DESC` |
| Observation DB-ENT-032/103 | Parcel tab | Parcel tab | Edit | — | Two stores | — | `risk_rating` free text in PG, enum in the planned schema |
| Lead DB-ENT-033/104 | Parcel tab | Parcel tab | Edit | — | Two stores | — | Carries client PII (`clientName`, `clientContact`) |
| Tenant DB-ENT-005 | Server route or direct `addDoc` | Admin pages | tenant_admin | — | SA only | — | Two write paths, different field sets |
| Custom role DB-ENT-006 | `/app/roles/new` | `/app/roles` | `/app/roles/:id/edit` | — | tenant_admin (owner-delete is client-only) | — | Four catalogues disagree |
| Imported layer DB-ENT-023 | Upload | Map + list | Rename, opacity, order | — | Owner or tenant_admin | — | Features admin-only ⇒ partial-layer risk |
| Attachment DB-ENT-026 | SAS PUT + metadata | Project tab | Replace | — | Owner | — | Orphan blob on partial failure |
| Evidence DB-ENT-025 | Auto from analysis | Project evidence tab | — | — | Owner | — | No hash, no immutability; planned `evidence` table adds version + provenance |
| Report DB-ENT-029 | Generate | `/app/analytics`, dossier panel | — | — | SA | — | `jobs` records exist but nothing processes them |

## 11. Search, Filter and Sort Flows

| Flow | Steps | Timing / ordering rules | Failure surface |
|---|---|---|---|
| Omnisearch (palette + header) | Type → provider fan-out (Algolia, CoCT, OSM, coordinate parse) → ranked list → select → `navigate` handoff | Debounced ≥ 300 ms (AGENTS.md §9 C); `SearchProvider` enum names the source in the result row | Tenant scoping is enforced by `enforceSearchAccess` (`authGuard.ts:148-171`), which the tile and proxy routes do not have |
| Erf search ladder (`useErfSearch`) | Offline IndexedDB → Algolia/Google → `searchCCTParcels` → parsed results | 10 seed records offline; synthetic records are pushed into live results at `:396-397` | `status:'statutory_verified'` assigned at `:150,371` without verification |
| Source catalogue `/sources` | Type → 300 ms debounce → Firestore `source_catalog` → local `VERIFIED_SOURCES` fallback (`useSourceCatalog.ts:291-305`) | Alphabetical; detail via `getSourceById` sync lookup | Console-only fallback; the user cannot tell catalogue from seed |
| Layer filter / opacity | Toggle layer → `activeLayers` → vector reload on `moveend` after 500 ms → rAF-coalesced opacity writes → 2 000 ms preference debounce | Group open state writes localStorage immediately (`LayerPanel.tsx:542`) | Environmental opacity has a 6th writer without the Lighthouse gate |
| List filters on manager screens | Search box + status/project filter client-side | `DrawingsPage`, `AnnotationsPage`, `SavedMapsPage`, `BookmarksPage`, `WorkspacesPage`, `TenantUsersPage` | No server-side filtering: the whole collection loads first |
| Deals grid/board sort | Client sort on stage, value, updated | Select-all + batch advance | Stage order is advisory, not validated |
| Attribute-table sort | Sortable/filterable columns per `AttributeTableColumn` (`src/types/capewise.ts`) | Column types include `currency`, `geometry`, `url` | Sorting an unbounded layer sorts the loaded subset only |
| Postgres reads | `where property_id = ?` then `order by is_pinned, created_at DESC` (`operations.ts:122-125,298-300,430-432`) | Needs the index pair recorded as DB-IDX in [05 §10](./05-BACKEND-SCHEMA.md) | `SELECT` on joined `users` per entity — one query per list, not per row |

## 12. Upload and Download Flows

| Flow | Direction | Path | Guard | Known break |
|---|---|---|---|---|
| Attachment / image | Up | `POST /api/storage/azure/sas` → browser `PUT` to `users/{uid}/…` → metadata doc | Firebase ID token, container private, prefix-confined SAS | Orphan blob if metadata write fails |
| Avatar | Up | `uploadBytes` on `firebase/storage`, `avatars/{uid}/…` | `storage.rules` grants **no** authenticated write | Dead in production (bucket unprovisioned + rules deny) |
| GeoJSON import | Up | Parse client-side → `imported_geojson` + `features` | `isRequestTenantMatch`, features admin-only | Partial layers |
| Vector tiles | Down | `/api/tiles/{layerId}/{z}/{x}/{y}.pbf`, `Cache-Control: public, max-age=300` | none | Tenant data in a public cache |
| CSV / GeoJSON / JSON export | Down | `cadastreExportService` (BOM, RFC4180, datum headers) | n/a | None on format |
| KML export | Down | `utils/geoExport.ts` | n/a | Unescaped `<name>` interpolation |
| Map snapshot | Down | `canvas.toDataURL('image/png')` + anchor click, requires `preserveDrawingBuffer` | n/a | No print stylesheet, no PDF map layout |
| Dossier PDF | Down | `dossierPdfService` / `pdfGenerator` (pdf-lib) | report read = owner or SA | No content hash or seal |
| Street View / Photos | Down | `/api/streetview/*`, `/api/maps/places/photo/:name` | keyed on server-side Google key | Key absence blocks the feature |
| Satellite / DEM | Down | Direct browser fetch of Esri + AWS terrarium tiles | public data | Bypasses the proxy allowlist concept |

## 13. Administrative Flows

Covered as full journeys in FLOW-012 (tenant administration), FLOW-013 (impersonation/support) and
FLOW-015 (platform administration). The structural point across all three is worth stating once:
**every admin capability has both a client gate and a data-plane gate, and they disagree.** The
data-plane gate (`firestore.rules`, `/api/admin/*` role middleware) is the one that holds; the
client gate is either missing (5 of 9 admin screens), dead (function-vs-boolean), or keyed on a role
vocabulary the server never issues. Design implication for [04](./04-DESIGN-BRIEF.md): an admin
screen needs an explicit **unauthorized state** rather than an empty-looking one, because today
empty means "no permission", "no data", or "read failed and the fallback is empty".

## 14. State Transition Diagrams

### 14.1 Deal pipeline (`DealStage`, 10 values)

```mermaid
stateDiagram-v2
    [*] --> Lead
    Lead --> Qualified
    Qualified --> SiteAnalysis
    SiteAnalysis --> DueDiligence
    DueDiligence --> Valuation
    Valuation --> Negotiation
    Negotiation --> Offer
    Offer --> UnderContract
    UnderContract --> Closed
    Closed --> [*]
    Lead --> Lost
    Qualified --> Lost
    SiteAnalysis --> Lost
    DueDiligence --> Lost
    Valuation --> Lost
    Negotiation --> Lost
    Offer --> Lost
    UnderContract --> Lost
    Lost --> [*]
    Negotiation --> Valuation: move back one stage
    SiteAnalysis --> Qualified: move back one stage
    Closed --> Lost: not enforced today
```

Enforcement reality: the board offers next, previous **and direct** jumps, so any stage can follow
any stage; `stageHistory` entries are appended client-side with no ordering check, and the rules
treat a deal as ordinary document data. `Closed → Lost` is drawn as a violation because nothing
prevents it — PROPOSED: validate transitions server-side, and make `Closed` terminal (PRD-BR-003,
DB-CON in [05 §8](./05-BACKEND-SCHEMA.md)).

### 14.2 Auth session

```mermaid
stateDiagram-v2
    [*] --> Unknown
    Unknown --> Booting: provider init
    Booting --> ResolvingClaims: first onIdTokenChanged
    ResolvingClaims --> Ready: claims role or tenantId present
    ResolvingClaims --> Ready: 30 attempts exhausted, about 6 s
    ResolvingClaims --> ProfileDerived: user_profiles read
    ProfileDerived --> Ready: synthesized claims grafted locally
    Ready --> Switched: custom-token sign in, onboard or impersonate
    Switched --> Ready: new session, old token dead
    Ready --> Refreshing: window auth-required event
    Refreshing --> Ready: getIdToken true
    Ready --> Expired: signOut or persistence cleared
    Expired --> [*]
```

### 14.3 Import layer

```mermaid
stateDiagram-v2
    [*] --> Selected
    Selected --> Validating: topology plus schema checks
    Validating --> Rejected: invalid ring or bad CRS
    Validating --> Writing: layer doc then chunked features
    Writing --> Partial: feature write denied to non admin
    Writing --> Published
    Published --> Rendering: tile route serves the layer
    Rendering --> Published: style or opacity change
    Partial --> Published: retried by a tenant_admin
    Rejected --> [*]
    Published --> [*]: deleted
```

### 14.4 Connection health

```mermaid
stateDiagram-v2
    [*] --> Unknown
    Unknown --> Operational: probe succeeds
    Unknown --> Degraded: upstream partial
    Operational --> Degraded: one dependency fails
    Degraded --> Operational: recovery
    Operational --> Offline: navigator offline or probe unreachable
    Degraded --> Offline: probe unreachable
    Offline --> Operational: reconnect plus probe success
    Offline --> Degraded
```

`checking` exists in the union type but is **never assigned**, so the shell's "Syncing Gateways…"
branch is unreachable (FLOW-017 E1). PROPOSED: assign it around every probe, or delete the state.

## 15. Critical Sequence Diagrams

Figure for FLOW-014 (agent stream) and FLOW-005 (parcel ladder) are inline above. Three more are
load-bearing because they cross all four planes (browser → frontend → Express → data).

### 15.1 Tile fetch — who is allowed to see what

```mermaid
sequenceDiagram
    participant BR as Browser MapLibre
    participant AZ as Azure App Service Express
    participant FS as Firestore
    participant CD as Cadastre fixture store
    BR->>AZ: GET api/tiles/properties/z/x/y.pbf, no credentials
    AZ->>FS: read property_data plus erfs limit 500
    FS-->>AZ: records, any tenant
    AZ->>CD: append synthetic CADASTRE_PARCELS_STORE
    AZ->>AZ: geojson-vt index, cached 15 min in tileCache
    AZ-->>BR: pbf, Cache-Control public max-age 300
    Note over BR,AZ: no identity check, no tenant filter, shared CDN-cacheable response
```

The risk statement belongs to [02 §18](./02-TECHNICAL-REQUIREMENTS.md); the flow statement is that
**the primary read path of the map never asks who you are**, so FLOW-001's guest experience and
FLOW-016's tenant import land on the same endpoint.

### 15.2 Attachment upload

```mermaid
sequenceDiagram
    participant U as Analyst
    participant P as ProjectDetailPage
    participant H as useStorage
    participant AZ as Express api/storage/azure
    participant BLOB as Azure Blob private container
    U->>P: choose file
    P->>H: upload with namespace
    H->>AZ: POST sas, Authorization Bearer idToken
    AZ-->>H: signed URL confined to users uid prefix
    H->>BLOB: PUT bytes direct
    BLOB-->>H: 201
    H->>AZ: record metadata
    AZ-->>P: attachment doc
    Note over H,BLOB: if metadata write fails the blob is orphaned, DB-TXN-003
```

### 15.3 Onboarding claim mint

```mermaid
sequenceDiagram
    participant C as OnboardPage
    participant API as Express api/onboard
    participant ADMIN as Firebase Admin
    participant FS as Firestore
    C->>API: POST tenantId, tenantName, role
    API->>API: verifyIdToken, claims-first resolver
    API->>API: targetRole = decoded.role or body.role or tenant_admin
    API->>FS: write tenants, users, user_profiles, layer_preferences
    API->>ADMIN: setCustomUserClaims role and tenantId
    API->>ADMIN: createCustomToken
    ADMIN-->>C: token
    C->>C: signInWithCustomToken, full session swap
    Note over API,ADMIN: Admin SDK writes bypass security rules, so the rules denylist cannot protect this path
```

## 16. Error and Recovery Flow

| Failure class | Where it appears | Current behaviour | Required behaviour (PROPOSED) |
|---|---|---|---|
| Validation failure | Sign-up, invite, settings, wizard | Inline error text; some forms have none | Field-level message naming the field and the rule; submit stays disabled or re-focuses the first error |
| Duplicate submission | Deals create, seat save, evidence add | No idempotency; double-tap writes twice | Disable during in-flight; server-side dedupe key on create |
| Network failure | Tile loads, proxy calls, SSE | Skeleton stuck; SSE has no reconnect | Distinguish "offline" from "slow"; retry with backoff; resume SSE using the existing `Last-Event-ID` buffer |
| Auth failure | Guarded route | `Navigate` to `/sign-in` with `state.from` | Same, plus preserve the intended action across the redirect (a deep link should return to the same object, not the map) |
| Session expiry mid-write | Any Firestore write | `permission-denied` → `auth-required` event → silent refresh | Show a modal "session refreshed, resubmit" so the user knows the write did not happen |
| Authorization failure | Admin screens, member writes, seat save | Empty list, spinner, or a success toast that lied | Explicit **Forbidden** state distinct from Empty and Error ([04 §18](./04-DESIGN-BRIEF.md)) |
| Not found | Unknown path, `projects/new`, `/app/appeals` | Landing-page redirect with no message | In-shell NotFound naming what was looked for; unknown `/app/*` stays inside the shell |
| Server failure | `/api/planning/*`, tiles, MCP | Raw upstream detail leaks (MCP), generic 500 elsewhere | Structured `{code, message}` contract (AGENTS.md §J); no upstream detail to clients |
| Upstream data absence | Parcel ladder, zoning, valuation | Synthetic or defaulted value | "Not recorded" plus source and date; never a default that looks statutory |
| Conflict / stale state | Two sessions editing preferences | Last write wins | Optimistic concurrency token on `userPreferences`, or per-key merge |
| Rate limiting | `/api/planning/*` (15 routes limited), `/api/gemini` | 429 surfaced as a generic error | "Try again in N s" using `Retry-After` |
| Partial failure | Import features, dossier sections | Silent partial success | Per-item result list; the export must state which sections are empty and why |

Retries: `safeFirestore` guards `isQuotaExceeded` / `isUnavailable` without hot loops; SSE has none;
`fetch` timeouts exist on most upstream calls with measured exceptions (the Earth Engine tile proxy
has none). Full reliability contract: [02 §21](./02-TECHNICAL-REQUIREMENTS.md).

## 17. Loading, Empty and Success States

| State | How it is produced today | Coverage |
|---|---|---|
| Loading | Three different Suspense fallbacks (root `LoadingFallback`, `AppLayout` inner, `map3d` nested) plus `SkeletonBlock`/`WorkspaceListSkeleton`/6-11 per-screen skeleton groups | Present almost everywhere; visually inconsistent. **Absent** on `WorkspacesPage` (seeded data paints first) and both `areas` screens |
| Empty | `EmptyState` component used on drawings, annotations, saved maps, compare; explicit copy on areas index ("No area datasets connected yet.") | Good on list screens; absent on admin screens where empty is indistinguishable from forbidden |
| Success | Toasts (16 call sites in `MapPage` alone), inline saved labels | Present, but two screens claim success for writes that failed (FLOW-003 E1, FLOW-015 E4) |
| Error | `ErrorState` on dashboard, projects, bookmarks, saved maps, parcel detail | **Zero** explicit error refs on tasks, drawings, annotations, areas; `LibraryPage` discards all five hooks' `error` values |
| Unauthorized / Forbidden | Two screens render it (`SuperAdminUsersPage.tsx:77`, `OnboardPage.tsx:680`); three of six admin screens do not | The most inconsistent family |
| Offline | Shell strip + badge | Works; "checking" branch unreachable |
| Slow / Retrying / Partial | Not modelled as distinct states | Absent — see [04 §13](./04-DESIGN-BRIEF.md) adoption matrix |

The ten-state requirement of AGENTS.md §9 M is the acceptance surface for this section; the
screen-by-screen matrix belongs to [04 §13/§16-§18](./04-DESIGN-BRIEF.md).

## 18. Mobile and Responsive Flow Differences

| Breakpoint behaviour | Effect on flows |
|---|---|
| `md:` is the shell's single structural breakpoint (`md:hidden` drawer vs `md:` sidebar) | Below `md`, **every** flow gains one extra step (open drawer) and loses direct access to in-map panels |
| Desktop `/app/map` has no sidebar | FLOW-005/006/014 on a laptop lose tenant switching, admin navigation and sign-out entirely — the drawer is `md:hidden`, so it is not a fallback there, it is the only path and it is hidden on the very route the sidebar is |
| Mobile drawer with backdrop | Escape closes it (Radix dialog); focus returns to the trigger — this is the best-behaved overlay in the app |
| Tri-panel workspace (`WorkspacePanelLayout`, left 360 px / collapsed 56 px, right 480 px min 420 max 520) | On narrow viewports the panels stack or collapse; the right drawer's `min 420` cannot fit a 375 px phone, so parcel detail is unusable at that width — TBD: measured behaviour (OQ-F11) |
| Touch drawing | Mapbox GL Draw snapping (`snapPx 15`) is pointer-oriented; snapping on touch is unverified |
| Compare tray | Mounted inside `<main>` across all `/app/*`; occupies vertical space on small screens |
| `PublicLayout` mobile nav | Mirrors desktop links (ADD-ONLY duplication), so destinations cannot diverge — a good pattern the app shell does **not** follow |

## 19. Accessibility Flow Considerations

| Concern | Status in flows | Where |
|---|---|---|
| Landmarks and skip link | Present in both shells | FLOW-020 |
| Focus visibility | `focus-ring` token applied via `focus-visible` | [04 §22](./04-DESIGN-BRIEF.md) |
| Dialog semantics | Radix dialogs/sheets/alerts are correct; **two hand-rolled overlays are not** | FLOW-020 E2 |
| Tab semantics | Plain buttons; no `role="tablist"`/`aria-selected` on 4 screens | FLOW-020 E3 |
| Form errors | Inline text; not programmatically associated with the field in most screens — TBD per-screen audit | §16 |
| Announcements | No documented `aria-live` contract for agent stream steps, toasts, or drawer results | OQ-F10 |
| Map interaction | Canvas operations have no keyboard or text alternative for buffer/draw/measure; the drawer is the only accessible view of the result | FLOW-006 |
| Colour-only encoding | Zoning intensity, risk and crime layers are choropleth-only | [04 §11](./04-DESIGN-BRIEF.md) |
| Reduced motion | Panel spring animation and 650 ms camera transition are not gated on `prefers-reduced-motion` — TBD | [04 §22](./04-DESIGN-BRIEF.md) |
| Touch targets | 44 px in the shell; map tool strip unverified | §18 |

## 20. Flow Traceability Matrix

Phase numbers are the implementation phases defined in
[06 §8](./06-IMPLEMENTATION-PLAN.md) and match the column in
[01 §25](./01-PRODUCT-REQUIREMENTS.md).

| Flow | Requirement drivers | Primary screens | Server / API touchpoints | Data | TRD | Test anchor |
|---|---|---|---|---|---|---|
| FLOW-001 | PRD-FR-007, -037 | `/app/map`, `/` | `/api/tiles/*`, `/api/proxy` | DB-ENT-020 | TRD-ARCH-001, TRD-PERF-001 | Guest read + write-refusal case |
| FLOW-002 | PRD-FR-001, -002, -004, -039 | `/sign-up`, `/auth/onboard` | `/api/onboard` | 001/002/004 | TRD-SEC-001, TRD-INT-006 | Claims-loop + escalation rule test |
| FLOW-003 | PRD-FR-003, -026, -027 | `/register-tenant` | `/api/register-tenant` | 005..010 | TRD-SEC-003 | Tenant create + seat write denial |
| FLOW-004 | PRD-FR-015, -016, -035, -036 | map + profile | Firestore direct | 003/004 | TRD-PERF-004 | Debounce floor ≥ 2 000 ms |
| FLOW-005 | PRD-FR-008, -028 | map, `/app/parcel/:id` | `/api/proxy`, `/api/search`, Algolia | 020 | TRD-INT-001, TRD-PERF-002, TRD-SEC-007 | No-synthetic-key assertion |
| FLOW-006 | PRD-FR-009, -014 | map tools | Firestore direct | 012/013, 208 (P) | TRD-ARCH-002, TRD-PERF-003 | Buffer cap + topology |
| FLOW-007 | PRD-FR-010, -011, -040 | drawer, parcel detail | `/api/planning/*`, `/api/valuation/*` | 202/209 (P) | TRD-ARCH-003 | `coctFY2025()` parity |
| FLOW-008 | PRD-FR-012, -015 | `/app/deals`, `/app/compare` | Firestore, export service | 016/018/019 | TRD-ARCH-003 | Stage transition + tenant scoping |
| FLOW-009 | PRD-FR-018 | `/app/analytics`, `/app/areas*` | `/api/analytics/*`, `/api/gemini` | 029 | TRD-INT-002, TRD-INT-004 | Simulated-flag disclosure |
| FLOW-010 | PRD-FR-025, -028 | export modal, dossier | export services, pdf-lib | 029/025/204 (P) | TRD-INT-005 | No-fabricated-feature export |
| FLOW-011 | PRD-FR-013, -017, -019 | projects, tasks, parcel tabs | `/api/db/*` | 011/017/025/031..033, 102..104 | TRD-ARCH-002, TRD-ARCH-004 | Dual-store delete atomicity |
| FLOW-012 | PRD-FR-005, -022, -026, -038 | team, roles, settings | `/api/admin/*` | 005..009/027 | TRD-SEC-002, TRD-SEC-003, TRD-SEC-008 | Role-vocabulary parity |
| FLOW-013 | PRD-FR-006, -027 | admin-users, switcher | `/api/auth/impersonate`, `/api/onboard` | 034/035/008 | TRD-SEC-006, TRD-OBS-002 | Audit readable + banner present |
| FLOW-014 | PRD-FR-020, -021, -022, -028 | intelligence rail | `/api/agent/*`, `/api/mcp/*`, `/api/gemini` | 025/027/028 | TRD-INT-002, TRD-SEC-005, TRD-SEC-007 | Evidence tier on every number |
| FLOW-015 | PRD-FR-003, -027, -029 | admin-* suite | `/api/admin/*` | 005..009/034/035/037 | TRD-SEC-002, TRD-SEC-003 | Unauthorized state rendered |
| FLOW-016 | PRD-FR-023, -024 | open-data portal, project tabs | `/api/storage/azure/sas`, `/api/tiles/:layerId/*` | 023/024/026 | TRD-INT-007, TRD-SEC-004 | SAS prefix confinement |
| FLOW-017 | PRD-FR-029, -034, -037 | shell, data-status | `/api/health`, `/api/recompute-tiles` | 037 | TRD-OBS-001, TRD-REL-001, TRD-REL-003 | Offline + degraded states |
| FLOW-018 | PRD-FR-030, -031, -032 | planning, wizard, heritage | `/api/planning/*` | 030 | TRD-ARCH-003, TRD-SEC-007 | Statutory-language lint |
| FLOW-019 | PRD-FR-010, -033, -034 | `/app/map3d`, massing | Google Maps, Earth Engine, layers | 020, 201 (P) | TRD-PERF-005 | 2D degradation without key |
| FLOW-020 | PRD-NFR-001..003 | whole shell | n/a | n/a | TRD-A11Y-001..003 | Keyboard + axe smoke |

## Appendix A — Assumptions and Open Questions (flow domain)

**Assumptions**

- AF-1 Firebase Auth's Password and Google providers are enabled in `capewise-fd-dev`. Not verifiable
  from the repo; every sign-in flow assumes it.
- AF-2 The deployed `firestore.rules` equal the tracked file. A second, pre-fix copy exists on disk in
  a stale worktree path, so deployment source-of-truth is ambiguous.
- AF-3 `firebase.json` rewrites (`/api/** → /api`, SPA fallback) are unchanged in the live hosting
  config, which is what makes deep links resolve client-side.
- AF-4 Production builds set `VITE_STORAGE_PROVIDER=azure`; otherwise no upload path works.
- AF-5 The five screens that present fabricated fallback data do so accidentally, not as a demo
  feature — the labelled counter-examples (`DealsPage`, `AreaIndexPage`, `NeighborhoodProfile`) show
  the team knows how to disclose.

**Open questions**

| ID | Question | Why it is not answerable from the repo |
|---|---|---|
| OQ-F01 | Which Auth providers are enabled in the Firebase console? | Console state |
| OQ-F02 | How does an invite code reach the invitee? There is no send path in the repo. | Product/ops |
| OQ-F03 | Which invite implementation is authoritative — Express or the Cloud Function? Is `functions` even deployed? | Deployment state |
| OQ-F04 | Is tenant self-attachment (`/api/onboard` with an arbitrary `tenantId`) a product decision or a defect? | Owner decision — [02 §18](./02-TECHNICAL-REQUIREMENTS.md) treats it as P0 |
| OQ-F05 | Is `ADMIN_BOOTSTRAP_SECRET` provisioned in the live environment? | Env state; if unset the route 503s |
| OQ-F06 | What are the Firestore offline-queue replay semantics for concurrent preference writes? | SDK behaviour, needs a live test |
| OQ-F07 | Should `/app/areas` be wired to a real dataset or hidden until it has one? | Owner decision |
| OQ-F08 | Are "workspace" and "project" the same entity? | Two routes, two shapes, no spec |
| OQ-F09 | Is the super-admin map/3D barrier intentional? Both screens call it a "System Invariant" with no reference | Owner decision |
| OQ-F10 | What is the intended `aria-live` contract for the agent rail and toast stack? | Not implemented anywhere |
| OQ-F11 | How does the tri-panel workspace behave below 420 px — does the right drawer simply overflow? | Needs a browser pass |
| OQ-F12 | Should guests be prompted to sign in when a write fails on `/app/map` (Decision D-01's scope)? | Product intent |


- **Tenant switcher re-mints claims with no membership check**
  (`TenantSwitcher.tsx:140-207` → `/api/onboard`), then its follow-up `updateProfile` write is
  denied by the rules `tenantId` pin (`firestore.rules:222`) — so claims and profile diverge after
  a switch. See FLOW-013.

## PBI-014 amendment — Deals Workflow (2026-10-13)

This amendment is authorized by [QDR-025](../engineering/DECISION-RECORDS.md#qdr-025--pbi-014-scoped-documentation-authorization). It supplements the preserved historical FLOW-008 census; it does not claim that the following workflow is implemented. Current requirements belong to [FEAT-COLL-001](../features/collaboration/FEAT-COLL-001-deals-pipeline-crm.md), with the [conditional plan](../plans/2026-10-13-pbi-014-deals-stage-validation-and-team-activity.md) and [Proposed ADR-005](../decisions/ADR-005-deal-workflow-and-activity-atomicity.md).

- **Approved actor behavior:** same-tenant readers see deals/activity; owners make ordinary adjacent moves through the active ten-stage model; any active deal may be marked lost; under-contract deals may close. Closed/lost reject ordinary moves. Tenant admins may reopen their tenant's terminal deals to negotiation with a trimmed reason of at least 10 characters; platform actions are explicit and audited. Assignment alone conveys no stage authority.
- **Approved checklist behavior:** entry into due diligence or later, including reopen, requires exactly one verified analyst attestation for each stable zoning/rates/title code plus applicable additional required items. Missing, duplicate, pending or waived mandatory requirements block. Earlier-stage targets and marking lost bypass this checklist gate, while authorization still applies.
- **Proposed interaction:** drag, keyboard selector, dossier, creation and bulk actions use the same server command contract. A denial restores the newest persisted record, surfaces a safe recovery message and produces no success toast or authenticated local/demo success. Mixed bulk outcomes are reported per deal. Retry retains its command ID; version conflict refreshes persisted state before a new user intent.
- **Proposed team activity:** immutable stage/value/assignee events share the state commit. Bounded tenant listeners and an activity feed reconcile monotonically across sessions; pagination, offline/retry, focus restoration, announcements and all ten UI states require browser proof.

Creation/archive behavior, value/assignee/metadata permissions, checklist lifecycle, membership consistency, legacy compatibility and capacity limits remain ADR-005 acceptance gates. IMP-012 and commercial/research prerequisites are retained in [09 Dependency Map](../planning/09-DEPENDENCY-MAP.md). Trace: PRD-FR-012 → FLOW-008 → DB-ENT-016 → IMP-016 / PBI-014. No code, client-rule denial or two-session latency test was executed for this amendment.
