---
paths:
  - "firestore.rules"
  - "storage.rules"
  - "functions/**"
  - "server.ts"
  - ".env*"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Security, Roles & Tenancy"; `docs/engineering/AI-AGENT-GOVERNANCE.md` §C (instruction governance)
2. `docs/engineering/SECURITY_AND_GIT_GATES.md`
3. `docs/engineering/domains/tenancy-and-authorization.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Security rules (adapter)

- Roles (`super_admin` > `tenant_admin` > `standard_user`); tenant isolation on `tenantId`. DB invariant: `request.resource.data.role == resource.data.role` unless writer is `super_admin`. On `create`, the privileged-role denylist in `firestore.rules` blocks self-escalation; new role aliases must be added to EVERY denylist location.
- Tenant confinement is enforced in three places that must stay in agreement: `firestore.rules`, `server.ts` tenant filtering, and Algolia tenant filtering.
- Zero credentials in repo: Gitleaks gates CI; `AZURE_STORAGE_CONNECTION_STRING` server-env-only; SAS uploads Firebase-ID-token gated and confined to `users/{uid}/`.
- Destructive remote ops (broad deletes, bucket rm, migrations) need explicit user consent first. GA4/POPIA: consent denied by default; `setAnalyticsConsent('granted')` only after explicit grant; no raw `gtag()` outside `ga4AnalyticsHelper.ts`.

Read the security counterpart under `.github/instructions/` plus `docs/engineering/ENGINEERING-CHECKLIST.md`, and `docs/engineering/domains/tenancy-and-authorization.md` before deeper changes.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
