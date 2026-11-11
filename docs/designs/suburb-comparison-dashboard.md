# CapeWise Security Audit Design Document

* **Author:** COURAGE THE COWARDLY DOG
* **Date:** 2026-11-08
* **Status:** Draft
* **Target:** https://capewise-fd-dev.web.app/ (Firebase Hosting SPA)
* **Backend:** Express on ports 3001/3010 (Azure)

## The Problem

CapeWise is a Firebase-hosted SPA with an Express backend that handles commercial wedge/parcel data. The application has several security concerns:

1. Firebase configuration (including apiKey) is exposed in client-side code at `src/lib/firebase.ts`
2. Hybrid Firebase + Express authentication with `verifyIdToken` on protected endpoints
3. CORS configured with an allowlist but allows credentialed cross-origin requests
5. No Content-Security-Policy header is set
6. Firestore security rules are reported as "production" but unverified
7. Multiple third-party API keys (Google Maps, etc.) may be exposed

Agents need a controlled, auditable way to run web penetration testing tools against this target.

## Overview

This design specifies using the kali-pentest-mcp MCP server at `/home/mr/.kali-pentest-mcp/server.py` to run web penetration testing against https://capewise-fd-dev.web.app/ and its Express backend. The server exposes 15 tools including recon, enum, vuln, exploit, zap, sslscan, wafw00f, hydra, wpscan, ffuf, report, mobile, job-status, job-cancel, and health.

All evidence is written to `/home/mr/sec-reports/` with SHA-256 integrity manifests. Non-allowlisted targets require pre-approval via `sudo kali-pentest approve <job_id> <target>`.

## Goals

1. Perform OWASP Top 10 security audit on capewise-fd-dev.web.app
2. Test Firebase Auth integration and ID token validation on Express backend
3. Identify exposed API keys and secrets in client-side code
4. Test CORS misconfigurations on Express backend
5. Verify SSL/TLS configuration with sslscan
6. Detect WAF with wafw00f
7. Run directory/file enumeration with ffuf and gobuster
8. Run vulnerability scan with nuclei
9. Run ZAP active scan via REST API
10. Write all evidence to /home/mr/sec-reports/ with integrity verification

## Non-Goals

1. Testing external network targets beyond capewise-fd-dev.web.app and localhost
2. Burp Suite automation (Community edition has no REST API)
3. Docker isolation for exploit tools (host execution in v1)
4. Mobile app testing (no mobile app in scope)
5. Idempotency keys or automatic rollback (deferred to v2)

## Technical Plan

### Architecture Overview

```
[AI Agent] --> [MCP Phase Tool] --> [Allowlist Check] --> [Target Validation] --> [Execution Manager] --> [Evidence to /home/mr/sec-reports/]
                                                            |
                                                            v
                                                     [Unix Socket Approval] (for non-allowlisted targets)
```

### Components

1. **MCP Server** (`/home/mr/.kali-pentest-mcp/server.py`)
   - Raw `mcp` 1.22.0 library
   - Exposes 15 phase tools
   - Exposes health endpoint via MCP
   - Checks Unix socket for approval records before each scan
   - Serves FastAPI web dashboard on port 8765

2. **Allowlist Module**
   - Reads allowlist.json (localhost, localhost:*, 127.0.0.1, 127.0.0.1/*, ::1, *.lan, *.local)
   - Checks every target before any scan

3. **Approval Module**
   - Unix socket listener for `kali-pentest approve <id>` records
   - Admin CLI run in real terminal with sudo writes approval to socket
   - Append-only audit log to `/home/mr/sec-reports/audit/`

4. **Phase Tool Modules**
   - recon: whatweb (quick, synchronous)
   - enum: gobuster, dirb, nikto (quick to medium)
   - vuln: nuclei (long)
   - exploit: commix, hydra (long, requires pre-approval)
   - wpscan: WordPress scanner (requires pre-approval)
   - ffuf: Web fuzzer (requires pre-approval)
   - zap: ZAP proxy automation (requires pre-approval)
   - sslscan: SSL/TLS scanner
   - wafw00f: WAF detector
   - report: Aggregate evidence into markdown
   - mobile: apktool (static), frida (dynamic) - N/A for this engagement

5. **Execution Manager**
   - All tools synchronous with agent-chosen timeout (max 3600 seconds)
   - Checkpoint/resume: each scan writes checkpoint state
   - Concurrency cap (default 3) + per-target lock with 30-minute TTL

6. **Observability Module**
   - Structured JSON logs with agent attribution and correlation ID
   - Health endpoint
   - Append-only audit log

7. **Evidence Module**
   - Writes to /home/mr/sec-reports/ with 0700 permissions
   - SHA-256 checksums to manifest file
   - Each evidence file embeds schema_version (1) and false_positive flag

8. **Web Dashboard** (FastAPI, port 8765)
   - GET / - dashboard index
   - GET /evidence - list all evidence files
   - POST /evidence/{filename}/false-positive - flag/unflag false positives
   - GET /approvals - list pending approval records
   - GET /health - server health status

### Files to Create

- `/home/mr/.kali-pentest-mcp/server.py` - MCP server implementation (EXISTS)
- `/home/mr/.kali-pentest-mcp/allowlist.json` - allowlist configuration (EXISTS)
- `/home/mr/.kali-pentest-mcp/config.yaml` - server configuration (EXISTS)
- `/home/mr/.kali-pentest-mcp/kali-pentest-cli` - admin CLI for approvals (EXISTS)
- `/home/mr/.kali-pentest-mcp/install.sh` - install script for agent roots (EXISTS)
- `/home/mr/sec-reports/` - evidence directory (EXISTS, 0700)
- `/home/mr/sec-reports/audit/` - audit log directory (EXISTS)
- `/home/mr/.kali-pentest-mcp/locks/` - concurrency lock directory (EXISTS)

### Files to Modify

- OpenCode MCP config (`~/.config/opencode/opencode.json`) - kali-pentest-mcp registered (EXISTS)
- Claude Code MCP config (`~/.claude/settings.json`) - kali-pentest-mcp registered (EXISTS)
- Antigravity/Gemini MCP config (`~/.gemini/mcp_config.json`) - kali-pentest-mcp registered (EXISTS)
- Codex MCP config (`~/.codex/config.toml`) - kali-pentest-mcp registered (EXISTS)
- CapeWise `.mcp.json` - kali-pentest-mcp registered (EXISTS)
- CapeWise `.claude/settings.local.json` - Skill(kali-pentest) permitted (EXISTS)
- CapeWise `AGENTS.md` - Kali Pentest MCP Integration section added (EXISTS)

### API Changes

None to existing tools. The MCP server adds 15 tool endpoints (9 original + 6 new: hydra, wpscan, ffuf, zap, sslscan, wafw00f).

## Alternatives Considered

### Alternative A: Use kali-pentest-mcp server (this concept)
**Status:** Adopted
Provides allowlist enforcement, Unix-socket approval, structured observability, and Docker-free host execution.

### Alternative B: Direct shell invocation
**Status:** Rejected by author
Zero new code but no allowlist enforcement, no approval channel, no structured observability.

### Alternative C: Burp Suite automation
**Status:** Rejected by author
Burp Community has no REST API and no headless mode.

### Alternative D: Evidence-only MCP server
**Status:** Rejected by author
Filesystem MCP server already covers evidence read/write.

## Detailed Implementation

### Implementation Order

1. Install kali-pentest-mcp server (COMPLETE)
2. Register MCP server into agent roots (COMPLETE)
3. Start ZAP daemon (COMPLETE - running on port 8080)
4. Start kali-pentest-mcp server (COMPLETE - running)
5. Start FastAPI dashboard (COMPLETE - tested)
6. Run recon on capewise-fd-dev.web.app
7. Run enum on capewise-fd-dev.web.app
8. Run vuln scan with nuclei
9. Run sslscan on SSL/TLS endpoints
10. Run wafw00f to detect WAF
11. Run ZAP active scan
12. Generate report

### Files to Create

- `/home/mr/.kali-pentest-mcp/server.py` - MCP server (15 tools)
- `/home/mr/.kali-pentest-mcp/allowlist.json` - allowlist configuration
- `/home/mr/.kali-pentest-mcp/config.yaml` - server configuration
- `/home/mr/.kali-pentest-mcp/kali-pentest-cli` - admin CLI
- `/home/mr/.kali-pentest-mcp/install.sh` - install script
- `/home/mr/sec-reports/` - evidence directory
- `/home/mr/sec-reports/audit/` - audit log directory
- `/home/mr/.kali-pentest-mcp/locks/` - concurrency lock directory

### MCP Tool Endpoints

```
recon(target, timeout) -> JobResult
enum(target, timeout) -> JobResult
vuln(target, timeout) -> JobResult
exploit(target, timeout, job_id) -> JobResult
wpscan(target, timeout, job_id) -> JobResult
ffuf(target, wordlist, timeout, job_id) -> JobResult
zap(target, timeout, job_id) -> JobResult
sslscan(target, timeout, job_id) -> JobResult
wafw00f(target, timeout, job_id) -> JobResult
report(target) -> ReportResult
mobile(target, mode, timeout) -> JobResult
job-status(job_id) -> JobStatus
job-cancel(job_id) -> CancelResult
health() -> HealthStatus
```

### Return Type Definitions

**JobResult:** { job_id: str, status: str, output_path: str, exit_code: int, duration_seconds: float }
**JobStatus:** { job_id: str, status: str, progress_percent: float, started_at: str, updated_at: str }
**CancelResult:** { job_id: str, cancelled: bool, reason: str }
**HealthStatus:** { status: str, version: str, uptime_seconds: float, checks: list }
**ReportResult:** { target: str, report_path: str, findings_count: int, severity_counts: dict }

### Concurrency and Locking

- Concurrency cap: configurable in config.yaml, default 3
- Per-target lock: one scan per target at a time
- Lock TTL: 1800 seconds (30 minutes)
- Lock file location: /home/mr/.kali-pentest-mcp/locks/

### Evidence Integrity

- Each evidence file embeds schema_version (1) and false_positive flag
- SHA-256 checksums to manifest.json
- Manifest updated atomically via temp+replace with fcntl lock
- Retention policy: prune reports older than 30 days (lazy prune on each scan start)

### No Code Generated

This section contains file paths, rationales, pseudocode signatures, and implementation order only. No actual implementation code is generated here, per egm-draft rules.