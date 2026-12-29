<!--
FILE: docs/engineering/domains/cloud-and-deployment.md
PURPOSE: Canonical provisioning, hosting, Azure API/Blob topology, and deploy runbook facts for
  CapeWise (AGENTS.md → "Canonical detail layers").
CANONICAL-FOR: server.ts, firebase.json, .firebaserc, firebase-applet-config.json, scripts/**,
  HANDOVER.md, vite.config.ts, .env.example
LAST-VERIFIED: 2026-12-28
CHANGE NOTES:
  - 2026-10-02: promoted from .claude/rules/cloud-and-deployment.md during instruction-system refactor; fact corrections applied
  - 2026-12-28: documented Azure App Service staging slot topology, Standard S1+ SKU prerequisite, federated OIDC GitHub secrets, pre-swap choropleth verification, and slot-swap rollback procedure
-->

# Cloud and Deployment

Full provisioning detail lives in `HANDOVER.md` at the repo root. Read it before changing
infrastructure. `AGENTS.md` → "Canonical detail layers" carries the summary layer.

## Topology at a glance

The production site is full-stack, but the backend is not Firebase. Firebase serves the
static SPA only; the Express API runs on Azure App Service and the SPA is bridged to it at
runtime by a browser interceptor.

```
browser -> https://capewise-fd-dev.web.app                       (static SPA, Firebase Hosting)
        -> https://capewise-fd-dev-api.azurewebsites.net/api/*   (Express production slot, Azure App Service)
        -> https://capewisefddev.blob.core.windows.net           (uploads, direct-to-blob PUT)

CI/CLI  -> https://capewise-fd-dev-api-staging.azurewebsites.net (Express staging slot, pre-swap gate)
```

## Firebase

Local default project is `capewise-fd-dev` (`.firebaserc`), Firestore Database ID is
`(default)` (`firebase-applet-config.json`). Live site: `https://capewise-fd-dev.web.app`.

Hosting is a static SPA. `firebase.json` serves `dist/` with a `**` to `/index.html` fallback
and marks `/assets/**` `public, max-age=31536000, immutable`.

Deploy hosting with `npm run build` (Vite `^8.3.5`), then `firebase deploy --only hosting`.
Releases are versioned; roll back from the Firebase console. Convenience wrappers live in
`scripts/`: `npm run deploy:hosting`, `npm run deploy:azure`, `npm run deploy:all`.

Cloud Functions deploy separately with `--only functions` on runtime `nodejs24` and are
independent of the Azure host. Deploying the Express API to Firebase App Hosting or Cloud
Run is not planned: no Blaze billing upgrade.

## Express API on Azure App Service

`server.ts` serves `/api/*` at `https://capewise-fd-dev-api.azurewebsites.net/`. Probe
liveness with `GET /api/health` (returns 200).

The deployed SPA routes `/api/*` to that host through `VITE_API_BASE_URL` plus the browser
fetch interceptor in `src/utils/apiConfig.ts`, installed at bootstrap in `src/main.tsx`.
There is no Firebase backend in production. The interceptor deliberately returns an empty
base URL when the hostname is `localhost`, `127.0.0.1`, or `[::1]`, so local dev keeps
hitting the local Express server.

Dev runs `tsx server.ts`; `npm run build` also bundles the server to `dist/server.cjs`
(esbuild, CJS, sourcemap).

### Staging slot topology, provisioning, and atomic swap

Production deploys never overwrite the live `capewise-fd-dev-api` worker in place. Both
`.github/workflows/deploy-production.yml` (`deploy_azure`) and `scripts/deploy-azure.sh`
deploy `azure-app.zip` to the `staging` deployment slot
(`https://capewise-fd-dev-api-staging.azurewebsites.net`), run `scripts/smoke-test-deployment.ts`
with `AZURE_API_HOST` targeting the staging URL (verifying `/api/health`, Places proxy
guardrails, and HTTP 200 GeoJSON `FeatureCollection` from `GET /api/suburbs/choropleth`), and
execute `az webapp deployment slot swap` into `production` only after every assertion passes.
If OneDeploy partially extracts `public/data/suburb-choropleth.geojson` (causing HTTP 503
`CHOROPLETH_UNAVAILABLE`) or the worker fails to restart, the deploy aborts in `staging`
before production traffic switches.

**SKU prerequisite & slot provisioning:**
- Azure App Service deployment slots require a **Standard (`S1`) or higher** App Service Plan
  SKU (slots are not supported on `F1` or `B1`). Verify the current plan tier before
  provisioning or deploying to slots.
- Provision the `staging` slot with configuration parity copied from production:
  ```bash
  az webapp deployment slot create \
    --resource-group capewise-storage-rg \
    --name capewise-fd-dev-api \
    --slot staging \
    --configuration-source capewise-fd-dev-api
  ```
- Mark slot-specific settings (such as environment tags or slot-specific telemetry overrides)
  as deployment slot settings (`az webapp config appsettings set --slot-settings ...`) so they
  stay sticky to their slot during swaps while shared runtime settings stay in parity.

**Required GitHub Actions secrets (`production` environment):**
- `AZURE_CLIENT_ID`, `AZURE_TENANT_ID`, `AZURE_SUBSCRIPTION_ID` — federated OIDC credentials
  for `azure/login` (job-level `permissions: { contents: read, id-token: write }` on
  `deploy_azure` only; workflow-level permissions remain `contents: read`). Federated OIDC
  authenticates both `azure/webapps-deploy` (`slot-name: staging`) and
  `az webapp deployment slot swap`.
- `FIREBASE_SERVICE_ACCOUNT` — Firebase Hosting deployment service account JSON.

**Slot-swap rollback procedure (no rebuild required):**
Because Azure swaps the warm previous production revision into the `staging` slot, roll back
a bad API release immediately by reversing the swap without rebuilding `azure-app.zip`:
```bash
az webapp deployment slot swap \
  --resource-group capewise-storage-rg \
  --name capewise-fd-dev-api \
  --slot staging \
  --target-slot production
```
Then re-run `npm run smoke` (`npx tsx scripts/smoke-test-deployment.ts`) to confirm production
`/api/health` and `/api/suburbs/choropleth` are green.

## Server environment contracts

- Postgres (Drizzle, `src/db/`): `SQL_HOST` / `SQL_DB_NAME` / `SQL_USER` / `SQL_PASSWORD` /
  `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` (`src/db/index.ts:49-52`). There is NO `POSTGRES_URL`
  anywhere in this repo - never invent it.
- `AZURE_STORAGE_CONNECTION_STRING` is server-env-only.
- Client build flags live only in the gitignored `.env` (see below); `.env.example` is the
  committed template.

## Azure Blob upload offload

Active in production. Account `capewisefddev` (StorageV2, Hot LRS, East US), private
container `app-uploads`, endpoint `https://capewisefddev.blob.core.windows.net/`.

The browser PUTs directly to blob storage using a short-lived SAS minted by the server at
`POST /api/storage/azure/sas`. That route is Firebase-ID-token gated and confines blob keys
to `users/{uid}/`, so never widen the prefix. Keep direct-to-blob in place; routing uploads
through the Express host defeats the offload.

The production SPA build is azure-mode. The gitignored `.env` must set
`VITE_STORAGE_PROVIDER=azure` and `VITE_AZURE_STORAGE_CONTAINER=app-uploads`, so
`resolveStorageProviderId()` returns `'azure'` with automatic fallback to the Firebase
provider on upload failure. Keep the flag set for every production build. The Firebase
Storage bucket is not provisioned, so azure is effectively the only working upload path;
the code default when the flag is absent stays `'firebase'`.

Never commit or expose `AZURE_STORAGE_CONNECTION_STRING`, never echo account keys into chat
or logs. Manage account CORS via ARM rather than by pasting keys: CORS currently allows `PUT`
from the two production origins plus the localhost dev ports.

## Runtime decisions (2026-09-07 architecture)

The multi-step agent runtime runs natively inside Express on Azure App Service at
`POST /api/agent/run` and `POST /api/agent/stream` — no cross-cloud hop. MCP server
`capewise-mcp` is dual-transport: remote SSE/HTTP at `/api/mcp/sse`, and a local stdio CLI
at `bin/capewise-mcp.ts`. Vector tiling is hybrid: the static master cadastre (~700k
parcels) ships as PMTiles over HTTP Range Requests from `capewisefddev/app-uploads/tiles/`,
while dynamic agent layers are tiled on demand by Express via `geojson-vt`.

## Legacy AI Studio provisioning

Retained for emulator and legacy reference only: project `studio-77615614-4629c`, Firestore
Database ID `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`, region
`us-west2`. Neither `.firebaserc` nor `firebase-applet-config.json` carries a region. Do not
provision against it.

`server.ts` resolves the Firestore Database ID at runtime from
`firebase-applet-config.json` (path `process.cwd()`), so the local file wins during dev.

## Agent notes

- Do not add a Firebase backend route to make a client call succeed locally; confirm first
  whether the call belongs to the Azure host or to Functions.
- Changing `firebase.json` rewrites or headers changes cache behaviour for every deploy.
  Preserve the SPA fallback and the immutable `/assets/*` rule.
- Any new Azure SAS route needs `requireAuth()` and a `users/{uid}/` key prefix.
- `.env` is gitignored (`.env.example` is not) and must stay the only place production
  client flags live.
