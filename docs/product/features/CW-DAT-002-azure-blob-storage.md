<!--
 * ============================================================
 * FILE: docs/product/features/CW-DAT-002-azure-blob-storage.md
 * PURPOSE:
 *   Spec for CW-DAT-002 (Azure Blob Storage: SAS-gated uploads).
 *   COMPLETE/PRODUCTION/P1 capability via /api/storage/azure/sas issuance.
 *   Mirrors CW-PLN-002 structure per feature-registry.md.
 *
 * RESPONSIBILITIES:
 *   - Record SAS-gated upload inputs/outputs and confinement.
 *   - Acceptance criteria for direct-to-blob browser PUT path.
 *
 * ARCHITECTURE ROLE:
 *   Spec surface under docs/product/features/ linked from feature-registry.md.
 *   Evidence: server.ts SAS path with azure storage provider.
 *
 * KEY ELEMENTS:
 *   - id/title/status/delivery/priority YAML matching registry row.
 *   - Current Implementation, Evidence, Requirements, Acceptance Criteria.
 *
 * DEPENDENCIES:
 *   - feature-registry.md DAT row; server.ts /api/storage/azure/sas
 *   - VITE_STORAGE_PROVIDER=azure; account capewisefddev
 *
 * DATA FLOW:
 *   Input: registry capability text + evidence file headers.
 *   Output: audit spec (no runtime code).
 *
 * CHANGE NOTES:
 *   - Audit tone only; no new feature proposals.
 *   - Status mirrors registry exactly.
 *   - AZURE_STORAGE_CONNECTION_STRING is server-env-only, never committed.
 *
 * AI AGENT NOTES:
 *   - Cite only verified repo paths; leave uncommitted per user decision.
 *   - Uploads confined to users/{uid}/ via ID-token gating.
 * ============================================================
 -->
---
id: CW-DAT-002
title: Azure Blob Storage (SAS-gated uploads)
status: COMPLETE
delivery: PRODUCTION
priority: P1
recommendation: KEEP
owner: Data Platform Lead
confidence: HIGH
last_verified: 2026-09-21
---

# CW-DAT-002: Azure Blob Storage (SAS-Gated Uploads)

## Summary

COMPLETE/PRODUCTION/P1 capability providing SAS-gated browser uploads
direct-to-blob via `POST /api/storage/azure/sas` with `users/{uid}/`
confinement on account `capewisefddev`.

## Current Implementation

- **API**: `server.ts` — `POST /api/storage/azure/sas` SAS issuance
  (ID-token gated, `users/{uid}/` confined).
- **Provider**: `VITE_STORAGE_PROVIDER=azure` in prod builds; Firebase Storage
  unprovisioned.
- **Account**: `capewisefddev` (East US), private `app-uploads`.

## Evidence

- `server.ts` — SAS issuance path.

## Current Behavior

- Browsers PUT direct-to-blob via issued SAS tokens confined to the caller
  user prefix.

## Requirements

- SAS issuance remains ID-token gated with `users/{uid}/` confinement.
- Connection strings remain server-env-only and are never committed or
  logged.

## Acceptance Criteria

- AC-1: SAS issuance resolves via the server evidence path.
- AC-2: Upload confinement to the caller prefix is preserved.
- AC-3: Lint (`npx eslint --quiet "src/"`) and typecheck (`npx tsc --noEmit`)
  pass for the evidence paths after any edit.
