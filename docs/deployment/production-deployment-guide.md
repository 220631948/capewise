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
  - scripts/deploy-all.sh, deploy-azure.sh, deploy-firebase.sh, deploy-functions.sh
  - scripts/smoke-test-deployment.ts
  - firebase.json (functions.source + predeploy hooks)

DATA FLOW:
  Input:
    Operator intent (deploy target, emergency skip-tests flag)
  Output:
    Deployed SPA, API, and Cloud Functions verified by the smoke gates in section 5

CHANGE NOTES:
  - 2027-01-02: Documented `firestore:indexes,functions` deployment in `deploy_functions`
    and `scripts/deploy-functions.sh`, and added the required `roles/datastore.indexAdmin`
    IAM permission on `FIREBASE_SERVICE_ACCOUNT` and local operator credentials.
  - 2026-12-30: Added Firebase Cloud Functions automated CI/CD (`deploy_functions`,
    `functions-only` target), `npm run deploy:functions`, IAM prerequisites,
    and Cloud Functions rollback instructions.
  - Section 5 must mirror smoke-test assertions exactly: health
    asserts status ok + ISO timestamp (no mode field); Null-Island
    accepts spatial_threshold_failure OR invalid_coordinates
  - Endpoint/secret changes must stay in sync with the workflow file

AI AGENT NOTES:
  - Never commit Azure connection strings or publish profiles here
  - Trunk protection applies: changes land via feature branch + PR
============================================================
-->

# CapeWise Production Deployment Guide & Runbook

**Last Updated:** 2027-01-02  
**Status:** Active Production  
**Governing Architecture:** Dual-Cloud Split Topology (Firebase Hosting SPA + Firebase Cloud Functions Gen 2 + Azure App Service API + Azure Blob Storage)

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
| **Cloud Functions** | Firebase Project `capewise-fd-dev` | Firebase Cloud Functions Gen 2 (`nodejs24`, `functions/`) | Firestore triggers (`onPropertyCreated`, `onPropertyUpdated`), 6-hour Cloud Scheduler spatial monitoring (`scheduledSpatialMonitoringAgent` in `Africa/Johannesburg`), `gisAgent`, and `validateInviteCode`. |
| **Backend API** | `https://capewise-fd-dev-api.azurewebsites.net` | Express 5 bundled to `dist/server.cjs` (Azure App Service) | Full-stack REST API, Places proxy, vector tile server (`/api/tiles/*`), on-demand watchlist check (`POST /api/watchlists/monitor/run`), autonomous agent core (`/api/agent/run`). |
| **Blob Storage** | `https://capewisefddev.blob.core.windows.net` | Azure Storage Account (`capewisefddev`, East US) | Direct-to-blob file uploads, master cadastre PMTiles, raster solar tiles. |
| **Health Probe** | `https://capewise-fd-dev-api.azurewebsites.net/api/health` | Express route | Production uptime monitoring and post-deploy health validation. |

---

## 2. Automated CI/CD Pipeline (GitHub Actions)

Continuous deployment is orchestrated via **`.github/workflows/deploy-production.yml`**.

### Workflow Triggers
1. **Manual Trigger (`workflow_dispatch`)**: Runs under the serialized `production-deployment` concurrency group and supports selective deployment targets (`all`, `azure-only`, `firebase-only`, or `functions-only`) plus optional test skipping (`skip_tests`) for emergency rollouts.

### Pipeline Stages
1. **`validate_and_test`**:
   - Runs ESLint and TypeScript typecheck via `./.github/actions/run-gates`.
   - Runs discovered test suites via `npm run test:all` (unless `skip_tests` is enabled).
2. **`deploy_azure`**:
   - Runs when `target` is `all` or `azure-only`.
   - Builds production bundle (`npm run build`) and packages `azure-app.zip` via `scripts/package-azure-artifact.sh`.
   - Deploys to `capewise-fd-dev-api` using `azure/webapps-deploy@v3`.
3. **`deploy_firebase`**:
   - Runs when `target` is `all` or `firebase-only`.
   - Builds static SPA (`npm run build`).
   - Deploys `dist/` to `capewise-fd-dev` using `FirebaseExtended/action-hosting-deploy@v0`.
4. **`deploy_functions`**:
   - Runs after `validate_and_test` when `target` is `all` or `functions-only`.
   - Authenticates with `FIREBASE_SERVICE_ACCOUNT` (`GOOGLE_APPLICATION_CREDENTIALS`) and executes `firebase deploy --only firestore:indexes,functions --project capewise-fd-dev --non-interactive`.
   - Publishes composite indexes declared in `firestore.indexes.json` (including `watchlist_monitor_state(active ASC, nextDueAt ASC)` required by `getDueMonitorStatesPage`) without deploying `firestore:rules`.
   - Automatically invokes the `firebase.json` `functions.predeploy` hooks (`npm --prefix functions ci` and `npm --prefix functions run build`) and deploys all exports in `functions/src/index.ts` (`onPropertyCreated`, `onPropertyUpdated`, `scheduledSpatialMonitoringAgent`, `processSpatialMonitoringWatchlist`, `syncWatchlistMonitorState`, `gisAgent`, `validateInviteCode`).
5. **`smoke_test`**:
   - Runs after `deploy_azure`, `deploy_firebase`, and `deploy_functions`.
   - Executes `scripts/smoke-test-deployment.ts` to assert that live API and SPA endpoints are healthy, responsive, and serving expected responses.

### Required GitHub Repository Secrets

Configure the following secrets under **GitHub Repo → Settings → Secrets and variables → Actions**:

| Secret Name | Description | Source & IAM Prerequisites |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Firebase Hosting, Firestore indexes & Cloud Functions deployment service account JSON | Generated in Google Cloud Console for project `capewise-fd-dev`. Required IAM roles: **Firebase Hosting Admin**, **Cloud Functions Admin** (`roles/cloudfunctions.admin`), **Service Account User** (`roles/iam.serviceAccountUser`), **Cloud Scheduler Admin** (`roles/cloudscheduler.admin`), and **Cloud Datastore Index Admin** (`roles/datastore.indexAdmin`) for Gen 2 functions, `scheduledSpatialMonitoringAgent`, and `firestore.indexes.json` index deployment. |
| `AZURE_WEBAPP_PUBLISH_PROFILE` | Azure App Service XML Publish Profile | Exported via Azure Portal (**App Service → Get publish profile**) or `az webapp deployment list-publishing-profiles`. |

---

## 3. Local CLI Deployment Runbook

When deploying directly from an authenticated development machine:

### Quick Releases

```bash
# 1. Full dual-cloud release (Builds, deploys Azure, Firebase Hosting, Cloud Functions, runs smoke test):
npm run deploy:all
# or: ./scripts/deploy-all.sh

# 2. Deploy Azure App Service API only:
npm run deploy:azure
# or: ./scripts/deploy-azure.sh

# 3. Deploy Firebase Hosting SPA only (fast isolated Hosting deploy):
npm run deploy:hosting
# or: ./scripts/deploy-firebase.sh

# 4. Deploy Firestore indexes and Firebase Cloud Functions:
npm run deploy:functions
# or: ./scripts/deploy-functions.sh

# 5. Run post-deploy smoke test:
npx tsx scripts/smoke-test-deployment.ts
```

### Preconditions
- **Azure CLI**: Must be logged in (`az login`) with access to subscription `Azure for Students` (`8257a4f5-94fd-452d-8e84-f26f82e50bfc`).
- **Firebase CLI**: Must be logged in (`firebase login`) with access to project `capewise-fd-dev` and IAM roles for Hosting, Firestore indexes, and Cloud Functions Gen 2 (**Cloud Functions Admin**, **Service Account User**, **Cloud Scheduler Admin**, and **Cloud Datastore Index Admin** `roles/datastore.indexAdmin`).
- **Node.js**: Version 24 LTS (`>=24.15.0`, see `.nvmrc`).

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
  CORS_ORIGINS="https://capewise-fd-dev.web.app,https://capewise-fd-dev.firebaseapp.com"
```

---

## 5. Post-Deployment Verification (Smoke Testing)

The automated script `scripts/smoke-test-deployment.ts` validates 5 mission-critical gates:
1. **Azure API Health Check**: `GET /api/health` returns HTTP 200 with `status: "ok"` and an ISO `timestamp` string.
2. **Firebase SPA Delivery**: `GET https://capewise-fd-dev.web.app` returns HTTP 200 containing `#root` mount element and `CapeWise` branding.
3. **Places API Proxy (Fixture Mode)**: `POST /api/places/nearbySearch` returns verified Cape Town CBD amenities.
4. **Null-Island Spatial Rejection**: Proves live API rejects `[0, 0]` coordinates with HTTP 400 (`spatial_threshold_failure` or `invalid_coordinates`).
5. **Radius Allowlist Enforcement**: Proves live API rejects unallowlisted radius (e.g. 500m) with HTTP 400 `invalid_radius`.
6. **Deprecated Batch Monitor Route Removal**: Proves `POST /api/watchlists/monitor/batch` returns HTTP 404 (not HTTP 503); scheduled monitoring runs natively on `scheduledSpatialMonitoringAgent`.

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

### Firebase Cloud Functions Rollback
If a faulty Cloud Functions revision is shipped:
1. **Redeploy the last known good commit (recommended):**
   ```bash
   git checkout <LAST_GOOD_COMMIT>
   npm run deploy:functions
   ```
   Or trigger `.github/workflows/deploy-production.yml` via `workflow_dispatch` with `target: functions-only` from the last known good ref.
2. **Instant traffic rollback for Gen 2 HTTP/Callable functions (`gisAgent`, `validateInviteCode`):**
   - Open Google Cloud Console → **Cloud Run** (`capewise-fd-dev`), select the affected function service, open the **Revisions** tab, and route 100% of traffic to the previous healthy revision.
3. **Pause scheduled monitoring if `scheduledSpatialMonitoringAgent` is misbehaving:**
   - Open Google Cloud Console → **Cloud Scheduler** (`capewise-fd-dev`), pause the `scheduledSpatialMonitoringAgent` job until the redeployed revision is verified.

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
| Firebase Cloud Functions deploy fails with IAM or permission error | `FIREBASE_SERVICE_ACCOUNT` or local user lacks Gen 2 deployment roles | Grant **Cloud Functions Admin**, **Service Account User**, and **Cloud Scheduler Admin** in Google Cloud IAM for project `capewise-fd-dev`, then re-run `npm run deploy:functions` or trigger `deploy-production.yml` with `target: functions-only`. For Hosting-only deploys/rollbacks, run `npm run deploy:hosting` (`firebase deploy --only hosting`). |
| `/api/places/nearbySearch` returns 404 | Outdated `server.cjs` running on Azure | Run `./scripts/deploy-azure.sh` to redeploy the latest backend bundle. |
