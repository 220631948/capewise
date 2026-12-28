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

### Structured Logging & SIEM Audit Pipeline

- All server diagnostic logging must flow through the centralized redacting JSON logger (`src/server/logger.ts`), which wraps `redactAuditMetadata` and masks emails, South African ID numbers, bearer/JWT tokens, invite codes, passwords, and service-account key material before emitting structured JSON.
- Direct `console.log` calls referencing sensitive identifiers in `server.ts` or `src/server/` are blocked by `scripts/quality/security-gate.sh`.
- Server boot enforces fail-fast validation of `AUDIT_IP_SALT` (refusing empty or weak default values) and optional SIEM webhook / Sentry security alert configuration before accepting HTTP traffic.
- Security-critical events (`auth.rejected` for 401/403 denials, `role.change`, `dossier.seal`, `dossier.export`) are recorded with request correlation IDs (`X-Correlation-Id`) to append-only Firestore audit collections (`/tenants/{tenantId}/auditLogs` and `/platform/auditLogs/entries`) and dispatched asynchronously with bounded retries, strict timeouts, and circuit-breaker fallback to configured external SIEM webhooks (`SIEM_WEBHOOK_URL`) and/or `@sentry/node` security alerts.

## Audit Retention Schedule

| Audit / Telemetry Stream | Primary Store | Retention Period | Access & Disposition |
| --- | --- | --- | --- |
| Tenant security & compliance audit logs (`auth.rejected`, `role.change`, `dossier.seal`, `dossier.export`, invite/member events) | Firestore `/tenants/{tenantId}/auditLogs` + external SIEM | 5 years (online hot store: 365 days; archived immutable SIEM/cold storage: 4 additional years) | Read-only for `tenant_admin` (own tenant) and `super_admin`; append-only, no in-place mutation |
| Platform security audit logs (`system.bootstrap`, cross-tenant/anonymous `auth.rejected`) | Firestore `/platform/auditLogs/entries` + external SIEM | 5 years | Restricted to `super_admin` and incident response leads |
| Structured application stdout/stderr logs (redacted JSON) | Cloud log sink / SIEM | 90 days hot retention | Redacted at emission via `src/server/logger.ts`; auto-purged after 90 days |
| Security alert tickets & breach investigation timelines | Incident tracker / SIEM case archive | 7 years | Retained for statutory regulatory and law-enforcement auditability |

## SIEM Alert Escalation & Statutory Incident Response Runbook

### 1. SIEM Alert Triage & Escalation Tiers

| Severity | Trigger Examples | Initial Acknowledgement | Escalation Path |
| --- | --- | --- | --- |
| **SEV-1 (Critical / Active Breach)** | Suspected unauthorized PII exfiltration, `super_admin` privilege escalation, compromised service account or signing key, confirmed cross-tenant access | <= 15 minutes | On-call Security Lead -> Information Officer (POPIA) -> Executive Leadership -> Legal Counsel |
| **SEV-2 (High / Intrusion Attempt)** | Sustained burst of `auth.rejected` (401/403) across accounts or tenants, unexpected `role.change`, bulk `dossier.export` anomaly, SIEM circuit-breaker open during an active incident | <= 1 hour | On-call Backend Engineer -> Security Lead -> Affected Tenant Admin (if tenant-scoped) |
| **SEV-3 (Medium / Policy Violation)** | Isolated 403 authorization denial, invalid objector submission attempts, single failed webhook delivery recovered by retry | <= 1 business day | Security triage queue review and correlation ID inspection |

**Immediate Triage Checklist (First 60 Minutes):**
1. Pull all correlated events using the `X-Correlation-Id`, `actor.uid`, `actor.ipHash`, and `tenantId` from the SIEM sink and Firestore audit logs.
2. Contain active abuse: revoke compromised Firebase refresh tokens (`revokeRefreshTokens`), disable affected API keys/invites, rotate exposed secrets (`AUDIT_IP_SALT`, `SIEM_WEBHOOK_AUTH_TOKEN`, `FIREBASE_SERVICE_ACCOUNT_KEY`, `AZURE_STORAGE_CONNECTION_STRING`).
3. Preserve forensic evidence: export the immutable SIEM timeline and Firestore audit log slice with SHA-256 checksums before remediation alters state.
4. Determine whether personal information (POPIA) or a cybercrime offence (Cybercrimes Act) is implicated and start the statutory reporting clocks immediately.

### 2. POPIA Section 22 Notification Workflow (South Africa)

When there are reasonable grounds to believe that the personal information of a data subject has been accessed or acquired by any unauthorized person (Protection of Personal Information Act, 4 of 2013, **Section 22**):

1. **Declare Incident & Notify Information Officer (Hour 0–4):**
   - Escalate to CapeWise's designated Information Officer (or Deputy Information Officer) with the correlated SIEM/Firestore audit timeline, affected `tenantId` list, categories of personal information involved, and containment status.
2. **Notify the Information Regulator (As Soon As Reasonably Possible):**
   - Submit a formal Section 22 Security Compromise Notification (Form SCN1) to the **Information Regulator (South Africa)** via the official Information Regulator eServices portal / designated reporting channel as soon as reasonably possible after discovery, taking into account legitimate law-enforcement needs and measures required to determine the scope of the compromise and restore system integrity.
   - Include: description of possible consequences, measures taken or proposed to address the compromise, recommendations for affected data subjects, and the identity of the unauthorized person if known.
3. **Notify Affected Data Subjects & Tenant Administrators (As Soon As Reasonably Possible):**
   - Provide written notice (email or direct platform notice) containing sufficient information for data subjects to protect themselves against potential consequences (Section 22(4)–(5)).
   - Delay notification to data subjects **only** if a public body responsible for prevention, detection, or investigation of offences (e.g., SAPS) or the Information Regulator determines that notification will impede a criminal investigation (Section 22(3)).
4. **Post-Incident Recordkeeping:**
   - Record the complete incident timeline, SIEM correlation IDs, notification timestamps, and remediation actions in the 7-year compliance archive.

### 3. Cybercrimes Act Section 54 72-Hour SAPS Reporting Workflow (South Africa)

For electronic communications service providers / financial institutions or whenever a cybercrime offence under the **Cybercrimes Act, 19 of 2020 (Section 54)** is detected (including unlawful access, unlawful interception of data, unlawful interference with data or computer systems, cyber fraud, cyber extortion, or theft of credentials):

1. **Start the 72-Hour Statutory Clock (Hour 0):**
   - Immediately log the exact UTC discovery timestamp in the incident record. Section 54 mandates reporting to the **South African Police Service (SAPS)** without undue delay and, **where feasible, not later than 72 hours** after becoming aware of the offence.
2. **Preserve Evidence (Hours 0–24):**
   - Preserve all relevant SIEM audit records, correlated `auth.rejected` / `role.change` / `dossier.export` entries, salted IP hashes, request metadata, and system state in write-once storage so integrity can be attested to SAPS investigators (Section 54(1)(b)).
3. **File the SAPS Cybercrime Report (Within 72 Hours):**
   - Legal Counsel / Information Officer submits the prescribed Section 54 report to the **SAPS Directorate for Priority Crime Investigation (DPCI / Hawks) / SAPS Cybercrime Unit**, referencing:
     - Discovery timestamp and incident classification
     - Correlated audit log excerpts and affected system identifiers
     - Technical indicators of compromise (attack vectors, targeted endpoints, hashed source IPs)
     - Containment and evidence-preservation actions taken
4. **Coordinate Parallel POPIA & Law-Enforcement Actions:**
   - Document the SAPS case number (CAS number) alongside the Information Regulator SCN1 reference number. Confirm whether SAPS requests a temporary delay in data-subject notification under POPIA Section 22(3).
