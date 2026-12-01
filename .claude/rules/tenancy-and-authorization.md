---
description: Three-tier role model, firestore.rules tenant confinement, and the map-preference persistence contract
paths:
  - "firestore.rules"
  - "src/contexts/useLayerPreferences.ts"
  - "src/hooks/useMapSessionPersistence.ts"
  - "src/contexts/EnvironmentalContext.tsx"
  - "src/types/domain.ts"
  - "server.ts"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Security, Roles & Tenancy"
2. `src/backend/AGENTS.md`
3. `docs/engineering/domains/tenancy-and-authorization.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Tenancy & Map Preferences (adapter)

- No self-escalation: `role`/`tenantId` immutable on `update` unless writer is `super_admin`; `create` guarded by the denylist in `isSelfEscalatingCreate()` (firestore.rules:183-193). A new privileged role alias must be added to EVERY denylist location (`isPrivilegedRoleValue` + `roles.hasAny`).
- Tenant confinement is enforced in three places that must stay in agreement: `firestore.rules`, `server.ts` filtering, and Algolia tenant filtering (`server.ts:1221-1243`).
- 2000ms debounce is the POLICY TARGET; implementation debounces localStorage at 1000ms and does NOT debounce Firestore writes (single-flight queue drain, last-write-wins). Two write paths; Firestore wins conflicts — do not invert hydration order.

Read `docs/engineering/domains/tenancy-and-authorization.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
