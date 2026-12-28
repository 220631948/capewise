<!--
FILE: docs/engineering/domains/cloud-and-deployment.md
PURPOSE: Canonical provisioning, hosting, Azure API/Blob topology, and deploy runbook facts for
  CapeWise (AGENTS.md → "Canonical detail layers" detail layer).
CANONICAL-FOR: server.ts, firebase.json, .firebaserc, firebase-applet-config.json, scripts/**,
  HANDOVER.md, vite.config.ts, .env.example, .github/workflows/deploy-production.yml
LAST-VERIFIED: 2026-12-28
CHANGE NOTES:
  - 2026-12-28: documented automated Firebase backend deployment job (`deploy_firebase_backend`) in `.github/workflows/deploy-production.yml`, target/dry-run/storage inputs, pre-deploy validation, and required least-privilege GCP IAM roles.
  - 2026-10-02: promoted from .claude/rules/cloud-and-deployment.md during instruction-system refactor; fact corrections applied
-->

# Cloud and Deployment

Full provisioning detail lives in `HANDOVER.md` at the repo root. Read it before changing
infrastructure. `AGENTS.md` carries the summary layer.

## Topology at a glance

The production site is full-stack, but the backend is not Firebase. Firebase serves the
static SPA only; the Express API runs on Azure App Service and the SPA is bridged to it at
runtime by a browser interceptor.

```
browser -> https://capewise-fd-dev.web.app        (static SPA, Firebase Hosting)
        -> https://capewise-fd-dev-api.azurewebsites.net/api/*   (Express, Azure App Service)
        -> https://capewisefddev.blob.core.windows.net           (uploads, direct-to-blob PUT)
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

### Automated Firebase backend deployment (`.github/workflows/deploy-production.yml`)

Production releases of Cloud Functions (`functions/`), Firestore security rules
(`firestore.rules`), Firestore composite indexes (`firestore.indexes.json`), and optional
Firebase Storage rules (`storage.rules`) are automated by the `deploy_firebase_backend` job
in `.github/workflows/deploy-production.yml` under `environment: production`:

- **Workflow dispatch inputs**:
  - `target`: `all` (Azure + Firebase Hosting + Firebase backend), `azure-only`,
    `firebase-only` (Hosting SPA only), or `firebase-backend-only` (Functions, Firestore
    rules, Firestore indexes, and optional Storage rules without redeploying Azure or Hosting).
  - `deploy_storage_rules` (boolean, default `false`): skips `storage` rules cleanly while
    no Firebase Storage bucket is provisioned in `capewise-fd-dev`. Set to `true` once a
    Storage bucket exists.
  - `dry_run` (boolean, default `false`): runs `validate_and_test`, builds `functions/`,
    validates `.firebaserc`, `firebase.json`, rules/index files, and `functions/lib/index.js`,
    and logs the resolved `firebase deploy` command without modifying live Azure or Firebase
    resources.
- **Pre-deploy validation gate (`validate_and_test`)**:
  - Always runs (not skipped by `skip_tests`): checks that `functions/lib/` is untracked in
    git, verifies `firebase.json` `functions.predeploy` runs `npm --prefix functions ci`
    before `npm --prefix functions run build`, compiles `functions/`, and executes
    `scripts/firestore_rules.static.test.ts` and `scripts/functions-security.test.ts`.
  - Any failure blocks `deploy_firebase_backend` before `firebase deploy` runs.
- **CLI & post-deploy verification**:
  - Installs a pinned version of `firebase-tools` (`15.40.0`) and runs
    `firebase deploy --only <targets> --project capewise-fd-dev --non-interactive`.
  - `smoke_test` runs after `deploy_azure`, `deploy_firebase`, or `deploy_firebase_backend`
    succeeds (skipped when `dry_run` is `true`).
- **Authentication & required GCP IAM roles (`FIREBASE_BACKEND_SERVICE_ACCOUNT`)**:
  - Configure a dedicated least-privilege GCP service account JSON in the `production`
    GitHub environment secret `FIREBASE_BACKEND_SERVICE_ACCOUNT` scoped to `capewise-fd-dev`
    (kept separate from `FIREBASE_SERVICE_ACCOUNT`, which remains scoped to Firebase Hosting).
  - Grant these IAM roles on `capewise-fd-dev`:
    - `roles/cloudfunctions.developer` — deploy and update Cloud Functions
    - `roles/run.admin` — manage Cloud Run services backing Gen 2 Cloud Functions (`firebase-functions/v2`)
    - `roles/eventarc.admin` — manage Eventarc triggers for Firestore document events (`onPropertyCreated`, `onPropertyUpdated`)
    - `roles/cloudbuild.builds.editor` and `roles/artifactregistry.writer` — build and push Gen 2 function container images
    - `roles/iam.serviceAccountUser` — act as the Cloud Functions runtime service account
    - `roles/firebaserules.admin` — publish `firestore.rules` and optional `storage.rules`
    - `roles/datastore.indexAdmin` — deploy `firestore.indexes.json`
    - `roles/firebase.viewer` and `roles/serviceusage.serviceUsageConsumer` — read project metadata and invoke enabled Firebase/GCP APIs
  - Note: Cloud Functions Gen 2 deployment requires the Blaze billing plan on `capewise-fd-dev`,
    and `deploy_storage_rules: true` requires a provisioned Firebase Storage bucket; the job
    fails loudly with diagnostic guidance if IAM roles, billing, or bucket prerequisites are missing.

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
