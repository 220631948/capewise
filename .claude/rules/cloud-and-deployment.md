---
description: Firebase hosting, Azure App Service API host, Azure Blob upload offload, and deploy runbooks
paths:
  - "server.ts"
  - "firebase.json"
  - ".firebaserc"
  - "firebase-applet-config.json"
  - "scripts/**"
  - "HANDOVER.md"
  - "vite.config.ts"
  - ".env.example"
---

## Source of record (adapter — introduces no facts)

Upstream chain this file compresses, in precedence order:

1. `AGENTS.md` — "Exact commands"
2. `docs/engineering/domains/cloud-and-deployment.md`

AGENTS.md: adapters may compress, never extend. Any line below that is not traceable to the chain above is a defect — promote the fact upstream, then delete it here. Do not fix drift by editing this file.


# Cloud & Deployment (adapter)

- Firebase serves the static SPA only; Express API runs on Azure App Service (`GET /api/health` = 200); no Firebase backend in prod, none planned (no Blaze upgrade).
- Prod builds keep `VITE_STORAGE_PROVIDER=azure` + container flag in gitignored `.env`; the Firebase bucket is unprovisioned, so azure is the only working upload path. SAS uploads are ID-token gated, confined to `users/{uid}/`; `AZURE_STORAGE_CONNECTION_STRING` server-env-only.
- Postgres env contract: `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`/`SQL_ADMIN_USER`/`SQL_ADMIN_PASSWORD` (`src/db/index.ts:49-52`); `POSTGRES_URL` does not exist.
- Preserve `firebase.json` SPA fallback and immutable `/assets/*`; rewrites/headers changes alter cache behaviour for every deploy.
Read `docs/engineering/domains/cloud-and-deployment.md` before editing these paths.
Compressed adapter. AGENTS.md decides on conflict; no fact here may exist nowhere else upstream.
