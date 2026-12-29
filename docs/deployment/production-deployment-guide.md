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
  - scripts/deploy-all.sh, deploy-azure.sh, deploy-firebase.sh
  - scripts/smoke-test-deployment.ts (20 assertions)

DATA FLOW:
  Input:
    Operator intent (deploy target, emergency skip-tests flag)
  Output:
    Deployed SPA/API verified by the 5 smoke gates in section 5

CHANGE NOTES:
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

**Last Updated:** 2026-12-28  
**Status:** Active Production  
**Governing Architecture:** Dual-Cloud Split Topology (Firebase Hosting SPA + Azure App Service API + Azure Blob Storage)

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
| **Backend API** | `https://capewise-fd-dev-api.azurewebsites.net` | Express 5 bundled to `dist/server.cjs` (Azure App Service, `production` slot) | Full-stack REST API, Places proxy, vector tile server (`/api/tiles/*`), autonomous agent core (`/api/agent/run`). |
| **Backend API (Staging Slot)** | `https://capewise-fd-dev-api-staging.azurewebsites.net` | Express 5 bundled to `dist/server.cjs` (Azure App Service, `staging` slot; requires Standard `S1+` SKU) | Pre-swap verification target for `deploy_azure` and `scripts/deploy-azure.sh` before atomic swap into production. |
| **Blob Storage** | `https://capewisefddev.blob.core.windows.net` | Azure Storage Account (`capewisefddev`, East US) | Direct-to-blob file uploads, master cadastre PMTiles, raster solar tiles. |
| **Health Probe** | `https://capewise-fd-dev-api.azurewebsites.net/api/health` | Express route | Production uptime monitoring and post-deploy health validation. |

---

## 2. Automated CI/CD Pipeline (GitHub Actions)

Continuous deployment is orchestrated via **`.github/workflows/deploy-production.yml`**.

### Workflow Triggers
1. **Push to trunk (`main`, `master`)**: Automatically runs validation, builds artifacts, and deploys both Azure App Service and Firebase Hosting in parallel.
2. **Manual Trigger (`workflow_dispatch`)**: Allows selective deployment targets (`all`, `azure-only`, or `firebase-only`) and optional test skipping for emergency rollouts.

### Pipeline Stages
1. **`validate_and_test`**:
   - Compiles TypeScript (`npx tsc --noEmit`).
   - Runs ESLint on `src/` (`npx eslint "src/" --quiet`).
   - Runs automated test suites (`test-neighborhood-slice1.ts`, `test-neighborhood-slice2.ts`, `test-neighborhood-slice5.ts`, `test-neighborhood-tenant-cache.ts`).
2. **`deploy_azure`**:
   - Builds production bundle (`npm run build`).
   - Packages `dist/server.cjs`, `package.json`, `public/data/suburb-choropleth.geojson`, and optional `firebase-applet-config.json` into `azure-app.zip` via `scripts/package-azure-artifact.sh`.
   - Authenticates to Azure via federated OIDC (`azure/login`) with job-level `id-token: write`.
   - Deploys `azure-app.zip` to the `staging` slot of `capewise-fd-dev-api` using `azure/webapps-deploy@v3`.
   - Runs `scripts/smoke-test-deployment.ts` with `AZURE_API_HOST=https://capewise-fd-dev-api-staging.azurewebsites.net` (verifying `/api/health`, Places proxy guardrails, and HTTP 200 GeoJSON from `GET /api/suburbs/choropleth`).
   - Executes `az webapp deployment slot swap --resource-group capewise-storage-rg --name capewise-fd-dev-api --slot staging --target-slot production` only after staging verification passes.
3. **`deploy_firebase`**:
   - Waits for `deploy_azure` (including slot swap) when `target` is `all`; runs directly when `target` is `firebase-only`.
   - Builds static SPA (`npm run build`).
   - Deploys `dist/` to `capewise-fd-dev` using `FirebaseExtended/action-hosting-deploy@v0`.
4. **`smoke_test`**:
   - Executes `scripts/smoke-test-deployment.ts` against live production to assert that API (including `/api/suburbs/choropleth`) and SPA endpoints are healthy, responsive, and serving expected responses.

### Required GitHub Repository Secrets

Configure the following secrets under **GitHub Repo → Settings → Secrets and variables → Actions** (or the `production` environment):

| Secret Name | Description | Source |
|---|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | Firebase Hosting deployment service account JSON | Generated via `firebase init hosting:github` or Google Cloud Console (Role: *Firebase Hosting Admin*). |
| `AZURE_CLIENT_ID` | Microsoft Entra ID federated application (client) ID for OIDC | Configured in Entra ID app registration with federated credential for this repo/environment. |
| `AZURE_TENANT_ID` | Microsoft Entra ID tenant ID | Azure Portal (**Microsoft Entra ID → Overview**). |
| `AZURE_SUBSCRIPTION_ID` | Target Azure subscription ID | `az account show --query id -o tsv`. |

---

## 3. Local CLI Deployment Runbook

When deploying directly from an authenticated development machine:

### Quick Releases

```bash
# 1. Full dual-cloud release (Builds, deploys Azure, deploys Firebase, runs smoke test):
./scripts/deploy-all.sh

# 2. Deploy Azure App Service API only:
./scripts/deploy-azure.sh

# 3. Deploy Firebase Hosting SPA only:
./scripts/deploy-firebase.sh

# 4. Run post-deploy smoke test:
npx tsx scripts/smoke-test-deployment.ts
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
  CORS_ORIGINS="https://capewise-fd-dev.web.app,https://capewise-fd-dev.firebaseapp.com"
```

---

## 5. Post-Deployment Verification (Smoke Testing)

The automated script `scripts/smoke-test-deployment.ts` validates 6 mission-critical gates (20 assertions):
1. **Azure API Health Check**: `GET /api/health` returns HTTP 200 with `status: "ok"` and an ISO `timestamp` string.
2. **Firebase SPA Delivery**: `GET https://capewise-fd-dev.web.app` returns HTTP 200 containing `#root` mount element and `CapeWise` branding.
3. **Places API Proxy (Fixture Mode)**: `POST /api/places/nearbySearch` returns verified Cape Town CBD amenities.
4. **Null-Island Spatial Rejection**: Proves live API rejects `[0, 0]` coordinates with HTTP 400 (`spatial_threshold_failure` or `invalid_coordinates`).
5. **Radius Allowlist Enforcement**: Proves live API rejects unallowlisted radius (e.g. 500m) with HTTP 400 `invalid_radius`.
6. **Suburb Choropleth GeoJSON Artifact**: `GET /api/suburbs/choropleth` returns HTTP 200 with `application/json` content-type and a GeoJSON `FeatureCollection` containing non-empty `features` (catching HTTP 503 `CHOROPLETH_UNAVAILABLE` from partial OneDeploy extraction).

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

### Azure App Service Rollback (Instant Slot Swap)
If a faulty backend build is shipped:
1. Reverse the slot swap immediately without rebuilding `azure-app.zip` (the previous warm production revision remains in `staging`):
   ```bash
   az webapp deployment slot swap \
     --resource-group capewise-storage-rg \
     --name capewise-fd-dev-api \
     --slot staging \
     --target-slot production
   ```
2. Verify production health and choropleth serving:
   ```bash
   npx tsx scripts/smoke-test-deployment.ts
   ```
3. If `staging` has already been overwritten, re-deploy the last known good commit:
   ```bash
   git checkout <LAST_GOOD_COMMIT>
   npm run build
   ./scripts/deploy-azure.sh
   ```

---

## 7. Operational Troubleshooting

| Symptom | Root Cause | Fix |
|---|---|---|
| `/api/health` returns 502/503 | Node process crashed on boot or missing startup file | Check Log Stream via `az webapp log tail --resource-group capewise-storage-rg --name capewise-fd-dev-api`. Verify `appCommandLine: "node dist/server.cjs"`. |
| CORS error in browser on `/api/*` | Missing origin in `CORS_ORIGINS` app setting | Add client origin to `CORS_ORIGINS` in Azure App Service Configuration. |
| Firebase deploy fails on `functions` | Attempted to deploy without Functions target | Ensure deployment specifies `--only hosting`: `firebase deploy --only hosting`. |
| `/api/places/nearbySearch` returns 404 | Outdated `server.cjs` running on Azure | Run `./scripts/deploy-azure.sh` to redeploy the latest backend bundle. |
