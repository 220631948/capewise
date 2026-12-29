#!/usr/bin/env bash
# ============================================================
# FILE: scripts/deploy-azure.sh
# PURPOSE:
#   Builds and deploys the CapeWise Node.js/Express API backend
#   (dist/server.cjs) to the Azure App Service staging slot
#   (capewise-fd-dev-api/staging), verifies health and choropleth
#   serving on staging, and atomically swaps into production.
#
# RESPONSIBILITIES:
#   - Ensure Azure CLI authentication is active
#   - Build the latest production bundle via npm run build
#   - Assemble a lean deployment zip via scripts/package-azure-artifact.sh
#     (dist/server.cjs, package.json, public/data/suburb-choropleth.geojson,
#     and optional firebase-applet-config.json)
#   - Deploy artifact to the staging slot via Azure CLI webapp deploy
#   - Run pre-swap smoke test against the staging slot URL; abort before swap on failure
#   - Atomically swap staging slot into production
#   - Run post-swap production smoke test unless --skip-smoke is set
#
# ARCHITECTURE ROLE:
#   Operator deployment script for backend API on Azure App Service.
#   Usage: ./scripts/deploy-azure.sh [--no-build] [--skip-smoke]
#
# DEPENDENCIES:
#   - azure-cli (az), zip, npm, node >= 24.15.0 (Node 24 LTS, see .nvmrc)
# ============================================================

set -euo pipefail

RESOURCE_GROUP="capewise-storage-rg"
APP_NAME="capewise-fd-dev-api"
STAGING_SLOT="staging"
STAGING_API_HOST="https://${APP_NAME}-${STAGING_SLOT}.azurewebsites.net"
PROD_API_HOST="https://${APP_NAME}.azurewebsites.net"
ZIP_PATH=".deploy/azure/azure-app.zip"
NO_BUILD=false
SKIP_SMOKE=false

for arg in "$@"; do
  case $arg in
    --no-build)
      NO_BUILD=true
      shift
      ;;
    --skip-smoke)
      SKIP_SMOKE=true
      shift
      ;;
  esac
done

echo "===================================================="
echo "CAPEWISE AZURE APP SERVICE DEPLOYMENT (STAGING SWAP)"
echo "Target WebApp:        ${APP_NAME}"
echo "Staging Slot:         ${STAGING_SLOT} (${STAGING_API_HOST})"
echo "Production Host:      ${PROD_API_HOST}"
echo "Resource Group:       ${RESOURCE_GROUP}"
echo "Timestamp:            $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "===================================================="

# 1. Check Azure CLI login
echo "==> 1. Verifying Azure CLI authentication..."
CURRENT_USER=$(az account show --query "user.name" -o tsv 2>/dev/null || true)
if [ -z "${CURRENT_USER}" ]; then
  echo "ERROR: Not logged into Azure CLI. Run 'az login' first." >&2
  exit 1
fi
echo "    Logged in as: ${CURRENT_USER}"

# 2. Build application if needed
if [ "$NO_BUILD" = false ]; then
  echo "==> 2. Building production server bundle..."
  npm run build
else
  echo "==> 2. Skipping build (--no-build flag set)..."
fi

if [ ! -f "dist/server.cjs" ]; then
  echo "ERROR: dist/server.cjs not found! Run npm run build first." >&2
  exit 1
fi

# 3. Assemble deployment package
echo "==> 3. Assembling deployment package at ${ZIP_PATH}..."
bash "$(dirname "$0")/package-azure-artifact.sh" "${ZIP_PATH}"

ZIP_SIZE_MB=$(du -m "${ZIP_PATH}" | cut -f1)
echo "    Package ready: ${ZIP_PATH} (~${ZIP_SIZE_MB} MB)"

# 4. Deploy to Azure App Service staging slot
echo "==> 4. Deploying to Azure App Service staging slot (${APP_NAME}/${STAGING_SLOT})..."
# ZipDeploy POSTs the zip body to https://<app>-<slot>.scm.azurewebsites.net.
# This environment exports HTTP(S)_PROXY at a local intercepting proxy
# (mitm CA via NODE_EXTRA_CA_CERTS). The `az` CLI is Python and honours
# those vars, so a multi-MB body gets torn down mid-stream and surfaces as
# ('Connection aborted.', ConnectionResetError(104, 'Connection reset by peer')).
# Route Azure hosts around the local proxy and keep retrying: the peer may
# legitimately reset the socket before the upload begins.
export no_proxy=".azurewebsites.net,.scm.azurewebsites.net,.blob.core.windows.net,.azure.com,.management.azure.com,.login.microsoftonline.com,.vault.azure.net,.core.windows.net,${no_proxy:-localhost,127.0.0.1,::1}"
export NO_PROXY="$no_proxy"

MAX_ATTEMPTS=5
attempt=1
until az webapp deploy \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${APP_NAME}" \
  --slot "${STAGING_SLOT}" \
  --src-path "${ZIP_PATH}" \
  --type zip \
  --async false; do
  if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
    echo "ERROR: staging slot deployment failed after ${MAX_ATTEMPTS} attempts." >&2
    exit 1
  fi
  echo "    Deployment attempt ${attempt} failed; retrying in $((attempt * 15))s..."
  sleep "$((attempt * 15))"
  attempt=$((attempt + 1))
done

echo "    Staging slot deployment finished successfully."

# 5. Pre-swap smoke verification on staging slot (always required before swap)
echo "==> 5. Running pre-swap smoke test against staging slot (${STAGING_API_HOST})..."
AZURE_API_HOST="${STAGING_API_HOST}" npx tsx scripts/smoke-test-deployment.ts

# 6. Atomic swap staging slot into production
echo "==> 6. Swapping ${STAGING_SLOT} slot into production (${APP_NAME})..."
az webapp deployment slot swap \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${APP_NAME}" \
  --slot "${STAGING_SLOT}" \
  --target-slot production

echo "    Slot swap completed successfully."

# 7. Post-swap production smoke test
if [ "$SKIP_SMOKE" = false ]; then
  echo "==> 7. Running post-swap production smoke test (${PROD_API_HOST})..."
  AZURE_API_HOST="${PROD_API_HOST}" npx tsx scripts/smoke-test-deployment.ts
else
  echo "==> 7. Skipping post-swap production smoke test (--skip-smoke set)."
fi

echo "===================================================="
echo "AZURE APP SERVICE DEPLOYMENT COMPLETED SUCCESSFULLY!"
echo "Staging Slot: ${STAGING_API_HOST}"
echo "API Host:     ${PROD_API_HOST}"
echo "===================================================="
