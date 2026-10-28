<!--
FILE: src/server/AGENTS.md
PURPOSE: Scoped engineering instructions for Express 5 server runtime, routing, auth guards, and proxy endpoints.
LAST-VERIFIED: 2026-10-28 (route/transport claims re-checked by grep at fcdb8a2)
CHANGE NOTES:
  - 2026-10-09: Created per Master Task v3.0 directory-scoped instruction architecture.
  - 2026-10-17: citation-pointer correction: §3 Azure SAS pointer repointed from the stale `server.ts:5680` to `server.ts:5889`, re-verified against the working tree (HEAD f8aba76); pointer-only, no behavioral rule change.
  - 2026-10-28: line-number pointer retired in favour of a route lookup. The cited line was wrong again (5889, then 5902 on an unmerged branch, vs the route's actual position at fcdb8a2) — the number has now drifted three times, so it is no longer cited. Scope extended to the root-level `server/` directory, which no instruction file covered.
-->

# CapeWise Server Instructions (`src/server/AGENTS.md`)

This file governs the Express 5 HTTP server runtime, middleware, routing, and proxy endpoints in `src/server/` and `server.ts`. Universal platform rules remain in the repository root [`../../AGENTS.md`](../../AGENTS.md).

---

## 1. Architectural Scope & Server Boundaries

- **`server.ts`:** Single-process Express 5 application hosting `/api/*` endpoints, serving production static assets, and mounting Vite middleware in development mode.
- **`src/server/authGuard.ts`:** Bearer token authentication middleware, Firebase ID token verification, and tenant/role extraction.
- **`src/server/functions/`:** Server-side computational functions and helper integrations.
- **Root-level `server/`:** Also in scope — `server/mcp/spatialServer.ts` (MCP session/tenant boundary) and `server/middleware/geometrySanitizer.ts` (EPSG:4326 bounds, Null-Island rejection). No importer of either was found at the 2026-10-28 audit. Treat them as unwired legacy: they encode real security rules but nothing enforces them until something imports them.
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

- **Azure SAS:** `POST /api/storage/azure/sas` in `server.ts` is gated by
  `azureStorageLimiter` + `requireAuth()` and must confine generated blob keys to the
  caller's own `users/{uid}/` prefix. Never widen that prefix, never accept a caller-supplied
  container, and never let `AZURE_STORAGE_CONNECTION_STRING` reach the client or a log line
  (root `AGENTS.md` §12). Locate the route by name — `grep -n "storage/azure/sas" server.ts` —
  never by line number; the cited line was wrong three times running.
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

## 5. Local escalation

Stop and ask before: widening the `allowedDomains` proxy allowlist or a tool's `tool.egress` set
(one contract, two files); changing `requireAuth()`/`authGuard` composition or adding a privileged
route; changing the SAS `users/{uid}/` prefix or any credential handling; or wiring the root-level
`server/` modules into the request path — that converts unwired security code into live enforcement.
Root `AGENTS.md` §11 owns the general approval ladder; these are only the local triggers.
