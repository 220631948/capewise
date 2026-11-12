#!/usr/bin/env bash
# ============================================================
# FILE: scripts/deploy-azure.sh
# PURPOSE:
#   Builds and deploys the CapeWise Node.js/Express API backend
#   (dist/server.cjs) to Azure App Service (capewise-fd-dev-api).
#
# RESPONSIBILITIES:
#   - Ensure Azure CLI authentication is active
#   - Build the latest production bundle via npm run build
#   - Assemble a lean deployment zip (dist/server.cjs, package.json, firebase-applet-config.json)
#   - Deploy artifact via Azure CLI webapp deploy
#   - Run post-deploy smoke test to verify live health and API proxy
#
# ARCHITECTURE ROLE:
#   Operator deployment script for backend API on Azure App Service.
#   Usage: ./scripts/deploy-azure.sh [--no-build] [--skip-smoke]
#
# DEPENDENCIES:
#   - azure-cli (az), zip, npm, node >= 20
# ============================================================

set -euo pipefail

RESOURCE_GROUP="capewise-storage-rg"
APP_NAME="capewise-fd-dev-api"
ZIP_PATH=".deploy/azure/azure-app.zip"
STAGE_DIR=".deploy/azure/azure-stage"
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
echo "CAPEWISE AZURE APP SERVICE DEPLOYMENT"
echo "Target WebApp:        ${APP_NAME}"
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
  # Production env overrides. Vite gives process.env the highest priority, so these
  # beat the shared .env / .env.local files: .env sets VITE_USE_FIREBASE_EMULATOR=true
  # (live email allow-list fallback for super_admin) and .env.local sets
  # VITE_STORAGE_PROVIDER=firebase (bucket that is not provisioned).
  export VITE_USE_FIREBASE_EMULATOR=false
  export VITE_STORAGE_PROVIDER=azure
  npm run build
else
  echo "==> 2. Skipping build (--no-build flag set)..."
fi

if [ ! -f "dist/server.cjs" ]; then
  echo "ERROR: dist/server.cjs not found! Run npm run build first." >&2
  exit 1
fi

# 3. Assemble deployment package
echo "==> 3. Assembling deployment package in ${STAGE_DIR}..."
if [ -d "${STAGE_DIR}" ]; then rm -rf "${STAGE_DIR}"; fi
if [ -f "${ZIP_PATH}" ]; then rm -f "${ZIP_PATH}"; fi
mkdir -p "${STAGE_DIR}/dist"

cp dist/server.cjs "${STAGE_DIR}/dist/server.cjs"
cp package.json "${STAGE_DIR}/package.json"
if [ -f "firebase-applet-config.json" ]; then
  cp firebase-applet-config.json "${STAGE_DIR}/firebase-applet-config.json"
fi

echo "    Zipping deployment artifact to ${ZIP_PATH}..."
ZIP_ABS="$(pwd)/${ZIP_PATH}"
(cd "${STAGE_DIR}" && zip -q -r "${ZIP_ABS}" .)
if [ -d "${STAGE_DIR}" ]; then rm -rf "${STAGE_DIR}"; fi

ZIP_SIZE_MB=$(du -m "${ZIP_PATH}" | cut -f1)
echo "    Package ready: ${ZIP_PATH} (~${ZIP_SIZE_MB} MB)"

# 4. Deploy to Azure App Service
echo "==> 4. Deploying to Azure App Service (${APP_NAME})..."
az webapp deploy \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${APP_NAME}" \
  --src-path "${ZIP_PATH}" \
  --type zip \
  --async false

echo "    Deployment command finished successfully."

# 5. Execute Post-Deployment Smoke Test
if [ "$SKIP_SMOKE" = false ]; then
  echo "==> 5. Running post-deployment health & proxy smoke test..."
  # Wait 5 seconds for App Service restart
  sleep 5
  npx tsx scripts/smoke-test-deployment.ts
else
  echo "==> 5. Skipping smoke test (--skip-smoke set)."
fi

echo "===================================================="
echo "AZURE APP SERVICE DEPLOYMENT COMPLETED SUCCESSFULLY!"
echo "API Host: https://${APP_NAME}.azurewebsites.net"
echo "===================================================="
