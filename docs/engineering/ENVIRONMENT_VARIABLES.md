<!--
FILE: docs/engineering/ENVIRONMENT_VARIABLES.md
PURPOSE: Catalogue of CapeWise environment variables, their client/server boundary, and the rules that keep secrets out of the browser bundle.
LAST-VERIFIED: 2026-10-21
STATUS: Verified against `.env.example` and inspected read sites
CHANGE NOTES:
  - 2026-10-21: created during the documentation modernisation audit; records the removal of the unused `VITE_EARTH_ENGINE_*` / `VITE_EE_API_KEY` variables.
-->

# Environment Variables

CapeWise has two environments in one process: the Express server (`server.ts`, Node) and the Vite client (browser). The boundary is not cosmetic — **every `VITE_`-prefixed value is inlined into the client bundle and must be treated as public.**

## The three rules

1. **Never prefix a secret with `VITE_`.** Private keys, service-account credentials, database passwords, admin keys and connection strings stay server-only.
2. **`ADMIN_EMAILS` is authoritative; `VITE_ADMIN_EMAILS` is a UI hint.** Client-side allow-lists cannot grant access. The server must enforce every privileged action.
3. **`.env` is read by both loaders; `.env.local` is client-only.** `server.ts` calls `dotenv.config()` (default `.env`). Vite additionally reads `.env.local` and mode files.

Never commit real values. `.env`, `.env.local` and `.env.*` are gitignored; only `.env.example` (names and placeholders) is tracked.

## Server-only variables

| Variable | Purpose | Notes |
|---|---|---|
| `GEMINI_API_KEY` | Server proxy calls to Gemini (`POST /api/gemini`, `/api/spatial-analyze`) | Never expose to the client; missing key returns a `{ fallback: true }` 200 on the proxy path |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Firebase Admin SDK credentials | JSON/service-account material; never log or commit |
| `ALGOLIA_APP_ID` / `ALGOLIA_ADMIN_KEY` / `ALGOLIA_INDEX_NAME` | Server-side search indexing | Admin key is write-capable — server only |
| `SQL_HOST` / `SQL_DB_NAME` / `SQL_USER` / `SQL_PASSWORD` | Drizzle connection pool | No `POSTGRES_URL` variable exists |
| `SQL_ADMIN_USER` / `SQL_ADMIN_PASSWORD` | Migration credentials | Elevate only for migrations |
| `GOOGLE_EARTH_ENGINE_API` | Server-side Earth Engine calls | The only implemented Earth Engine credential (`server.ts`, `EarthEngineProvider.ts`) |
| `AZURE_STORAGE_CONNECTION_STRING` | Server-minted Azure SAS tokens | Server env only; not present in `.env.example` |
| `ADMIN_EMAILS` | Server-side super-admin allow-list | Comma-separated; the client mirror is not authority |
| `APP_URL` | Self-referential links and callbacks | Shared runtime value; do not put secrets in it |

Optional/commented in the template: `GOOGLE_APPLICATION_CREDENTIALS`, `BIGQUERY_PROJECT_ID` (local BigQuery simulation fallback).

## Client variables (public by definition)

| Variable | Purpose | Notes |
|---|---|---|
| `VITE_FIREBASE_API_KEY` | Firebase web client config | Public by design; security is enforced by rules, not by hiding this key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth domain | Public |
| `VITE_FIREBASE_PROJECT_ID` | Firebase project | Public |
| `VITE_FIREBASE_STORAGE_BUCKET` | Storage bucket name | Public; Firebase Storage is not provisioned in the current dev project |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase sender ID | Public |
| `VITE_FIREBASE_APP_ID` | Firebase app ID | Public |
| `VITE_FIREBASE_DATABASE_ID` | Firestore database ID | Public |
| `VITE_FIREBASE_AI_PROVIDER` | Firebase AI Logic provider | Defaults to the Gemini Developer API (Spark-tier) |
| `VITE_FIREBASE_AI_INITIALIZATION_MODE` | `prefer_on_device` or cloud fallback | On-device Gemini Nano is preferred when available |
| `VITE_FIREBASE_AI_DEFAULT_MODEL` | Default AI model | Template value: `gemini-2.5-flash` |
| `VITE_ALGOLIA_APP_ID` / `VITE_ALGOLIA_SEARCH_KEY` / `VITE_ALGOLIA_INDEX_NAME` | Client search | Search-only key; never the admin key |
| `VITE_OPENCAGE_API_KEY` | Optional geocoding | Falls back to Nominatim when absent; restrict the key |
| `VITE_GOOGLE_MAPS_PLATFORM_KEY` | Google Maps Platform JS | Restrict by HTTP referrer and API |
| `VITE_ADMIN_EMAILS` | Client-side admin UI hint | **Not authorization**; the server allow-list decides |
| `VITE_STORAGE_PROVIDER` | Upload provider selector | Production builds must use `azure`; Firebase Storage is not provisioned |
| `VITE_AZURE_STORAGE_CONTAINER` | Azure container name | Non-secret |
| `VITE_AZURE_STORAGE_ENDPOINT` | Azure blob endpoint | Non-secret |
| `VITE_USE_FIREBASE_EMULATOR` | Connect the client to local emulators | Only honoured on `localhost` / `127.0.0.1` |
| `VITE_FIRESTORE_EMULATOR_PORT` | Firestore emulator port | Defaults to `18080`; Auth is fixed at `9099` |

## Removed variables (2026-10-21)

These names were declared in `.env.example` but had **zero readers** in `src/`, `server.ts` or `scripts/`:

- `VITE_EE_API_KEY`
- `VITE_EARTH_ENGINE_PRIVATE_KEY`
- `VITE_EARTH_ENGINE_CLIENT_EMAIL`

A `VITE_`-prefixed private key would be inlined into the browser bundle. The names were removed rather than renamed because the implemented server path uses `GOOGLE_EARTH_ENGINE_API`. The historical hazard is recorded in [`docs/specifications/evidence/08-quality-ops.md`](../specifications/evidence/08-quality-ops.md); that evidence file is not rewritten.

## Checking the boundary

```bash
node scripts/qa/verify-vite-secret-names.mjs
npm run security:scan
```

The first command fails if a tracked `.env.example` or Markdown file advertises a `VITE_` name that looks secret-bearing (`PRIVATE_KEY`, `SECRET`, `SERVICE_ACCOUNT`, `PASSWORD`). It is intentionally narrow: Firebase web keys and search-only keys are public and must not be flagged.

## Related reading

- [Security & Git Gates](SECURITY_AND_GIT_GATES.md) — gitleaks, pre-commit and pre-push.
- [Cloud & Deployment](domains/cloud-and-deployment.md) — Azure and Firebase deployment facts.
- [Gemini Integration](../ai/gemini-integration.md) — the two AI paths and which key belongs where.
