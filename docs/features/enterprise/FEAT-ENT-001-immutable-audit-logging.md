<!--
FILE: docs/features/enterprise/FEAT-ENT-001-immutable-audit-logging.md
PURPOSE: Level B Feature Brief for Immutable Audit Logging & Enterprise Tenancy Governance.
LAST-VERIFIED: 2026-11-14 (audit storage target and writer re-verified against the working tree; portfolio reconciliation 2026-10-15 otherwise unchanged)
AUTHORITY: High (Product Feature Brief)
CHANGE NOTES:
  - 2026-11-14: corrected the platform audit target to `/platform/auditLogs/entries/{logId}` (legacy `/__platform__/superadmin/auditLogs` is read-only historical) and the writer to the Admin-SDK server route; feature intent and scope unchanged.
  - 2026-10-15 (PORTFOLIO-2026-10): Reconciled portfolio maturity, sequencing and feature-specific adverse acceptance; no implementation authorization.
  - 2026-10-12: Aligned §3 storage model with `firestore.rules:260-264` (`/tenants/{tenantId}/auditLogs/{logId}`) and `firestore.rules:193-195` (`/__platform__/superadmin/auditLogs/{logId}`), locked `allow update, delete: if false;` across all audit collections, specified `GET /api/admin/audit-logs` (`tenant_admin` confined to own `tenantId`; `super_admin` global), and replaced raw IP logging with SHA-256 `ipHash` for POPIA compliance (`PBI-018` / `OBS-001`).
-->

# FEAT-ENT-001 — Immutable Audit Logging & Tenancy Governance

## Document Control
- **Status:** `PARTIAL` — source surfaces exist; full data/end-to-end acceptance unverified; see portfolio disposition.
- **Priority:** `P2` (Score `41/60` in `05-PRODUCT-BACKLOG.md`; closes `P1` observability gap `OBS-001`) | **Spec Level:** LEVEL B (Feature Brief)
- **Owner:** Principal Security Architect / Enterprise Compliance Officer
- **Product Domain:** Enterprise & Governance (`ENT`)
- **Source Documents:** `SRC-007`, `SRC-012`, `SRC-014`, `SRC-026`, `ADR-001`

---

## Portfolio disposition — 2026-10-15

- **Evidence classification:** `partially-implemented-verified`. Source inspection and historical test records do not constitute a new runtime acceptance run.
- **Sequence / buyer outcome:** Retain security baseline; defer enterprise SIEM packaging.
- **Required boundary:** Client rules preventing mutation do not prove storage immutable against privileged server credentials. Define retention/access/redaction separately and keep buyer emails, tokens and report contents out of unnecessary logs.
- **Acceptance / adverse case:** Tenant A cannot query Tenant B events; failed required audit writes cannot be reported as audited success; a hashed IP is treated as potentially linkable data, not anonymous by assertion.
- **Traceability:** [portfolio](../../planning/03-FEATURE-PORTFOLIO.md), [backlog](../../planning/05-PRODUCT-BACKLOG.md), [release gates](../../planning/12-QUALITY-GATES.md), [queue](../../planning/15-NEXT-WORK-QUEUE.md). Documentation approval is not implementation or charging authority. Remaining architecture and performance figures below are proposed targets unless accompanied by dated proof.


## 1. Value Proposition & Customer Problem
Institutional financial corporations, banks, and major property funds cannot adopt SaaS platforms without immutable audit trails. When multiple team members or external consultants access sensitive parcel underwriting records, modify roles, redeem invitations, or export sealed dossiers, enterprise compliance requires an append-only, tenant-isolated record of every security-sensitive action.

---

## 2. Target Users & Commercial Mechanism
- **Target Users:** Organization Tenant Administrators (`tenant_admin`), Enterprise Compliance Officers, Platform Security Auditors (`super_admin`).
- **Commercial Packaging:** Core tenant audit trail ships in Wave 4 alongside multi-seat organization tenancy (`PBI-019`); external SIEM webhook streaming and custom enterprise retention contracts remain in Wave 5 (`RES-020`).

---

## 3. Scope & Key Capabilities
- **Canonical Append-Only Firestore Storage (`AuditLogStore`):**
  - Tenant-scoped events written by the Admin SDK to `/tenants/{tenantId}/auditLogs/{logId}` (`firestore.rules:296-300`).
  - Platform-wide and cross-tenant `super_admin` events written by the Admin SDK to `/platform/auditLogs/entries/{logId}` (`firestore.rules:210-214`). The legacy `/__platform__/superadmin/auditLogs/{logId}` collection is read-only historical (`firestore.rules:203-208`) and is retained for historical reads only.
  - Client SDK writes are denied on all audit collections in `firestore.rules` (`/platform/auditLogs/entries/{logId}`, `/__platform__/superadmin/auditLogs/{logId}`, `/audit_logs/{logId}`, `/tenants/{tenantId}/auditLogs/{logId}`): `allow create, update, delete: if false;`. Writes go through `POST /api/admin/audit-log`, which uses the Admin SDK, so not even `super_admin` can mutate or delete recorded entries via client SDK.
- **POPIA-Compliant Structured Event Schema (`AuditLogEntry`):**
  - Captures `id`, `tenantId`, `actorUid`, `actorEmail` (masked or omitted on public failures), `actorRole`, `action` (`auth.onboard`, `invite.create`, `invite.redeem`, `invite.revoke`, `member.add`, `role.change`, `dossier.export`, `dossier.seal`, `auth.rejected`), `resourceType`, `resourceId`, `outcome` (`success` | `denied` | `error`), `ipHash` (SHA-256 salted hash of client IP — never raw IP or bearer tokens), `traceId`, `metadata`, and ISO-8601 `timestamp`.
- **Express Query & Export API (`GET /api/admin/audit-logs`):**
  - Guarded by `requireAuth()` and `adminRequireRole(['tenant_admin', 'super_admin'])`.
  - `tenant_admin` callers are strictly confined to `req.auth.identity.tenantId`; `super_admin` callers can inspect `/platform/auditLogs/entries` or filter by a target `tenantId`.
  - Supports query filters (`action`, `outcome`, `actorUid`, `limit`) and `?format=csv` / `?format=json` export for compliance audits.
- **Admin Compliance Viewer (`src/components/admin/RBACDiagnosticView.tsx`):**
  - Fetches live records from `GET /api/admin/audit-logs`, eliminating the silent production fallback to fake mock rows (`superadmin123`, `tenantadmin456`).

---

## 4. Architectural & Data Dependencies
- **Technical Enablers:** `ENAB-001` (Route Auth Parity), `ENAB-003` (Firestore Rules Hardening), `ENAB-014` (Audit Stream), `OBS-001` (Security Route Audit Logging).
- **Prerequisites:** `FEAT-ADM-001` (`PBI-001` / `PBI-002`).

---

## 5. Critical Unknowns & Research Gates (Deferred to Wave 5)
- Enterprise client SIEM integration requirements (Splunk / Datadog webhook streaming) and 90-day cold storage archival in Azure Blob Storage (`RES-020`).

---
*End of Feature Brief FEAT-ENT-001*
