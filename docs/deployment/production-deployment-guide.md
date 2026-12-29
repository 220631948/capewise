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
  - Endpoint/auth changes must stay in sync with the workflow file
  - 2026-12-28: replaced static deploy secrets with OIDC environment
    variables, Entra ID & GCP Workload Identity Federation setup, and
    static secret revocation steps.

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
2. **`deploy_azure`** (`environment: production`, job-scoped `id-token: write`):
   - Builds production bundle (`npm run build`).
   - Packages `dist/server.cjs`, `package.json`, `public/data/suburb-choropleth.geojson`, and optional `firebase-applet-config.json` into a deployable zip archive via `scripts/package-azure-artifact.sh`.
   - Authenticates via Azure Entra ID OIDC (`azure/login@v3.1.1`) using `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, and `AZURE_SUBSCRIPTION_ID`.
   - Deploys to `capewise-fd-dev-api` (`capewise-storage-rg`) using `azure/webapps-deploy@v3` with the active Azure session.
3. **`deploy_firebase`** (`environment: production`, job-scoped `id-token: write`):
   - Builds static SPA (`npm run build`).
   - Authenticates via GCP Workload Identity Federation (`google-github-actions/auth@v3.1.0`) using `GCP_WORKLOAD_IDENTITY_PROVIDER` and `GCP_SERVICE_ACCOUNT`.
   - Deploys `dist/` to `capewise-fd-dev` (`live` channel) using `FirebaseExtended/action-hosting-deploy@v0` authenticated via `GOOGLE_APPLICATION_CREDENTIALS`.
4. **`smoke_test`**:
   - Executes `scripts/smoke-test-deployment.ts` to assert that live API and SPA endpoints are healthy, responsive, and serving expected responses.

### Required GitHub Environment Variables (OIDC)

Production deploys authenticate exclusively via short-lived OIDC tokens scoped to the GitHub **`production`** environment (`repo:220631948/capewise:environment:production`). Static publish profiles and service account JSON keys are no longer used.

Configure the following variables under **GitHub Repo → Settings → Environments → `production` → Environment variables**:

| Variable Name | Description | Example / Source |
|---|---|---|
| `AZURE_CLIENT_ID` | Application (client) ID of the Entra ID app registration for GitHub OIDC | Output of `az ad app create` (`appId`) |
| `AZURE_TENANT_ID` | Microsoft Entra ID directory (tenant) ID | Output of `az account show --query tenantId -o tsv` |
| `AZURE_SUBSCRIPTION_ID` | Azure subscription ID hosting `capewise-fd-dev-api` | `8257a4f5-94fd-452d-8e84-f26f82e50bfc` |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | Full resource name of the GCP Workload Identity Provider for GitHub OIDC | `projects/<PROJECT_NUMBER>/locations/global/workloadIdentityPools/github-actions/providers/github-oidc` |
| `GCP_SERVICE_ACCOUNT` | Email of the GCP service account holding *Firebase Hosting Admin* on `capewise-fd-dev` | `github-hosting-deployer@capewise-fd-dev.iam.gserviceaccount.com` |

> **Fail-loud guarantee:** Missing or misconfigured OIDC variables will fail `deploy_azure` or `deploy_firebase` immediately. Provision both cloud IAM federations before triggering a production deploy.

### Azure Entra ID Federated Credential Setup

1. Create an Entra ID application registration and service principal, and assign the **Website Contributor** role scoped to `capewise-fd-dev-api`:
   ```bash
   SUBSCRIPTION_ID="$(az account show --query id -o tsv)"
   TENANT_ID="$(az account show --query tenantId -o tsv)"
   APP_ID="$(az ad app create --display-name "capewise-github-actions-prod" --query appId -o tsv)"
   az ad sp create --id "$APP_ID"

   az role assignment create \
     --assignee "$APP_ID" \
     --role "Website Contributor" \
     --scope "/subscriptions/${SUBSCRIPTION_ID}/resourceGroups/capewise-storage-rg/providers/Microsoft.Web/sites/capewise-fd-dev-api"
   ```
2. Add a federated identity credential restricted strictly to the `production` GitHub environment:
   ```bash
   az ad app federated-credential create --id "$APP_ID" --parameters '{
     "name": "capewise-production-env",
     "issuer": "https://token.actions.githubusercontent.com",
     "subject": "repo:220631948/capewise:environment:production",
     "description": "GitHub Actions OIDC for CapeWise production deploys",
     "audiences": ["api://AzureADTokenExchange"]
   }'
   ```
3. Store `AZURE_CLIENT_ID` (`$APP_ID`), `AZURE_TENANT_ID` (`$TENANT_ID`), and `AZURE_SUBSCRIPTION_ID` (`$SUBSCRIPTION_ID`) in the GitHub `production` environment variables.

### GCP Workload Identity Federation Setup

1. Enable required APIs and create a Workload Identity Pool and OIDC Provider in project `capewise-fd-dev`:
   ```bash
   PROJECT_ID="capewise-fd-dev"
   PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"

   gcloud services enable iamcredentials.googleapis.com sts.googleapis.com --project="$PROJECT_ID"

   gcloud iam workload-identity-pools create "github-actions" \
     --project="$PROJECT_ID" \
     --location="global" \
     --display-name="GitHub Actions Pool"

   gcloud iam workload-identity-pools providers create-oidc "github-oidc" \
     --project="$PROJECT_ID" \
     --location="global" \
     --workload-identity-pool="github-actions" \
     --display-name="GitHub Actions OIDC Provider" \
     --issuer-uri="https://token.actions.githubusercontent.com" \
     --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.environment=assertion.environment" \
     --attribute-condition="assertion.sub == 'repo:220631948/capewise:environment:production'"
   ```
2. Create (or reuse) a dedicated deployment service account with **Firebase Hosting Admin** and bind it to the `production` environment subject:
   ```bash
   SA_EMAIL="github-hosting-deployer@${PROJECT_ID}.iam.gserviceaccount.com"

   gcloud iam service-accounts create "github-hosting-deployer" \
     --project="$PROJECT_ID" \
     --display-name="GitHub Actions Firebase Hosting Deployer"

   gcloud projects add-iam-policy-binding "$PROJECT_ID" \
     --member="serviceAccount:${SA_EMAIL}" \
     --role="roles/firebasehosting.admin"

   gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
     --project="$PROJECT_ID" \
     --role="roles/iam.workloadIdentityUser" \
     --member="principal://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-actions/subject/repo:220631948/capewise:environment:production"
   ```
3. Store the following in the GitHub `production` environment variables:
   - `GCP_WORKLOAD_IDENTITY_PROVIDER`: `projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/github-actions/providers/github-oidc`
   - `GCP_SERVICE_ACCOUNT`: `${SA_EMAIL}`

### Revoking Legacy Static Secrets

Once an OIDC production deploy succeeds and passes `smoke_test`, retire and revoke the legacy static credentials:

1. **Delete GitHub Actions secrets** (both repository-level and `production` environment-level if present):
   ```bash
   gh secret delete AZURE_WEBAPP_PUBLISH_PROFILE --repo 220631948/capewise
   gh secret delete FIREBASE_SERVICE_ACCOUNT --repo 220631948/capewise
   ```
2. **Invalidate the Azure App Service publish profile** (and optionally disable Basic Auth publishing):
   ```bash
   az webapp deployment list-publishing-profiles \
     --resource-group capewise-storage-rg \
     --name capewise-fd-dev-api >/dev/null # verify access before reset
   az resource invoke-action \
     --action newpassword \
     --resource-group capewise-storage-rg \
     --name capewise-fd-dev-api \
     --resource-type Microsoft.Web/sites
   ```
3. **Delete the legacy GCP service account JSON key**:
   ```bash
   # List existing user-managed keys on the legacy deployment service account
   gcloud iam service-accounts keys list \
     --iam-account="<LEGACY_FIREBASE_SA_EMAIL>" \
     --managed-by=user \
     --project="capewise-fd-dev"

   # Delete each exported JSON key
   gcloud iam service-accounts keys delete "<KEY_ID>" \
     --iam-account="<LEGACY_FIREBASE_SA_EMAIL>" \
     --project="capewise-fd-dev"
   ```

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
