<!--
============================================================
FILE: .github/SECURITY.md
PURPOSE:
  Responsible disclosure policy: scope, how to report privately,
  and what reporters can expect. No published contact email
  exists, so reports route through GitHub private advisories.

RESPONSIBILITIES:
  - Define in-scope surface and private reporting channel

ARCHITECTURE ROLE:
  Linked from issue forms and the repo security tab.

KEY ELEMENTS:
  - Supported versions, private report route, response SLO

DEPENDENCIES:
  - GitHub private vulnerability reporting (advisories/new)

DATA FLOW:
  Input:
    Private advisory
  Output:
    Triaged fix + coordinated disclosure

CHANGE NOTES:
  - Never publish a contact email here without owner approval
  - Keep version scope aligned with the default branch reality

AI AGENT NOTES:
  - Never ask reporters to post PoCs in public issues
============================================================
-->

# Security Policy

## Supported Versions

| Version | Supported |
| ------- | --------- |
| `main` branch | Yes |
| Older tags / `master` mirror | Best effort only |

## Reporting a Vulnerability

**Do not open a public issue.** File a private advisory:

https://github.com/220631948/capewise/security/advisories/new

Include: affected endpoint or file, reproduction steps, impact
assessment, and (optionally) a suggested fix. Do not include live
credentials of any kind.

## Scope of Interest

- Authentication and the three-tier role model (`super_admin`,
  `tenant_admin`, `standard_user`), especially role-escalation paths
- `/api/proxy` allowlist enforcement (SSRF boundary)
- Firebase ID-token verification on `/api/*`
- Azure SAS minting and `users/{uid}/` confinement
- Secret exposure in code, logs, bundles, or workflow runs

## Response Expectations

- Acknowledgment within 5 business days.
- Coordinated fix and disclosure; reporters credited unless anonymity
  is requested.
