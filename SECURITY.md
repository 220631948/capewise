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