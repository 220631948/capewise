<!--
FILE: docs/security/SECRETS_MANAGEMENT.md
PURPOSE: Secret-handling policy and current detection controls with execution and coverage limits.
LAST-VERIFIED: 2026-10-16 (source claim review)
CHANGE NOTES: 2026-10-16: marked the untracked scratch scanner as historical and listed configured controls without claiming a clean scan.
-->

# CapeWise Urban Property Intelligence — Secrets Management & Governance

This document establishes the security contract, variable taxonomy, and rotation lifecycle for all credentials, keys, and tokens used in CapeWise GIS across Firebase and Azure deployments.

---

## 1. Security Architecture & Boundary Invariants

```
┌─────────────────────────────────────────────────────────────────┐
│ PUBLIC CLIENT VIEWPORT (Browser / Single Page App)              │
│ Hosted on: Firebase Hosting & Azure Storage ($web)              │
│                                                                 │
│ • Any variable prefixed with `VITE_*` is embedded directly into  │
│   the static JavaScript bundle (`dist/assets/*.js`) at build     │
│   time (`npm run build`).                                       │
│ • ONLY public identifiers, client API keys, and search tokens   │
│   may carry the `VITE_` prefix.                                 │
│ • NO secret, private key, admin token, or master storage string │
│   may EVER be prefixed with `VITE_`.                            │
└───────────────────────────────┬─────────────────────────────────┘
                                │ Authenticated HTTP + Firebase ID Token
                                ▼
┌─────────────────────────────────────────────────────────────────┐
│ PRIVATE BACKEND RUNTIME (Azure App Service Node.js Linux)       │
│ Hosted on: https://capewise-fd-dev-api.azurewebsites.net        │
│                                                                 │
│ • Runs `dist/server.cjs` in isolated Node runtime.              │
│ • Reads configuration directly from Azure AppSettings           │
│   (`process.env`).                                              │
│ • Holds master credentials (Firebase Admin, Azure Storage       │
│   connection string, Gemini AI key, Algolia Admin key).         │
│ • Never exposed to or inspectable by client viewports.          │
└─────────────────────────────────────────────────────────────────┘
```

---

## 2. Environment Variable Taxonomy & Scoping

| Variable Name | Permitted Scope | Runtime Consumer | Security Classification | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `FIREBASE_SERVICE_ACCOUNT_KEY` | Server-only | Azure App Service | **Critical Private Secret** | Admin SDK JSON credentials. Never prefix with `VITE_`. |
| `AZURE_STORAGE_CONNECTION_STRING` | Server-only | Azure App Service | **Critical Private Secret** | Contains primary account key for `capewisefddev`. Never prefix with `VITE_`. |
| `AZURE_STORAGE_ACCOUNT` | Server / Non-secret | Azure App Service | Internal Configuration | Account name (`capewisefddev`). |
| `AZURE_STORAGE_CONTAINER` | Server & Client (`VITE_`) | App Service & Browser | Public Container Name | Container name (`app-uploads`). |
| `GEMINI_API_KEY` | Server-only | Azure App Service | **Private Secret** | Direct Gemini API key. Accessed strictly via `/api/gemini` proxy. |
| `ALGOLIA_APP_ID` / `VITE_ALGOLIA_APP_ID` | Server & Client | App Service & Browser | Public Identifier | Algolia application ID (`VBESLI6BG1`). |
| `ALGOLIA_ADMIN_KEY` / `ALGOLIA_API_KEY` | Server-only | Azure App Service | **High-Privilege Secret** | Write/indexing access. NEVER prefix with `VITE_`. |
| `VITE_ALGOLIA_SEARCH_KEY` | Client-only | Browser | Public Search Token | Restricted search-only key for client autocomplete palette. |
| `VITE_ALGOLIA_INDEX_NAME` | Client-only | Browser | Public Identifier | Index name (`properties_index`). |
| `VITE_GOOGLE_MAPS_PLATFORM_KEY` | Client & Server | Browser & App Service | Restricted Public Key | Browser Maps JavaScript API. Restrict to authorized HTTP referrers in GCP Console. |
| `VITE_FIREBASE_*` | Client-only | Browser | Public Web Config | Standard Firebase web client configuration. Protected by Firestore security rules. |
| `VITE_API_BASE_URL` | Client-only | Browser | Public Host URL | Points browser fetch proxy to `https://capewise-fd-dev-api.azurewebsites.net`. |
| `CORS_ORIGINS` | Server-only | Azure App Service | Security Policy | Comma-separated allowed origins for cross-origin browser requests. |

---

## 3. Deployment & Synchronization Matrix

### A. Static Hosting Sites (Firebase Hosting & Azure Storage `$web`)
- **Nature**: Pure static asset distribution.
- **How Variables Are Applied**: Injected at **build time** during `npm run build` by Vite.
- **Deployment Procedure**:
  ```bash
  npm run build
  npx firebase-tools deploy --only hosting
  az storage blob upload-batch --account-name capewisefddev -s dist -d '$web' --overwrite
  ```
- **Rule**: If you change any `VITE_*` variable, you **must rebuild and redeploy** the static bundle.

### B. Dynamic Backend API (Azure App Service `capewise-fd-dev-api`)
- **Nature**: Active Node.js runtime process (`dist/server.cjs`).
- **How Variables Are Applied**: Ingested dynamically into container environment at startup.
- **Updating Remote Settings**:
  ```bash
  az webapp config appsettings set \
    --name capewise-fd-dev-api \
    --resource-group capewise-storage-rg \
    --settings KEY_NAME="value"
  ```
- Changes take effect upon automatic container restart (typically ~15–30 seconds).

---

## 4. Key Rotation Standard Operating Procedures

### Rotating Algolia Admin Key
1. In Algolia Dashboard (`dashboard.algolia.com`), navigate to **Settings → API Keys**.
2. Regenerate or generate a new **Write / Admin API Key**.
3. Update local `.env`:
   ```bash
   ALGOLIA_ADMIN_KEY="<new_key>"
   ALGOLIA_API_KEY="<new_key>"
   ```
4. Push the new key to Azure App Service:
   ```bash
   az webapp config appsettings set --name capewise-fd-dev-api --resource-group capewise-storage-rg --settings ALGOLIA_API_KEY="<new_key>"
   ```
5. Verify indexing endpoints continue functioning via `/api/health` and test search queries.

### Rotating Azure Storage Account Key
1. In Azure Portal, navigate to Storage Account `capewisefddev` → **Access keys**.
2. Regenerate `key2` first to avoid service interruption.
3. Update the `AZURE_STORAGE_CONNECTION_STRING` on Azure App Service:
   ```bash
   az webapp config appsettings set --name capewise-fd-dev-api --resource-group capewise-storage-rg --settings AZURE_STORAGE_CONNECTION_STRING="DefaultEndpointsProtocol=https;AccountName=capewisefddev;AccountKey=<key2_value>;EndpointSuffix=core.windows.net"
   ```
4. Test SAS token minting via `POST /api/storage/azure/sas`.
5. Once verified, regenerate `key1` in the portal to invalidate the old compromised key.

### Rotating Gemini API Key
1. In Google AI Studio (`aistudio.google.com`), generate a new API key.
2. Update local `.env` (`GEMINI_API_KEY="..."`).
3. Update Azure App Service:
   ```bash
   az webapp config appsettings set --name capewise-fd-dev-api --resource-group capewise-storage-rg --settings GEMINI_API_KEY="<new_key>"
   ```
4. Verify `/api/health` returns `hasGeminiKey: true`.

---

## 5. Current CI / Pre-Commit Leak Detection

Configured scanners reduce risk but do not guarantee that credentials cannot reach a client bundle. The scratch scanner path cited in the older text is not a tracked, reproducible repository control.

Current tracked controls include staged Gitleaks in .githooks/pre-commit, Gitleaks and the working-tree security gate in CI, and the security:scan/security:gate npm scripts. Their presence does not establish that a scan was run or that every client artifact is clean.

No clean-scan result is asserted by this document. Record the actual command, date and outcome before describing a scan as passed.

- Git pre-commit guards reject forbidden staged files and scan the staged diff.
- CI declares Gitleaks and a working-tree security scan in the validate job.
