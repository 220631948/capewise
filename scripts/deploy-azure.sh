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
# The 47 MB source map is intentionally NOT packaged. Drop the dangling
# sourceMappingURL comment so Node never probes for a file that isn't there.
if tail -n 1 "${STAGE_DIR}/dist/server.cjs" | grep -q '^//# sourceMappingURL='; then
  sed -i '$ d' "${STAGE_DIR}/dist/server.cjs"
fi
cp package.json "${STAGE_DIR}/package.json"
# The choropleth route reads process.cwd()/public/data at runtime, so the
# generated artifact must ship with the server bundle.
mkdir -p "${STAGE_DIR}/public/data"
cp public/data/suburb-choropleth.geojson "${STAGE_DIR}/public/data/suburb-choropleth.geojson"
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
# ZipDeploy POSTs the zip body to https://<app>.scm.azurewebsites.net.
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
  --src-path "${ZIP_PATH}" \
  --type zip \
  --async false; do
  if [ "$attempt" -ge "$MAX_ATTEMPTS" ]; then
    echo "ERROR: deployment failed after ${MAX_ATTEMPTS} attempts." >&2
    exit 1
  fi
  echo "    Deployment attempt ${attempt} failed; retrying in $((attempt * 15))s..."
  sleep "$((attempt * 15))"
  attempt=$((attempt + 1))
done

echo "    Deployment command finished successfully."

# 5. Verify what actually landed, then smoke test
if [ "$SKIP_SMOKE" = false ]; then
  echo "==> 5. Verifying the deployed artifact..."
  # A zip deploy can report success while the worker keeps serving a previous
  # build, and OneDeploy can also partially extract. The choropleth route only
  # exists in builds that ship the suburb routes, so requiring a JSON answer
  # here proves the running binary is the one this script packaged.
  API_HOST_FOR_PROBE="https://${APP_NAME}.azurewebsites.net"
  landed_json=false
  for attempt in 1 2 3 4 5 6; do
    content_type=$(curl -s --noproxy '*' -m 30 -o /dev/null -w '%{content_type}' "${API_HOST_FOR_PROBE}/api/suburbs/choropleth" || true)
    if printf '%s' "${content_type}" | grep -q 'application/json'; then
      landed_json=true
      break
    fi
    echo "    attempt ${attempt}: choropleth returned '${content_type}'; waiting 10s for the worker to restart"
    sleep 10
  done
  if [ "${landed_json}" != true ]; then
    echo "ERROR: /api/suburbs/choropleth did not answer application/json after deployment." >&2
    echo "       The running server is not the artifact this script packaged." >&2
    exit 1
  fi
  echo "    Deployed binary confirmed serving the packaged artifact."

  echo "==> 6. Running post-deployment health & proxy smoke test..."
  npx tsx scripts/smoke-test-deployment.ts
else
  echo "==> 5. Skipping smoke test (--skip-smoke set)."
fi

echo "===================================================="
echo "AZURE APP SERVICE DEPLOYMENT COMPLETED SUCCESSFULLY!"
echo "API Host: https://${APP_NAME}.azurewebsites.net"
echo "===================================================="
