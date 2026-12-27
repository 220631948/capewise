<!--
FILE: docs/operations/error-tracking.md
PURPOSE: Operations or runbook document.
LAST-VERIFIED: 2026-12-27
CHANGE NOTES: Updated Section 7 with Azure OIDC secrets for App Settings sync, hidden source map uploads via Sentry debug IDs, and release-manifest.json runtime configuration for standalone release tarballs.
-->

# Front-End Error Interception & Centralized Logging Specification

## 1. Overview
In an enterprise multi-tenant GIS environment, detecting user-facing disruptions in real time is critical to maintaining high platform availability. When an analyst is hit with a `403 Permission Denied` error or an API timeout during zoning calculations, these errors must be logged immediately.

This document specifies a structured mechanism to capture, sanitize, and securely transmit frontend exceptions—especially authorization anomalies—to a centralized server-side logging backend, preserving strict privacy controls and scrubbing all sensitive corporate/personal data prior to network transmission.

---

## 2. Error Interception Architecture

We utilize an orchestrated approach combining React Error Boundaries with global window listeners and specialized Axios/Firebase interceptors to funnel errors.

```text
  [ Error Source ]
    - React Component Crashes
    - Firebase Auth/Firestore Failures
    - FastAPI Proxy 403 Exceptions
         |
         v
  [ Local Interceptors & Handlers ]
    - React ErrorBoundary
    - Axios response.use(..., errorInterceptor)
    - window.addEventListener('unhandledrejection')
         |
         v
  [ Sanitization & Data Scrubbing Engine ] <===(Local in Browser, No Network Needed)
         |
         v (Clean, Sanitized Log Payload)
  [ Centralized API Logging Client ]
         |
         v (HTTPS Post Payload)
  [ Centralized Log Service (Laravel Endpoint / Sentry) ]
```

---

## 3. Data Scrubbing & Privacy Guardrails
To comply with global data privacy frameworks (such as POPIA in South Africa and GDPR), we must guarantee that no personally identifiable information (PII) or sensitive property holdings data leaves the client browser in raw text format.

### Scrubbing Rules & Invariants
Before formatting any telemetry JSON payload, the Sanitization Engine executes regex sweeps and key-value replacements to scrub:
*   **Authentication Secrets:** OAuth tokens, Firebase ID Tokens, API keys (matching prefix patterns `AIzaSy`, `sk-`, etc.).
*   **Personal Property Identifiers:** Names of land parcel owners, private residential addresses, phone numbers, and email accounts.
*   **Database Credentials:** Database passwords or IP routing strings found inside system stacks.

### Scrubbing Regular Expressions Definition

```typescript
const SCRUB_PATTERNS = {
  email: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
  firebaseApiKey: /AIzaSy[A-Za-z0-9-_]{35}/g,
  genericApiKey: /(key|secret|token|password)=['"][a-zA-Z0-9-_]+['"]/gi,
  erfOwnership: /(owner|holder|contact_name)\s*:\s*["'][^"']+["']/gi
};
```

---

## 4. Structured Error Payload Schema

Every captured error must conform to a strict TypeScript schema before it is accepted by the ingestion endpoint.

```typescript
export interface SanitizedErrorLog {
  eventId: string;          // UUID generated on client
  timestamp: string;        // UTC ISO-8601 string
  tenantId: string;         // Anonymized or hashed tenant identifier
  userId: string;           // Hashed User UID
  errorCategory: 'auth_failure' | 'spatial_timeout' | 'react_crash' | 'network_exception';
  message: string;          // Sanitized string message
  stackTrace?: string;      // Scrubbed call stack
  context: {
    browser: string;        // Browser User Agent
    route: string;          // Current active page path
    viewportSize: string;   // Screen resolution
    activeCoordinates?: number[]; // [lng, lat] rounded to 2 decimal places to hide exact properties
  }
}
```

---

## 5. Capturing 403 Permission Denied Anomalies

Authorization failures are rich signals indicating potential security misconfigurations or attempted privilege escalation. We intercept these through dedicated middleware and API drivers:

### A. Firebase Firestore Error Interceptors
```typescript
import { FirestoreError } from 'firebase/firestore';

export function handleFirestoreError(error: FirestoreError, tenantId: string, userId: string) {
  if (error.code === 'permission-denied') {
    const payload: SanitizedErrorLog = {
      eventId: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      tenantId: hashValue(tenantId),
      userId: hashValue(userId),
      errorCategory: 'auth_failure',
      message: `Firestore access restricted: ${error.message}`,
      context: {
        browser: navigator.userAgent,
        route: window.location.pathname,
        viewportSize: `${window.innerWidth}x${window.innerHeight}`
      }
    };
    
    // Dispatch to API
    transmitTelemetry(payload);
  }
}
```

### B. Axios / FastAPI Connection Interceptors
```typescript
import axios from 'axios';

axios.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 403) {
      const sanitizedMsg = scrubSensitiveStrings(error.message || 'API Connection forbidden');
      
      const payload: SanitizedErrorLog = {
        eventId: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        tenantId: getAnonymizedTenant(),
        userId: getAnonymizedUser(),
        errorCategory: 'auth_failure',
        message: `FastAPI 403 Forbidden: ${sanitizedMsg}`,
        context: {
          browser: navigator.userAgent,
          route: window.location.pathname,
          viewportSize: `${window.innerWidth}x${window.innerHeight}`
        }
      };
      
      transmitTelemetry(payload);
    }
    return Promise.reject(error);
  }
);
```

---

## 6. Implementation Strategy (Centralized Logger API)

1.  **Ingestion Server Route:** Laravel exposes `/api/v1/telemetry/errors` restricted strictly to POST actions. This endpoint throttles requests to 10 logs per minute per IP to prevent DoS attacks.
2.  **Telemetry Transmission Protocol:** The client-side telemetry module sends errors using the browser's native `navigator.sendBeacon()` or a non-blocking background fetch. This ensures logs are sent even if the user is currently closing the browser window or navigating away during a crash.
3.  **Local Backup Store:** If the telemetry backend is currently down, errors are serialized and stored inside the browser's `localStorage` for re-transmission during the next healthy session.

---

## 7. Active Sentry Production Configuration

CapeWise uses a centralized full-stack Sentry deployment under organization `ferdi-fd`:

- **Project:** `capewise` (Platform: `javascript` / React 19 & Node.js)
- **Client Implementation:** `src/lib/sentry.ts` initialized in `src/main.tsx` alongside `RootErrorBoundary` (`src/components/layout/RootErrorBoundary.tsx`), `RouteErrorBoundary`, and React 19 `createRoot` (`onUncaughtError` / `onRecoverableError`) hooks.
- **Server Implementation:** `src/server/sentry.ts` initialized at startup in `server.ts`, with Express 5-compatible error middleware (`createServerErrorHandler` / `setupServerErrorHandler`, avoiding deprecated `@sentry/node` `setupExpressErrorHandler`) and `registerServerProcessErrorHandlers` for `unhandledRejection`, `uncaughtException`, and graceful `SIGTERM`/`SIGINT` flush.
- **Environment Variables (all strictly optional when unset):**
  - Server (Azure App Service Application Settings / runtime env):
    - `SENTRY_DSN` — Server ingest DSN (falls back to `VITE_SENTRY_DSN` if set in shared dev env)
    - `SENTRY_ENVIRONMENT` — Explicit environment override (defaults to `NODE_ENV` or `development`); synced automatically to `capewise-fd-dev-api` (`capewise-storage-rg`) by `.github/workflows/deploy-production.yml` and `scripts/deploy-azure.sh`
    - `SENTRY_RELEASE` — Explicit release override (defaults to `capewise@<short-sha>` from `GITHUB_SHA` / `WEBSITE_COMMIT_ID` / `SCM_COMMIT_ID`, or `capewise@dev`); synced automatically to `capewise-fd-dev-api` as `capewise@<commit-sha>` prior to ZipDeploy so `dist/server.cjs` stays environment-agnostic
  - Client (Vite build-time env via `.github/workflows/deploy-production.yml` and `.github/workflows/release.yml`):
    - `VITE_SENTRY_DSN` — Public client ingest DSN (GitHub Secret `VITE_SENTRY_DSN`)
    - `VITE_SENTRY_ENVIRONMENT` — Explicit environment override (GitHub Variable `VITE_SENTRY_ENVIRONMENT`, defaults to Vite `MODE`)
    - `VITE_SENTRY_RELEASE` — Explicit release override (CI injects `capewise@<github.sha>` or `capewise@<tag>`, defaults to `capewise@dev`)
    - `VITE_SENTRY_ENABLE_DEV` — Set to `true` to opt into sending client events from `localhost` / `127.0.0.1` (disabled by default on local hosts)
    - `VITE_DISABLE_SENTRY` — Set to `true` to force-disable client Sentry on any host
- **CI/CD Secrets & Source Map Pipeline:**
  - **Azure OIDC Secrets (required for `.github/workflows/deploy-production.yml` `deploy_azure`):**
    - `AZURE_CLIENT_ID` — Entra ID App Registration / Managed Identity client ID with federated OIDC credentials for this repository and `Website Contributor` access on `capewise-fd-dev-api` (`capewise-storage-rg`)
    - `AZURE_TENANT_ID` — Azure Entra ID tenant ID
    - `AZURE_SUBSCRIPTION_ID` — Target Azure subscription ID
    - `deploy_azure` requests `id-token: write`, authenticates with `azure/login`, syncs `SENTRY_RELEASE` and `SENTRY_ENVIRONMENT` to Azure App Settings via `az webapp config appsettings set`, and then runs ZipDeploy followed by the post-deploy smoke test (`smoke_test`).
  - **Sentry Source Map Upload (`SENTRY_AUTH_TOKEN`):**
    - Production client builds (`vite.config.ts`) emit hidden source maps (`sourcemap: 'hidden'`) under `dist/assets/`, and server builds (`esbuild --sourcemap`) emit `dist/server.cjs.map`.
    - When `SENTRY_AUTH_TOKEN` is configured in GitHub Secrets, both `.github/workflows/deploy-production.yml` and `.github/workflows/release.yml` inject Sentry debug IDs, create and finalize the release, and upload client and server source maps to organization `ferdi-fd`, project `capewise`.
    - Private `.map` files are never publicly deployed: `firebase.json` ignores `**/*.map`, `scripts/package-azure-artifact.sh` excludes `dist/server.cjs.map` and strips trailing `//# sourceMappingURL=` comments, and `.github/workflows/release.yml` excludes `*.map` from `capewise-<tag>.tar.gz`.
- **Standalone Release Tarball Runtime Configuration (`capewise-<tag>.tar.gz`):**
  - Release tarballs built by `.github/workflows/release.yml` keep `dist/server.cjs` environment-agnostic and do not embed `SENTRY_RELEASE` or `SENTRY_ENVIRONMENT`.
  - When deploying or running a standalone release archive, export `SENTRY_RELEASE` from `release-manifest.json` (alongside `SENTRY_ENVIRONMENT` and `SENTRY_DSN`) before starting the server:
    ```bash
    export SENTRY_RELEASE="capewise@$(node -p "require('./release-manifest.json').tag")"
    export SENTRY_ENVIRONMENT="production"
    npm run start
    ```
- **Data Scrubbing:** Strict POPIA scrubbing via `beforeSend` hooks:
  - Strips API keys (`AIzaSy...`, `sk-...`, Bearer tokens)
  - Redacts SA 13-digit IDs, emails, phone numbers
  - Removes Erf owner names and database credentials
  - Truncates GPS coordinates to 2 decimal places
- **Alert Rules Configured:**
  - `CapeWise Critical & High Priority Issues` (Rule ID `6273264`): Triggers immediately on unhandled exceptions and existing high-priority regressions.
  - `CapeWise New Issue & Regression Alert` (Rule ID `6273268`): Notifies on first-seen issues and regressions.
- **Verification Steps:**
  1. Unit tests (no secrets required): `npx tsx --test src/lib/__tests__/sentry.unit.test.ts src/server/__tests__/sentry.unit.test.ts src/components/layout/__tests__/ErrorBoundaries.unit.test.tsx`
  2. Live pipeline check (with `SENTRY_DSN` exported in shell): `SENTRY_ENVIRONMENT=staging SENTRY_RELEASE=capewise@manual-verify npx tsx scripts/verify-sentry-pipeline.ts`
