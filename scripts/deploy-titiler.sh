#!/usr/bin/env bash
# ============================================================
# FILE: scripts/deploy-titiler.sh
# PURPOSE:
#   Deploys the dedicated externalized TiTiler COG raster worker
#   container to Azure Container Apps and wires its HTTPS endpoint
#   into the Express 5 App Service (`TITILER_URL`) without bundling
#   native GDAL/rasterio binaries into `scripts/deploy-azure.sh`.
#
# USAGE:
#   ./scripts/deploy-titiler.sh [--dry-run]
# ============================================================

set -euo pipefail

RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-capewise-storage-rg}"
LOCATION="${AZURE_LOCATION:-southafricanorth}"
ACA_ENV="${TITILER_ACA_ENV:-capewise-gis-env}"
ACA_APP="${TITILER_ACA_APP:-capewise-titiler-worker}"
API_APP_NAME="${AZURE_API_APP_NAME:-capewise-fd-dev-api}"
TITILER_IMAGE="${TITILER_IMAGE:-ghcr.io/developmentseed/titiler:0.18.10}"
DRY_RUN=false

for arg in "$@"; do
  case "$arg" in
    --dry-run)
      DRY_RUN=true
      ;;
    *)
      echo "Unknown argument: ${arg}" >&2
      exit 1
      ;;
  esac
done

echo "===================================================="
echo "CAPEWISE TITILER COG WORKER DEPLOYMENT"
echo "Resource Group:  ${RESOURCE_GROUP}"
echo "Container App:   ${ACA_APP}"
echo "Image:           ${TITILER_IMAGE}"
echo "Express API App: ${API_APP_NAME}"
echo "===================================================="

if [ "${DRY_RUN}" = true ]; then
  echo "[dry-run] Would ensure Azure Container Apps environment '${ACA_ENV}' in '${LOCATION}'."
  echo "[dry-run] Would deploy '${TITILER_IMAGE}' to Container App '${ACA_APP}' (port 8000, internal/external ingress)."
  echo "[dry-run] Would configure TITILER_URL on App Service '${API_APP_NAME}'."
  exit 0
fi

CURRENT_USER=$(az account show --query "user.name" -o tsv 2>/dev/null || true)
if [ -z "${CURRENT_USER}" ]; then
  echo "ERROR: Not logged into Azure CLI. Run 'az login' first." >&2
  exit 1
fi

echo "==> 1. Ensuring Azure Container Apps environment (${ACA_ENV})..."
if ! az containerapp env show --name "${ACA_ENV}" --resource-group "${RESOURCE_GROUP}" >/dev/null 2>&1; then
  az containerapp env create \
    --name "${ACA_ENV}" \
    --resource-group "${RESOURCE_GROUP}" \
    --location "${LOCATION}"
fi

echo "==> 2. Deploying TiTiler container (${ACA_APP})..."
if az containerapp show --name "${ACA_APP}" --resource-group "${RESOURCE_GROUP}" >/dev/null 2>&1; then
  az containerapp update \
    --name "${ACA_APP}" \
    --resource-group "${RESOURCE_GROUP}" \
    --image "${TITILER_IMAGE}" \
    --set-env-vars \
      "GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR" \
      "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES=YES" \
      "GDAL_HTTP_MULTIPLEX=YES" \
      "VSI_CACHE=TRUE" \
      "TITILER_API_CACHECONTROL=public, max-age=604800"
else
  az containerapp create \
    --name "${ACA_APP}" \
    --resource-group "${RESOURCE_GROUP}" \
    --environment "${ACA_ENV}" \
    --image "${TITILER_IMAGE}" \
    --target-port 8000 \
    --ingress external \
    --min-replicas 1 \
    --max-replicas 4 \
    --cpu 1.0 \
    --memory 2.0Gi \
    --env-vars \
      "GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR" \
      "GDAL_HTTP_MERGE_CONSECUTIVE_RANGES=YES" \
      "GDAL_HTTP_MULTIPLEX=YES" \
      "VSI_CACHE=TRUE" \
      "TITILER_API_CACHECONTROL=public, max-age=604800"
fi

TITILER_FQDN=$(az containerapp show \
  --name "${ACA_APP}" \
  --resource-group "${RESOURCE_GROUP}" \
  --query "properties.configuration.ingress.fqdn" \
  -o tsv)
TITILER_URL="https://${TITILER_FQDN}"

echo "==> 3. Wiring TITILER_URL=${TITILER_URL} into Express App Service (${API_APP_NAME})..."
az webapp config appsettings set \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${API_APP_NAME}" \
  --settings "TITILER_URL=${TITILER_URL}" >/dev/null

echo "==> 4. Verifying TiTiler healthz..."
curl -fsS --max-time 10 "${TITILER_URL}/healthz" >/dev/null
echo "TiTiler deployed and healthy at ${TITILER_URL}"
