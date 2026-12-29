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
  - scripts/smoke-test-deployment.ts (16 assertions)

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
  - 2026-12-28: replaced static-secret-only instructions with Azure Entra ID
    and GCP Workload Identity Federation OIDC setup, subject claims bound to
    repo:220631948/capewise:environment:production, staged cutover steps, and
    static-secret revocation procedures.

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
| **Backend API** | `https://capewise-fd-dev-api.azurewebsites.net` | Express 5 bundled to `dist/server.cjs` (Azure App Service) | Full-stack REST API, Places proxy, vector tile server (`/api/tiles/*`), autonomous agent core (`/api/agent/run`). |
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
   - Bound to GitHub `environment: production` with job-scoped `id-token: write`.
   - Authenticates via Entra ID OIDC (`azure/login`) when `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID` are set in the `production` environment; otherwise falls back to legacy `AZURE_WEBAPP_PUBLISH_PROFILE` with a deprecation warning (fails closed if neither is configured).
   - Builds production bundle (`npm run build`).
   - Packages `dist/server.cjs`, `package.json`, and `firebase-applet-config.json` into a deployable zip archive.
   - Deploys to `capewise-fd-dev-api` in `capewise-storage-rg` using `azure/webapps-deploy@v3`.
3. **`deploy_firebase`**:
   - Bound to GitHub `environment: production` with job-scoped `id-token: write`.
   - Authenticates via GCP Workload Identity Federation (`google-github-actions/auth`) when `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT` are set in the `production` environment; otherwise falls back to legacy `FIREBASE_SERVICE_ACCOUNT` with a deprecation warning (fails closed if neither is configured).
   - Builds static SPA (`npm run build`).
   - Deploys `dist/` to `capewise-fd-dev` using `FirebaseExtended/action-hosting-deploy@v0`.
4. **`smoke_test`**:
   - Executes `scripts/smoke-test-deployment.ts` to assert that live API and SPA endpoints are healthy, responsive, and serving expected responses.

### GitHub Actions OIDC Deployment Authentication (Recommended)

Production deployments authenticate using short-lived OIDC tokens bound to the GitHub `production` environment (`sub` claim: `repo:220631948/capewise:environment:production`). Configure the following **environment variables** under **GitHub Repo → Settings → Environments → `production` → Environment variables**:

| Variable Name | Cloud Target | Description |
|---|---|---|
| `AZURE_CLIENT_ID` | Azure App Service | Application (client) ID of the Entra ID App Registration federated with GitHub Actions. |
| `AZURE_TENANT_ID` | Azure App Service | Microsoft Entra ID Directory (tenant) ID. |
| `AZURE_SUBSCRIPTION_ID` | Azure App Service | Target Azure Subscription ID hosting `capewise-storage-rg`. |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Firebase Hosting | Full GCP Workload Identity Provider resource name (`projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/<POOL_ID>/providers/<PROVIDER_ID>`). |
| `GCP_SERVICE_ACCOUNT` | Firebase Hosting | GCP service account email holding `roles/firebasehosting.admin` on `capewise-fd-dev`. |

#### 1. Azure Entra ID Federated Credential Setup (`capewise-fd-dev-api` in `capewise-storage-rg`)

1. Create an Entra ID App Registration and Service Principal:
   ```bash
   APP_ID=$(az ad app create --display-name "capewise-github-prod-deploy" --query appId -o tsv)
   az ad sp create --id "$APP_ID"
   ```
2. Grant least-privilege deployment RBAC scoped directly to `capewise-fd-dev-api` in `capewise-storage-rg`:
   ```bash
   az role assignment create \
     --assignee "$APP_ID" \
     --role "Website Contributor" \
     --scope "/subscriptions/<AZURE_SUBSCRIPTION_ID>/resourceGroups/capewise-storage-rg/providers/Microsoft.Web/sites/capewise-fd-dev-api"
   ```
3. Add a federated identity credential restricted to the GitHub `production` environment:
   ```bash
   az ad app federated-credential create --id "$APP_ID" --parameters '{
     "name": "capewise-production-env",
     "issuer": "https://token.actions.githubusercontent.com",
     "subject": "repo:220631948/capewise:environment:production",
     "audiences": ["api://AzureADTokenExchange"],
     "description": "GitHub Actions OIDC for CapeWise production environment"
   }'
   ```
4. Store `AZURE_CLIENT_ID` (`$APP_ID`), `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID` as variables in the GitHub `production` environment.

#### 2. GCP Workload Identity Federation Setup (`capewise-fd-dev`)

1. Create a Workload Identity Pool and GitHub OIDC Provider in project `capewise-fd-dev`:
   ```bash
   gcloud iam workload-identity-pools create "github-actions" \
     --project="capewise-fd-dev" \
     --location="global" \
     --display-name="GitHub Actions Pool"

   gcloud iam workload-identity-pools providers create-oidc "capewise-github" \
     --project="capewise-fd-dev" \
     --location="global" \
     --workload-identity-pool="github-actions" \
     --display-name="CapeWise GitHub OIDC" \
     --issuer-uri="https://token.actions.githubusercontent.com" \
     --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.environment=assertion.environment" \
     --attribute-condition="assertion.repository == '220631948/capewise' && assertion.environment == 'production'"
   ```
2. Create (or reuse) a deployment service account with `roles/firebasehosting.admin` on `capewise-fd-dev`:
   ```bash
   gcloud iam service-accounts create "github-hosting-deployer" \
     --project="capewise-fd-dev" \
     --display-name="GitHub Actions Firebase Hosting Deployer"

   gcloud projects add-iam-policy-binding "capewise-fd-dev" \
     --member="serviceAccount:github-hosting-deployer@capewise-fd-dev.iam.gserviceaccount.com" \
     --role="roles/firebasehosting.admin"
   ```
3. Bind `roles/iam.workloadIdentityUser` strictly to the `production` environment subject claim (`repo:220631948/capewise:environment:production`):
   ```bash
   PROJECT_NUMBER=$(gcloud projects describe "capewise-fd-dev" --format="value(projectNumber)")

   gcloud iam service-accounts add-iam-policy-binding \
     "github-hosting-deployer@capewise-fd-dev.iam.gserviceaccount.com" \
     --project="capewise-fd-dev" \
     --role="roles/iam.workloadIdentityUser" \
     --member="principal://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-actions/subject/repo:220631948/capewise:environment:production"
   ```
4. Store `GCP_WORKLOAD_IDENTITY_PROVIDER` (`projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-actions/providers/capewise-github`) and `GCP_SERVICE_ACCOUNT` (`github-hosting-deployer@capewise-fd-dev.iam.gserviceaccount.com`) as variables in the GitHub `production` environment.

#### 3. Staged Cutover & Verification

Azure and Firebase can be migrated independently with zero deployment downtime:

1. **Migrate Azure first (or Firebase first):** Set the OIDC variables for one cloud target in **Settings → Environments → `production`**.
2. **Dispatch a scoped deploy:** Run **Actions → Production Deployment (Firebase & Azure) → Run workflow** with `target: azure-only` (or `target: firebase-only`).
3. **Verify logs and smoke gate:** Confirm the `Authenticate to Azure via OIDC` (or `Authenticate to Google Cloud via OIDC`) step runs, the legacy fallback step is skipped with no deprecation warning, and `Post-Deployment Smoke Verification Gate` (`smoke_test`) passes.
4. **Complete second cloud target:** Configure the remaining cloud's OIDC variables in the `production` environment and run a full `target: all` deploy. Confirm both `deploy_azure` and `deploy_firebase` authenticate via OIDC and `smoke_test` passes.

#### 4. Legacy Fallback Secrets (Deprecated) & Revocation Steps

During transition, if OIDC variables for a cloud target are unset, the workflow logs a deprecation warning and falls back to the legacy static secret:

| Legacy Secret Name (Deprecated) | Scope | Replacement |
|---|---|---|
| `AZURE_WEBAPP_PUBLISH_PROFILE` | Azure App Service XML Publish Profile | `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` in `production` environment |
| `FIREBASE_SERVICE_ACCOUNT` | Firebase Hosting static service account JSON | `GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_SERVICE_ACCOUNT` in `production` environment |

Once both `deploy_azure` and `deploy_firebase` succeed via OIDC and `smoke_test` passes, revoke the static credentials in both GitHub and cloud IAM:

1. **Revoke Azure publish profile:**
   - In Azure Portal (**App Service `capewise-fd-dev-api` → Overview → Reset publish profile**) or via Azure CLI, invalidate the old XML publish profile (and disable Basic Auth SCM publishing if no longer needed).
   - Remove the secret from GitHub:
     ```bash
     gh secret delete AZURE_WEBAPP_PUBLISH_PROFILE --repo 220631948/capewise
     ```
2. **Revoke GCP static service account JSON key:**
   - List and delete the user-managed JSON key in GCP IAM:
     ```bash
     gcloud iam service-accounts keys list \
       --iam-account="<LEGACY_SA_EMAIL>" \
       --managed-by=user

     gcloud iam service-accounts keys delete "<KEY_ID>" \
       --iam-account="<LEGACY_SA_EMAIL>"
     ```
   - Remove the secret from GitHub:
     ```bash
     gh secret delete FIREBASE_SERVICE_ACCOUNT --repo 220631948/capewise
     ```
3. **Verify post-revocation deploy:** Run **Production Deployment (Firebase & Azure)** with `target: all` to confirm OIDC deploys and `smoke_test` remain green without static secrets. Removing the fallback branches from `.github/workflows/deploy-production.yml` and `.github/workflows/firebase-hosting-merge.yml` is tracked as a follow-up cleanup PR after cutover.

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

The automated script `scripts/smoke-test-deployment.ts` validates 5 mission-critical gates:
1. **Azure API Health Check**: `GET /api/health` returns HTTP 200 with `status: "ok"` and an ISO `timestamp` string.
2. **Firebase SPA Delivery**: `GET https://capewise-fd-dev.web.app` returns HTTP 200 containing `#root` mount element and `CapeWise` branding.
3. **Places API Proxy (Fixture Mode)**: `POST /api/places/nearbySearch` returns verified Cape Town CBD amenities.
4. **Null-Island Spatial Rejection**: Proves live API rejects `[0, 0]` coordinates with HTTP 400 (`spatial_threshold_failure` or `invalid_coordinates`).
5. **Radius Allowlist Enforcement**: Proves live API rejects unallowlisted radius (e.g. 500m) with HTTP 400 `invalid_radius`.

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
| Firebase deploy fails on `functions` | Attempted to deploy without Functions target | Ensure deployment specifies `--only hosting`: `firebase deploy --only hosting`. |
| `/api/places/nearbySearch` returns 404 | Outdated `server.cjs` running on Azure | Run `./scripts/deploy-azure.sh` to redeploy the latest backend bundle. |
