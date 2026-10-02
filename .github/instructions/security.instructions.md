---
description: Security, tenancy, and secrets guardrails for rules, server, DB, and CI files
applyTo: "firestore.rules,storage.rules,server.ts,functions/**,src/db/**,.github/workflows/**,.env.example"
---

Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.

- Authn is not authz: a valid Firebase ID token proves identity only; every read/write still
  needs an explicit authorization check in rules or server code.
- Three roles only: `super_admin`, `tenant_admin`, `standard_user`. No self-escalation —
  enforcement lives in `firestore.rules` (`isPrivilegedRoleValue()`, `isSelfEscalatingCreate()`
  guards on `/users/{uid}`, `/user_profiles/{uid}`) plus role/tenant checks in `server.ts`.
- Validate and sanitize every input server-side; never trust client-supplied roles, tenantIds,
  or geometry.
- SQL: parameterized queries / Drizzle query builders only. Never string-concatenated SQL,
  never raw `where` composition from user input.
- CORS: explicit origin allowlists only; never `*` on authenticated APIs.
- Rate-limit expensive/sensitive endpoints server-side (follow the `planningLimiter` pattern
  in `server.ts`); client-side throttling is not enforcement.
- Least privilege everywhere, including GitHub Actions `permissions:` and GH_TOKEN scope.
- Secrets never in code, logs, or client bundles; `VITE_` prefix = public by definition.
- Tenant confinement triangle: `firestore.rules`, `server.ts` tenant filtering, and the search
  index (Algolia tenant filters) must all agree; changing one without the others leaves a gap.
- Audit-log sensitive operations; never write PII or secrets into logs.

Canonical: `docs/engineering/domains/tenancy-and-authorization.md`,
`docs/engineering/ENGINEERING-CHECKLIST.md`, AGENTS.md §6.
