<!--
============================================================
FILE: docs/deployment/production-deployment-guide.md
PURPOSE:
  Production deployment runbook for the CapeWise dual-cloud split
  topology (Firebase Hosting SPA + Azure App Service API + Blob).
  Documents CI/CD triggers, local deploy scripts, Azure settings,
  smoke gates, rollback, and troubleshooting.

RESPONSIBILITIES:
  - Declare production endpoints, secrets, and pipeline stages
  - Mirror scripts/smoke-test-deployment.ts assertions truthfully

ARCHITECTURE ROLE:
  Human/operator runbook consumed alongside
  .github/workflows/deploy-production.yml and scripts/deploy-*.sh.

KEY ELEMENTS:
  - Sections 1-7: topology, CI/CD, local runbook, Azure config,
    smoke gates, rollback, troubleshooting

DEPENDENCIES:
  - .github/workflows/deploy-production.yml
  - .github/workflows/watchlist-batch-monitor.yml
  - scripts/deploy-all.sh, deploy-azure.sh, deploy-firebase.sh, deploy-functions.sh
  - scripts/run-watchlist-batch-monitor.mjs
  - scripts/smoke-test-deployment.ts

DATA FLOW:
  Input:
    Operator intent (deploy target, emergency skip-tests flag)
  Output:
    Deployed SPA/API/Cloud Functions verified by the 6 smoke gates in section 5

CHANGE NOTES:
  - Section 5 must mirror smoke-test assertions exactly: health
    asserts status ok + ISO timestamp (no mode field); Null-Island
    accepts spatial_threshold_failure OR invalid_coordinates;
    unauthenticated POST /api/watchlists/monitor/batch asserts HTTP 401
    (UNAUTHORIZED_SCHEDULER) instead of HTTP 503 (SCHEDULER_SECRET_UNCONFIGURED)
  - 2026-12-30: Documented Firebase Cloud Functions deployment (`deploy_functions`
    job, `scripts/deploy-functions.sh`, `npm run deploy:functions`), scheduled
    Express batch monitoring (`.github/workflows/watchlist-batch-monitor.yml`),
    `ENABLE_CLOUD_FUNCTION_SPATIAL_MONITOR` duplicate-polling guard, and
    `WATCHLIST_MONITOR_SECRET` provisioning & rotation.
  - Endpoint/secret changes must stay in sync with the workflow file

AI AGENT NOTES:
  - Never commit Azure connection strings or publish profiles here
  - Trunk protection applies: changes land via feature branch + PR
============================================================
-->

# CapeWise Production Deployment Guide & Runbook

**Last Updated:** 2026-12-30  
**Status:** Active Production  
**Governing Architecture:** Dual-Cloud Split Topology (Firebase Hosting SPA + Firebase Cloud Functions + Azure App Service API + Azure Blob Storage)

---

## 1. System Architecture & Topology

CapeWise utilizes an enterprise split-cloud architecture designed for zero cross-cloud latency, strict tenant data isolation, and cost-effective scaling:

```
                  ┌─────────────────────────────────────────────────────────┐
                  │                      User Browser                       │
                  └────────────┬──────────────────────────────┬─────────────┘
                               │                              │
                    Static SPA │                              │ API & Vector Tiles
                (HTML/JS/Assets)                              │ (/api/*)
                               │                              │
                               ▼                              ▼
                 ┌───────────────────────────┐  ┌───────────────────────────┐
                 │     Firebase Hosting      │  │     Azure App Service     │
                 │    (capewise-fd-dev)      │  │   (capewise-fd-dev-api)   │
                 │   capewise-fd-dev.web.app │  │  Node 22 LTS / B1 Linux   │
                 └─────────────┬─────────────┘  └─────────────┬─────────────┘
                               │                              │
                               │ Storage SAS Tokens           │ SAS Minting & Tiles
                               │                              ▼
                               │                ┌───────────────────────────┐
                               └───────────────►│    Azure Blob Storage     │
                                                │      (capewisefddev)      │
                                                │    app-uploads container  │
                                                └───────────────────────────┘
```

### Active Production Endpoints

| Service | Host URL | Tech Stack | Purpose |
|---|---|---|---|
| **Client Frontend** | `https://capewise-fd-dev.web.app` | Vite ^8.3.5 + React 19 SPA (Firebase Hosting) | User interface, MapLibre GL map canvas, property valuation tools. |
| **Cloud Functions** | Firebase project `capewise-fd-dev` | Firebase Cloud Functions (`nodejs24`, `functions/src/index.ts`) | Firestore triggers (`onPropertyCreated`, `onPropertyUpdated`), `gisAgent`, `validateInviteCode`, and gated `scheduledSpatialMonitoringAgent`. |
| **Backend API** | `https://capewise-fd-dev-api.azurewebsites.net` | Express 5 bundled to `dist/server.cjs` (Azure App Service) | Full-stack REST API, Places proxy, vector tile server (`/api/tiles/*`), autonomous agent core (`/api/agent/run`), and scheduled watchlist batch monitor (`/api/watchlists/monitor/batch`). |
| **Blob Storage** | `https://capewisefddev.blob.core.windows.net` | Azure Storage Account (`capewisefddev`, East US) | Direct-to-blob file uploads, master cadastre PMTiles, raster solar tiles. |
| **Health Probe** | `https://capewise-fd-dev-api.azurewebsites.net/api/health` | Express route | Production uptime monitoring and post-deploy health validation. |

---

## 2. Automated CI/CD Pipeline (GitHub Actions)

Continuous deployment is orchestrated via **`.github/workflows/deploy-production.yml`**.

### Workflow Triggers
1. **Manual Trigger (`workflow_dispatch`)**: Allows selective deployment targets (`all`, `azure-only`, `firebase-only`, or `functions-only`) and optional test skipping (`skip_tests`) for emergency rollouts.

### Pipeline Stages
1. **`validate_and_test`**:
   - Runs ESLint and TypeScript typecheck via `./.github/actions/run-gates`.
   - Runs all discovered CI-safe test suites via `npm run test:all` (unless `skip_tests` is enabled).
2. **`deploy_azure`**:
   - Builds production bundle (`npm run build`).
   - Packages `dist/server.cjs`, `package.json`, `public/data/suburb-choropleth.geojson`, and optional `firebase-applet-config.json` into a deployable zip archive via `scripts/package-azure-artifact.sh`.
   - Deploys to `capewise-fd-dev-api` using `azure/webapps-deploy@v3`.
3. **`deploy_firebase`**:
   - Builds static SPA (`npm run build`).
   - Deploys `dist/` to `capewise-fd-dev` using `FirebaseExtended/action-hosting-deploy@v0`.
4. **`deploy_functions`**:
   - Installs `firebase-tools` and authenticates using `FIREBASE_SERVICE_ACCOUNT` via a `chmod 600` temporary `GOOGLE_APPLICATION_CREDENTIALS` file (cleaned up on exit, never logged).
   - Runs `firebase deploy --only functions --project capewise-fd-dev --non-interactive`, which executes `firebase.json` `functions.predeploy` hooks (`npm --prefix functions ci` and `npm --prefix functions run build`) and deploys all five exports in `functions/src/index.ts`.
5. **`smoke_test`**:
   - Executes `scripts/smoke-test-deployment.ts` to assert that live API, SPA, and watchlist batch scheduler readiness gates pass.

### Scheduled Watchlist Batch Monitoring (`.github/workflows/watchlist-batch-monitor.yml`)
- Runs every 6 hours (`0 */6 * * *`) and supports manual `workflow_dispatch` with optional `limit` (1–50, default 20) and `max_pages` (1–50, default 50).
- Uses a non-cancelling concurrency group (`watchlist-batch-monitor`) and `timeout-minutes: 15` so overlapping cron or manual runs never execute in parallel or run away.
- Invokes `scripts/run-watchlist-batch-monitor.mjs`, which posts to `POST /api/watchlists/monitor/batch` with header `x-watchlist-monitor-secret`, follows `nextCursor` with a strict page cap and cycle detection, and logs checked watchlist counts without ever printing `WATCHLIST_MONITOR_SECRET`.
- **Duplicate-polling guard**: `scheduledSpatialMonitoringAgent` in `functions/src/spatialMonitoringAgent.ts` remains exported and deployed, but skips execution by default while Express batch monitoring is the active scheduler. To re-enable Cloud Function polling (only after disabling `.github/workflows/watchlist-batch-monitor.yml`), set `ENABLE_CLOUD_FUNCTION_SPATIAL_MONITOR=true` in the Cloud Functions runtime environment.

### Required GitHub Repository Secrets

Configure the following secrets under **GitHub Repo → Settings → Secrets and variables → Actions**:

| Secret Name | Description | Source |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Firebase Hosting & Cloud Functions deployment service account JSON | Generated via Google Cloud Console for project `capewise-fd-dev` (must include *Firebase Hosting Admin* and Cloud Functions deployment permissions such as *Cloud Functions Developer* + *Service Account User*). |
| `AZURE_WEBAPP_PUBLISH_PROFILE` | Azure App Service XML Publish Profile | Exported via Azure Portal (**App Service → Get publish profile**) or `az webapp deployment list-publishing-profiles`. |
| `WATCHLIST_MONITOR_SECRET` | Shared high-entropy secret authenticating `POST /api/watchlists/monitor/batch` | Must match the `WATCHLIST_MONITOR_SECRET` application setting on Azure App Service `capewise-fd-dev-api`. Never echo or log this value. |

---

## 3. Local CLI Deployment Runbook

When deploying directly from an authenticated development machine:

### Quick Releases

```bash
# 1. Full dual-cloud release (Builds, deploys Azure API, Firebase Hosting, Firebase Cloud Functions, runs smoke test):
npm run deploy:all
# (or ./scripts/deploy-all.sh)

# 2. Deploy Azure App Service API only:
npm run deploy:azure

# 3. Deploy Firebase Hosting SPA only:
npm run deploy:hosting

# 4. Deploy Firebase Cloud Functions only:
npm run deploy:functions
# (or ./scripts/deploy-functions.sh)

# 5. Run post-deploy smoke test:
npm run smoke
```

### Preconditions
- **Azure CLI**: Must be logged in (`az login`) with access to subscription `Azure for Students` (`8257a4f5-94fd-452d-8e84-f26f82e50bfc`).
- **Firebase CLI**: Must be logged in (`firebase login`) with access to project `capewise-fd-dev`.
- **Node.js**: Version 20+ or 22 LTS.

---

## 4. Azure App Service Configuration & Secrets

The Express backend on Azure App Service runs in a Linux container environment (`NODE|22-lts`) configured with `appCommandLine: "node dist/server.cjs"`.

### Mandatory App Settings

Configure these in Azure Portal (**Configuration → Application settings**) or via `az webapp config appsettings set`:

```bash
az webapp config appsettings set --resource-group capewise-storage-rg --name capewise-fd-dev-api --settings \
  SCM_DO_BUILD_DURING_DEPLOYMENT="false" \
  WEBSITE_NODE_DEFAULT_VERSION="~22" \
  AZURE_STORAGE_ACCOUNT="capewisefddev" \
  AZURE_STORAGE_CONTAINER="app-uploads" \
  AZURE_STORAGE_CONNECTION_STRING="<azure_storage_connection_string>" \
  FIREBASE_SERVICE_ACCOUNT_KEY="<firebase_admin_service_account_json>" \
  GEMINI_API_KEY="<google_gemini_api_key>" \
  GOOGLE_MAPS_PLATFORM_KEY="<google_maps_places_key>" \
  WATCHLIST_MONITOR_SECRET="<random_32_byte_hex_secret>" \
  CORS_ORIGINS="https://capewise-fd-dev.web.app,https://capewise-fd-dev.firebaseapp.com"
```

### `WATCHLIST_MONITOR_SECRET` Provisioning & Rotation

`POST /api/watchlists/monitor/batch` fails closed with HTTP 503 (`SCHEDULER_SECRET_UNCONFIGURED`) when `WATCHLIST_MONITOR_SECRET` is unset on Azure App Service, and returns HTTP 401 (`UNAUTHORIZED_SCHEDULER`) when the secret is configured but missing or mismatched.

To provision or rotate the secret safely:

1. **Generate a new secret locally** (never print it into CI logs or commit it to git):
   ```bash
   NEW_SECRET="$(openssl rand -hex 32)"
   ```
2. **Update Azure App Service (`capewise-fd-dev-api`)** first:
   ```bash
   az webapp config appsettings set \
     --resource-group capewise-storage-rg \
     --name capewise-fd-dev-api \
     --settings WATCHLIST_MONITOR_SECRET="${NEW_SECRET}" \
     --output none
   ```
3. **Update the GitHub Actions repository/environment secret `WATCHLIST_MONITOR_SECRET`** to the exact same value (GitHub UI **Settings → Secrets and variables → Actions** or `gh secret set WATCHLIST_MONITOR_SECRET`).
4. **Clear the local shell variable** (`unset NEW_SECRET`).
5. **Verify readiness**:
   - Run `npm run smoke` and confirm `POST /api/watchlists/monitor/batch` (unauthenticated) returns HTTP 401 (`UNAUTHORIZED_SCHEDULER`).
   - Trigger `.github/workflows/watchlist-batch-monitor.yml` via **Actions → Watchlist Batch Spatial Monitor → Run workflow** and confirm HTTP 200 completion with checked watchlist counts logged.

---

## 5. Post-Deployment Verification (Smoke Testing)

The automated script `scripts/smoke-test-deployment.ts` validates 6 mission-critical gates (plus optional upstream connector contract probes):
1. **Azure API Health Check**: `GET /api/health` returns HTTP 200 with `status: "ok"` and an ISO `timestamp` string.
2. **Firebase SPA Delivery**: `GET https://capewise-fd-dev.web.app` returns HTTP 200 containing `#root` mount element and `CapeWise` branding.
3. **Places API Proxy (Fixture Mode)**: `POST /api/places/nearbySearch` returns verified Cape Town CBD amenities.
4. **Null-Island Spatial Rejection**: Proves live API rejects `[0, 0]` coordinates with HTTP 400 (`spatial_threshold_failure` or `invalid_coordinates`).
5. **Radius Allowlist Enforcement**: Proves live API rejects unallowlisted radius (e.g. 500m) with HTTP 400 `invalid_radius`.
6. **Watchlist Batch Monitor Scheduler Readiness**: Sends an unauthenticated `POST /api/watchlists/monitor/batch` and asserts HTTP 401 (`UNAUTHORIZED_SCHEDULER`) rather than HTTP 503 (`SCHEDULER_SECRET_UNCONFIGURED`), confirming `WATCHLIST_MONITOR_SECRET` is configured on Azure App Service.

Run manually at any time:
```bash
npx tsx scripts/smoke-test-deployment.ts
```

---

## 6. Rollback Procedures

### Firebase Hosting Rollback (Instant)
If a faulty client SPA build is shipped:
1. Open Firebase Console: `https://console.firebase.google.com/project/capewise-fd-dev/hosting/sites/capewise-fd-dev`
2. Locate the previous release in the **Release History** table.
3. Click the three dots (`...`) next to the desired version and click **Rollback**.
4. Traffic is instantly routed to the previous immutable release.

*CLI Rollback:*
```bash
firebase hosting:clone capewise-fd-dev:<PREVIOUS_VERSION_ID> capewise-fd-dev:live
```

### Azure App Service Rollback
If a faulty backend build is shipped:
1. Re-deploy the last known good commit:
   ```bash
   git checkout <LAST_GOOD_COMMIT>
   npm run build
   ./scripts/deploy-azure.sh --skip-smoke
   ```
2. Or redeploy from Azure Deployment Center if GitHub Actions versioning is active.

---

## 7. Operational Troubleshooting

| Symptom | Root Cause | Fix |
|---|---|---|
| `/api/health` returns 502/503 | Node process crashed on boot or missing startup file | Check Log Stream via `az webapp log tail --resource-group capewise-storage-rg --name capewise-fd-dev-api`. Verify `appCommandLine: "node dist/server.cjs"`. |
| CORS error in browser on `/api/*` | Missing origin in `CORS_ORIGINS` app setting | Add client origin to `CORS_ORIGINS` in Azure App Service Configuration. |
| Firebase deploy fails on `functions` | Missing Cloud Functions IAM roles on `FIREBASE_SERVICE_ACCOUNT`, unbuilt `functions/`, or CLI auth issue | Verify `FIREBASE_SERVICE_ACCOUNT` has Cloud Functions deploy permissions on `capewise-fd-dev`, confirm `npm --prefix functions ci && npm --prefix functions run build` passes, and deploy via `npm run deploy:functions` (`firebase deploy --only functions --project capewise-fd-dev`). |
| `POST /api/watchlists/monitor/batch` returns HTTP 503 (`SCHEDULER_SECRET_UNCONFIGURED`) | `WATCHLIST_MONITOR_SECRET` is not set in Azure App Service `capewise-fd-dev-api` | Provision `WATCHLIST_MONITOR_SECRET` in Azure App Service and GitHub Actions secrets per Section 4, then re-run `npm run smoke`. |
| `/api/places/nearbySearch` returns 404 | Outdated `server.cjs` running on Azure | Run `./scripts/deploy-azure.sh` to redeploy the latest backend bundle. |
