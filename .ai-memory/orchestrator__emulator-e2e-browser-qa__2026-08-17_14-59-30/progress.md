# Parallel QA & Improvement Sprint — Progress

## Status: ACTIVE — Full Parallel Fan-Out

## Auth Fix (DONE)
- [x] Fixed `/api/seed` to use deterministic passwords matching demo auth buttons
- [x] Fixed `verifyAuthToken` JWT fallback — double-gated (emulator + non-production)
- [x] Fixed `firestore.rules` — safe `get()` access for custom claims
- [x] Fixed `firebase.ts` — force `127.0.0.1` for emulator connections
- [x] Fixed `firebase.ts` — use `(default)` database ID in emulator mode
- [x] All 3 test accounts verified via Auth emulator REST API

## Credentials (Verified Working)
| Role | Email | Password | UID |
|------|-------|----------|-----|
| super_admin | fdavids0214@gmail.com | CapeWise_Admin_2026! | o2U7PpFq2ofuPvVXNtxF9foxZdw1 |
| tenant_admin | admin@companya.com | TenantAdmin_2026! | eKcr8xABVOR2STqPaptsMP3nAUZ2 |
| standard_user | user@companya.com | StandardUser_2026! | JknQAR4KwQat2hHELdVoMrUs6rk2 |

## Parallel Lanes (LAUNCHING)
1. **Lane A — Browser QA (Standard User)**: Sign in, onboard, map, projects, tasks, drawings
2. **Lane B — Browser QA (Tenant Admin)**: Dashboard, team, roles, permissions, settings
3. **Lane C — Browser QA (Super Admin)**: Admin dashboard, tenants, users, roles, impersonation
4. **Lane D — Security Audit**: firestore.rules, CORS, rate limiting, token handling
5. **Lane E — UI/UX & Accessibility**: Design system compliance, WCAG, responsive, dark mode
6. **Lane F — Code Quality**: TypeScript strictness, unused imports, dead code, performance
