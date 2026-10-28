<!--
FILE: src/server/AGENTS.md
PURPOSE: Scoped engineering instructions for Express 5 server runtime, routing, auth guards, and proxy endpoints.
LAST-VERIFIED: 2026-10-28
CHANGE NOTES:
  - 2026-10-09: Created per Master Task v3.0 directory-scoped instruction architecture.
  - 2026-10-17: citation-pointer correction: §3 Azure SAS pointer repointed from the stale `server.ts:5680` to `server.ts:5889`, re-verified against the working tree (HEAD f8aba76); pointer-only, no behavioral rule change.
  - 2026-10-28: Azure SAS pointer updated to `server.ts:5902`.
-->

# CapeWise Server Instructions (`src/server/AGENTS.md`)

This file governs the Express 5 HTTP server runtime, middleware, routing, and proxy endpoints in `src/server/` and `server.ts`. Universal platform rules remain in the repository root [`../../AGENTS.md`](../../AGENTS.md).

---

## 1. Architectural Scope & Server Boundaries

- **`server.ts`:** Single-process Express 5 application hosting `/api/*` endpoints, serving production static assets, and mounting Vite middleware in development mode.
- **`src/server/authGuard.ts`:** Bearer token authentication middleware, Firebase ID token verification, and tenant/role extraction.
- **`src/server/functions/`:** Server-side computational functions and helper integrations.
- **Shared Policy:** `src/server/` inherits and strictly enforces all multi-tenant and authorization rules defined in [`../backend/AGENTS.md`](../backend/AGENTS.md).

---

## 2. Server Runtime Invariants

1. **Proxy Allowlist Dual-Write Invariant:**
   - External domains proxied through `POST /api/proxy` MUST be explicitly declared in `allowedDomains` in `server.ts`.
   - Any external domain accessed by agent tools MUST also be declared in `tool.egress` in `src/agent-core/tools/` (AGENTS.md §13). They are one contract across two files.
2. **Authentication & Custom Claims Enforcement:**
   - Endpoints requiring authentication must invoke `authGuard` or verify Firebase ID tokens before reading request parameters.
   - Do not trust user email addresses for authorization; authorization derives strictly from verified custom claims (`role`, `tenantId`, `isSuperAdmin`).
3. **Payload & Rate Limiting:**
   - Keep Express payload size limits enforced (do not disable body size bounds).
   - Upstream API calls must include timeouts and graceful error handling.

---

## 3. Storage and route-specific invariants (`server.ts`)

- **Azure SAS:** `POST /api/storage/azure/sas` (`server.ts:5902`) is gated by
  `azureStorageLimiter` + `requireAuth()` and must confine generated blob keys to the
  caller's own `users/{uid}/` prefix. Never widen that prefix, never accept a caller-supplied
  container, and never let `AZURE_STORAGE_CONNECTION_STRING` reach the client or a log line
  (root `AGENTS.md` §12).
- `requireAuth()` is defined in `src/server/authGuard.ts`; a new privileged route composes it
  rather than re-implementing token parsing, and then applies its own tenant/role check —
  authentication is not authorization (root §6).
- The Firebase Storage bucket is not provisioned, so `VITE_STORAGE_PROVIDER=azure` is the only
  working production upload path; the auto-fallback branch cannot succeed (root §12).

## 4. Verification commands

Before completing changes in `src/server/`, run and verify:

```bash
# Type check server code
npx tsc --noEmit

# Test auth guards and access controls
npx tsx scripts/auth-guard.test.ts
npx tsx scripts/test_validate_access.ts
```
