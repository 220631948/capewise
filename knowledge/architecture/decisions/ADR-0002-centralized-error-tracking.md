# Architecture Decision Record
## ADR-0002: Centralized Frontend Error Tracking & Scrubbing

**Status:** Accepted
**Date:** 2026-07-04
**Authors:** Principal GIS Architect

### 1. Context
In a multi-tenant GIS environment handling sensitive municipal and property data, client-side failures (especially `403 Permission Denied` errors) provide critical operational signals. However, default browser error telemetry (e.g., standard Sentry setups) often inadvertently captures and transmits Personally Identifiable Information (PII), Auth Tokens, and proprietary spatial coordinates across the network.

### 2. Problem
We need to capture frontend exceptions—specifically around Firebase Auth, Firestore rule rejections, and FastAPI timeouts—to maintain platform health. We must ensure:
1. No sensitive data (PII, API keys, precise Erf coordinates) leaves the client browser.
2. 403 errors are intercepted reliably to diagnose RLS (Row Level Security) and tenant mapping failures.
3. Errors are transmitted securely to a centralized backend (Laravel) without blocking the main UI thread.

### 3. Decision
We will implement a **Local-First Sanitization & Centralized Logging Engine**:
* **Interception Layer:** React Error Boundaries, Axios Response Interceptors, and Firebase Error handlers will catch unhandled exceptions.
* **Local Scrubbing Engine:** A dedicated utility (`telemetryScrubber.ts`) will run locally in the browser to strip PII, emails, Firebase API keys, and hash tenant/user IDs *before* formatting the payload.
* **Transmission Protocol:** The scrubbed payload will be transmitted via `navigator.sendBeacon()` to a rate-limited Laravel endpoint (`/api/v1/telemetry/errors`), ensuring logs are sent even if the browser window is closed.
* **Fallback Storage:** Failed transmissions will serialize into `localStorage` for retry.

### 4. Alternatives Considered
* **Off-the-shelf Sentry (Client-Side):** Rejected. While Sentry has scrubbing rules, we cannot risk accidental misconfiguration sending unscrubbed PII to a third-party SaaS provider. We prefer full control over the ingestion pipeline via Laravel.
* **Console Logging Only:** Rejected. Leaves engineers blind to production authorization issues and tenant-scoping failures.
* **Synchronous API Posts:** Rejected. `fetch` or `axios` POST requests can be cancelled if the user navigates away or closes the tab during a crash. `sendBeacon` operates asynchronously in the background.

### 5. Consequences
* **Positive:** Complete control over data privacy, ensuring GDPR/POPIA compliance while maintaining high visibility into auth failures.
* **Positive:** Non-blocking telemetry prevents degraded UX during network instability.
* **Negative:** Requires custom maintenance of the scrubbing regex engine and a dedicated ingestion endpoint in Laravel.

### 6. Risks
* **Regex Evasion:** Novel key formats or PII structures might bypass the scrubbing engine. Regular audits of the scrub patterns are required.
* **Ingestion DoS:** The Laravel endpoint could be spammed. Strict IP-based rate limiting (e.g., 10 req/min) is mandatory.

### 7. Related ADRs
* `ADR-0001-heterogeneous-gis-stack.md` (Governs the Laravel backend ingestion point)
