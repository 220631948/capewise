# Phase 0 — Bootstrap Artifact

- **Phase ID**: 0
- **Objective**: Establish the real execution environment, dev server, test credentials, and git baseline.
- **Timestamp**: 2026-08-27T13:48:00+02:00
- **Owner**: Principal QA Orchestrator

## 1. Environment Baseline

- **Workspace Path**: `/home/mr/Desktop/firebase-project`
- **Application URL**: `http://localhost:3000` (`http://127.0.0.1:3000`)
- **Dev Server Process**: `tsx server.ts` (Express + Vite middleware)
- **Dev Server Status**: Healthy (HTTP 200 returned from `/api/health`, `mode: development`, `hasAdmin: true`)
- **Git Commit Baseline**: `6c8d0afd451473d294e775b7b6cde984125df782`

## 2. Legitimate Seeded Credentials

| Role | Email | Password | UID | Tenant Container |
| :--- | :--- | :--- | :--- | :--- |
| **Super Admin** | `fdavids0214@gmail.com` | `CapeWise_Admin_2026!` | `o2U7PpFq2ofuPvVXNtxF9foxZdw1` | *System-Global* |
| **Tenant Admin** | `admin@companya.com` | `TenantAdmin_2026!` | `eKcr8xABVOR2STqPaptsMP3nAUZ2` | `tenant_companya` |
| **Standard User** | `user@companya.com` | `StandardUser_2026!` | `JknQAR4KwQat2hHELdVoMrUs6rk2` | `tenant_companya` |

## 3. Browser Forensics Surface

- **Chrome DevTools MCP**: Active and connected (`chrome-devtools` server with full toolsuite: `lighthouse_audit`, `performance_start_trace`, `take_screenshot`, `evaluate_script`, `click`, etc.).

## 4. Phase 0 Gate Check

- [x] Project root known: `/home/mr/Desktop/firebase-project`
- [x] Dev command verified: `npm run dev` (`tsx server.ts`)
- [x] Target URL verified: `http://localhost:3000`
- [x] Legitimate credentials verified: `credentials_export.md`
- [x] Browser tooling verified: Chrome DevTools MCP live
- [x] Initial Git state recorded: `6c8d0afd451473d294e775b7b6cde984125df782`

**Gate Result**: `PASS` → Transitioning to **Phase 1: Dynamic Resource Discovery**.
