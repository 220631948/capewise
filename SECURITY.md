<!--
/**
 * ============================================================
 * FILE: SECURITY.md
 * PURPOSE:
 *   Security policy and vulnerability-disclosure contract for the
 *   CapeWise Urban Property Intelligence repository. Defines which
 *   branches receive security fixes, how to report a vulnerability
 *   privately, and the security invariants enforced across the
 *   platform.
 *
 * RESPONSIBILITIES:
 *   - Document supported-versions and private reporting channels
 *   - Enumerate mandatory security invariants for contributors
 *   - Remain truthful to AGENTS.md and the verified codebase
 *
 * ARCHITECTURE ROLE:
 *   Consumed by reporters, maintainers, CI, and AI agents; the
 *   version table and invariant list mirror AGENTS.md sections
 *   3, 8, and 14.
 *
 * KEY ELEMENTS:
 *   - Supported Versions table (primary branch `main`)
 *   - Reporting channels and response timeline
 *   - Security standards & invariants (secrets, tenancy,
 *     spatial validation, dependency auditing)
 *
 * DEPENDENCIES:
 *   - AGENTS.md (tenancy roles, EPSG:4326, CI gates, storage)
 *   - .github/workflows (gitleaks, CodeQL) and Dependabot
 *
 * DATA FLOW:
 *   Input: maintained repo state and CI gates
 *   Output: disclosure guidance and enforced platform invariants
 *
 * CHANGE NOTES:
 *   - 2026-09-11: renamed primary branch `master` to `main` to
 *     match the repository trunk; added the GitHub Security
 *     Advisories private-reporting channel; documented
 *     gitleaks-in-CI and the never-expose contract for
 *     AZURE_STORAGE_CONNECTION_STRING / Azure account keys;
 *     added the role/tenancy boundary invariant.
 *
 * AI AGENT NOTES:
 *   - Do not fabricate a security contact email address; the
 *     GitHub Security Advisories channel is the canonical route.
 *   - Keep env/secrets claims aligned with AGENTS.md section 8.
 * ============================================================
 */
-->

# Security Policy — CapeWise Urban Property Intelligence

## Supported Versions

CapeWise actively supports and provides security fixes for the latest release on the primary development branch.

| Branch / Version | Supported          |
| ---------------- | ------------------ |
| `main` (HEAD)    | :white_check_mark: |
| legacy tags      | :x:                |

## Reporting a Vulnerability

We take the security of the CapeWise spatial platform and user property data seriously.

If you discover a security vulnerability, please do **NOT** open a public issue. Instead, report it privately through one of these channels:

1. **GitHub Security Advisories**: Use the repository's **Security** tab → **Report a vulnerability** to file a private advisory.
2. **Email**: Contact the security team or platform maintainers privately with the details below.

**Details to Include**:

- A description of the vulnerability and its suspected impact
- Affected component, route, or endpoint (e.g. `/api/*` on the Azure App Service host, the storage SAS gate, or the spatial computation service)
- Steps to reproduce or a proof-of-concept
- The CapeWise version / branch affected
- Any mitigating factors you have identified

**Response Timeline**:

- **Acknowledgement**: We will acknowledge your report within 48 hours.
- **Triage**: A maintainer will triage and respond with next steps within 5 business days.
- **Disclosure**: We follow a coordinated disclosure process and will credit the reporter unless anonymity is requested. No public disclosure happens before a fix is available.

## Security Standards & Invariants

Contributors must uphold the following invariants for every change.

### Credential Protection

- Secrets stay server-side only. `AZURE_STORAGE_CONNECTION_STRING` and Azure account keys must NEVER be committed, logged, echoed into chat, pasted into issues, or embedded in client bundles. Azure Blob access from browsers is only safe via short-lived, server-minted SAS URLs (`POST /api/storage/azure/sas`).
- Repository writes are scanned by **Gitleaks** in CI; a secret leak blocks the merge.
- `.env*` files are gitignored; never force-add them.

### Role & Tenancy Boundaries

- Access follows the three-tier custom-claim model from AGENTS.md section 3: `super_admin`, `tenant_admin`, `standard_user`.
- Users are confined to their `tenantId`; write-escalation of one's own role is forbidden at the Firestore rules layer.
- Storage SAS tokens are confined to the requester's `users/{uid}/` scope.

### Spatial Data Validation

- All coordinates stored or exchanged at the interchange boundary must be WGS84 `[longitude, latitude]` (EPSG:4326) within `[-180,180]` longitude and `[-90,90]` latitude.
- Reject Null-Island `[0,0]` analytic centers with structured exceptions; validate topology before parcel geometry updates.

### Dependency Auditing

- Dependencies are continuously audited via **Dependabot** (automated PRs for vulnerable or outdated packages) and **CodeQL** static analysis in CI.
- CI security workflows (`ci.yml`, `codeql.yml`) must pass before a merge to the trunk.

## Incident Response & Statutory Breach Reporting Runbook

CapeWise operates in South Africa and processes tenant account, valuation objection, and property-intelligence data subject to the **Protection of Personal Information Act, 2013 (POPIA)** and the **Cybercrimes Act, 2020 (Act 19 of 2020)**.

### Escalation Roles & Ownership

| Role | Primary Owner | Responsibilities |
| --- | --- | --- |
| **Security Incident Commander (IC)** | Platform Security / Engineering Lead | Triage severity, coordinate technical containment, preserve forensic evidence, and run post-incident review |
| **Information Officer (POPIA)** | Designated Compliance Lead / Executive Officer | Assess POPIA Section 22 notification triggers, file Information Regulator notices, and approve affected data-subject communications |
| **Legal & Regulatory Counsel** | Legal / Compliance Lead | Validate statutory thresholds under POPIA Section 22 and Cybercrimes Act Section 54, and oversee SAPS reporting |
| **Tenant Notification Coordinator** | Customer Operations / Platform Lead | Deliver verified breach notices and remediation guidance to impacted `tenant_admin` contacts |

### Audit Log Retention & Forensic Integrity Policy

- **Storage & Scope**: Security and compliance events (`auth.rejected`, `role.change`, `dossier.seal`, `dossier.export`, `auth.onboard`, `tenant.invite.redeemed`, `tenant.member.added`, and billing/impersonation events) are recorded as immutable append-only records through `AuditLogService` into tenant-scoped (`/tenants/{tenantId}/auditLogs`) and platform-scoped (`/platform/auditLogs/entries`) collections.
- **Privacy & Redaction**: Raw client IP addresses are never stored; client IPs are hashed with SHA-256 plus the mandatory server-side `AUDIT_IP_SALT` secret (validated at server startup). Passwords, bearer tokens, invite codes, and API keys are stripped, and email addresses are masked prior to persistence and stdout logging.
- **Retention Schedule**:
  - **Hot queryable tier (90 days)**: Immediately queryable via `GET /api/admin/audit-logs` for active incident triage and tenant compliance audits.
  - **Cold archival tier (5 years minimum)**: Retained in immutable archival storage for 5 years from creation to satisfy POPIA accountability, statutory valuation objection evidence verification, and Cybercrimes Act evidentiary preservation.
  - **Litigation / Incident Hold**: Any audit records associated with an active security incident, POPIA Section 22 notice, or SAPS Section 54 report are placed on indefinite legal hold until formally released by Legal & Regulatory Counsel.

### POPIA Section 22 Breach Notification Procedure

1. **Trigger**: Reasonable grounds exist to believe that personal information of a data subject has been accessed or acquired by any unauthorized person.
2. **Timeline**:
   - **0–4 hours (Triage)**: Security Incident Commander confirms scope, correlates `auth.rejected`, `role.change`, `dossier.seal`, and `dossier.export` audit records by `correlationId` and `ipHash`, and notifies the Information Officer.
   - **4–24 hours (Containment & Assessment)**: Revoke compromised credentials/sessions, rotate affected secrets (`AUDIT_IP_SALT`, Firebase service account keys, API keys), and determine affected tenants and data categories.
   - **As soon as reasonably possible (Notification)**: The Information Officer notifies both the **Information Regulator (South Africa)** (via the Information Regulator eServices portal / Security Compromise Notification Form SCN1) and affected data subjects / `tenant_admin` contacts, unless delayed at the written request of SAPS or the Information Regulator to avoid impeding a criminal investigation.
3. **Mandatory POPIA Section 22(5) Notice Contents**:
   - Description of the possible consequences of the security compromise.
   - Description of the measures CapeWise has taken or intends to take to address the compromise.
   - Recommendations on measures affected data subjects can take to mitigate potential adverse effects.
   - Identity of the unauthorized person who accessed or acquired the personal information, if known.
   - Contact details of the Information Officer (and GitHub Security Advisories / support escalation channel for follow-up).

### Cybercrimes Act Section 54 Reporting Procedure (72-Hour SAPS Deadline)

1. **Trigger**: CapeWise becomes aware that its computer system, API host, or cloud storage is involved in the commission of a Cybercrimes Act offence (including unlawful access, unlawful interception, data interference, ransomware/extortion, or cyber fraud).
2. **Mandatory 72-Hour Statutory Deadline**:
   - Within **72 hours of becoming aware** of the offence, Legal & Regulatory Counsel and the Information Officer must file a formal report with the **South African Police Service (SAPS)** Cybercrime Unit.
3. **Mandatory Evidence Preservation**:
   - Immediately snapshot and preserve all relevant immutable audit logs (`auth.rejected`, `role.change`, `dossier.seal`, `dossier.export`), request correlation IDs, salted IP hashes, cryptographic report seals, and server telemetry without alteration.
   - Record chain-of-custody metadata (collector identity, UTC timestamp, SHA-256 digest of exported evidence bundles) for SAPS handover.

### Post-Incident Review Checklist

- [ ] Confirm root cause is remediated and covered by automated regression tests (`npm run test:all`, `npm run security:gate`).
- [ ] Verify all compromised tokens, sessions, API keys, and service credentials have been rotated.
- [ ] Confirm POPIA Section 22 notifications (Information Regulator + affected data subjects) and Cybercrimes Act Section 54 SAPS report (within 72 hours, if triggered) are logged with reference numbers.
- [ ] Publish an internal post-mortem within 5 business days and update `docs/SECURITY.md` with any newly identified controls.