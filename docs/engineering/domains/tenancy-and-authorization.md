<!--
FILE: docs/engineering/domains/tenancy-and-authorization.md
PURPOSE: Canonical three-tier role model, firestore.rules anti-escalation surface, Algolia tenant
  filtering, and the map-preference persistence contract (AGENTS.md §6 and §4 detail layer).
CANONICAL-FOR: firestore.rules, src/contexts/useLayerPreferences.ts,
  src/hooks/useMapSessionPersistence.ts, src/contexts/EnvironmentalContext.tsx,
  src/types/domain.ts, server.ts
LAST-VERIFIED: 2026-11-11
CHANGE NOTES: - 2026-10-02: promoted from .claude/rules/tenancy-and-authorization.md during instruction-system refactor; fact corrections applied
  - 2026-10-14: AUDIT-2026-10 re-verified firestore.rules helper definition lines (82/100/118/132/162/176) at revision 5eab8fc; removed the unverified guard-block range cite. Algolia server-route cites (:1221/:1233/:1243) and persistence line cites were NOT re-verified in this pass — treat as approximate.
  - 2026-11-11: Updated firestore.rules helper/collection line citations and recorded 2026-11-09 security hardening (/erfs, /source_catalog, /report_seals, /diagnostics, storage.rules /users/{userId}, claims-only resolveRequesterIdentity, Bearer-only resolvePlanningTenant).
-->

# Tenancy, Roles, and Map Preferences

## Three-tier role model

Roles arrive as Firebase Auth custom claims and are mirrored in the `users` collection
(AGENTS.md §6).

| Claim role | Scope | Capability |
| ---------- | ----- | ---------- |
| `super_admin` | domain-global | Operate on any tenant organization or workspace |
| `tenant_admin` | one `tenantId` | Memberships, billing, custom imported maps |
| `standard_user` | one `tenantId` | Drawings, workspace views, annotations, spatial buffers in active projects |

## No self-escalation

Users may never write-escalate their own role. `firestore.rules` enforces this on both
`create` and `update`:

- On `update`, `role` and `tenantId` must equal the existing document's values unless the
  writer carries `super_admin`.
- On `create` there is no prior document to compare against; the rules use a denylist via
  `isSelfEscalatingCreate()` (`firestore.rules:189-198`): a user cannot self-create as privileged
  roles via `role` (denylist `super_admin`, `superadmin`, `tenant_admin`, `owner` in
  `isPrivilegedRoleValue()`, line 175), cannot set `isSuperAdmin: true`, cannot seed a privileged
  entry into the `roles` array (`hasAny(...)` includes `super_admin`, `superadmin`,
  `tenant_admin`, `owner`), and cannot self-assign a non-null `tenantId` (tenant != null).
  Absent fields and `tenantId: null` remain legal.

Helpers in use (`firestore.rules` definition lines): `isSuperAdmin()` (line 95), `hasTenant(tenantId)` (line 113), `isTenantMember(tenantId)`
(line 131), `isDocTenantMember()` (line 145), `isPrivilegedRoleValue(role)` (line 175),
`isSelfEscalatingCreate()` (line 189). These form the anti-escalation surface for `/users/{uid}`
and `/user_profiles/{uid}` create/update guards.

Additional tenancy & access rules (hardened 2026-11-09):

- `/erfs/{erfId}` (`firestore.rules:385-393`) and `/source_catalog/{sourceId}` (`firestore.rules:396-404`):
  tenant-scoped reads (with legacy empty-`tenantId` read tolerance) and `isRequestTenantMatch()` writes.
- `/report_seals/{sealId}` (`firestore.rules:531-534`): direct Firestore reads require `isAuth()` (public
  unauthenticated seal verification routes through Express `GET /api/reports/verify/:sealId`).
- `/diagnostics/{docId}` (`firestore.rules:537-541`): `create` requires `isAuth()` with `userId == request.auth.uid`.
- `storage.rules` `/users/{userId}/{allPaths=**}` (`storage.rules:9-19`): reads restricted to owner
  or `super_admin` (`request.auth.token.get('role', '') == 'super_admin'`).
- `server.ts`: `resolveRequesterIdentity` authorizes from custom claims only (profile fallback removed)
  and `resolvePlanningTenant` requires a verified Bearer token (header identity trust removed).

If you add a new privileged role alias, add it to **every** denylist location: the literal set in
`isPrivilegedRoleValue()` and the `roles.hasAny([...])` list inside `isSelfEscalatingCreate()`
(both in `firestore.rules`). Missing any location reopens the escalation hole.

Tenant confinement is enforced in three places that must stay in agreement: `firestore.rules`,
`server.ts` tenant filtering, and Algolia tenant filtering. Changing one without the other two
leaves a gap.

## Algolia tenant filtering

Algolia tenant filtering is wired in `server.ts`. In the `/api/search` endpoint, `server.ts:1221`
imports `algoliasearch` and builds filters mirroring `buildAlgoliaFilters(tenantId, extra)` from
`src/lib/algolia.ts` (canonical helper; see `src/lib/algolia.ts:40,46`). The server constructs
`filters = []` and pushes `tenantId:${tenantId}` when `tenantId` is present (`server.ts:1233`),
alongside `propertyType`/numeric filters; `searchParams.filters` is set as `filters.join(' AND ')`
when non-empty (`server.ts:1243`). This confirms actual implementation enforces tenant isolation
at query time (not just a comment claim). Verify behavior remains identical if `buildAlgoliaFilters`
signature changes.

## Map preference persistence

`userPreferences/{uid}` stores cross-device map state (AGENTS.md §4). Schema (as stored):

- `viewState`: `{ latitude, longitude, zoom, pitch?, bearing? }`
- `mapTheme`: `string`
- `baseMap`: `string`
- `defaultViews`: `string[]`
- `opacities`: `Record<string, number>`

Reads are restricted to the owner and `super_admin` (`firestore.rules:260-269`).

## Write path, as actually implemented

Two independent write paths exist. Do not assume they share a throttle:

- **localStorage** - `useMapSessionPersistence` debounces `currentState` at **1000ms**
  (`use-debounce`) before writing (`useMapSessionPersistence.ts:169`), and stamps `schemaVersion`
  plus migrated layer IDs on read/write (`useMapSessionPersistence.ts:84,108,119,187-190`).
- **Firestore** - `useLayerPreferences` drains a queue under a single-flight guard, merging
  all pending updates into one `updateDoc` per drain (last-write-wins). It deliberately does
  not debounce on a timer: each successful write used to trigger another drain and starved
  the main thread; drains fire on load and on the window `online` event
  (`useLayerPreferences.ts:86-119,211,302`).

Note the drift, kept deliberately: the **2000ms viewport debounce is the stated policy target**
(AGENTS.md §4), not current behaviour - the code debounces localStorage at 1000ms and does not
debounce Firestore at all. Confirm against source before citing any number as implemented fact.

## Conflict resolution

Firestore `userPreferences/{uid}` is the conflict winner over the localStorage snapshot. The
implementation seeds initial state from localStorage (`useMapSessionPersistence` reads first via
`getSavedMapSessionState()` used as `initialSavedSessionRef` in `MapPage.tsx:410`) and hydrates
from Firestore once `layerPrefs` loads, overwriting layer/view-related state with Firestore values
when present (`MapPage.tsx:1961-1994`). Viewport persistence is treated as device-specific in the
hydration logic (`MapPage.tsx:1946-1958`), while layer preferences from Firestore take precedence
when non-empty. Do not invert this order to "fix" a stale-local-state complaint; Firestore remains
the cross-device authority when data exists.
