#!/usr/bin/env bash
# ============================================================
# FILE: infra/valhalla/deploy-azure-valhalla.sh
# PURPOSE:
#   Provisions or updates the private Valhalla Azure Container App with
#   versioned Western Cape tile storage, links capewise-fd-dev-api via
#   Regional VNet Integration, and configures VALHALLA_ROUTING_URL.
#
# RESPONSIBILITIES:
#   - Ensure the Azure Files share for versioned Western Cape tiles exists
#   - Deploy infra/valhalla/azure-container-app.bicep into the target resource group
#   - Wire Regional VNet Integration on capewise-fd-dev-api with vnetRouteAllEnabled
#   - Configure VALHALLA_ROUTING_URL, VALHALLA_NETWORK_VERSION, and
#     ACCESSIBILITY_ROUTING_TIMEOUT_MS on capewise-fd-dev-api
#
# ARCHITECTURE ROLE:
#   Invoked by .github/workflows/deploy-production.yml (deploy_valhalla job)
#   and usable directly by operators during quarterly OSM tile refreshes.
#
# DEPENDENCIES:
#   - azure-cli (az) with containerapp extension and active login session
#   - infra/valhalla/azure-container-app.bicep
# ============================================================

set -euo pipefail

RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-capewise-storage-rg}"
APP_NAME="${AZURE_WEBAPP_NAME:-capewise-fd-dev-api}"
STORAGE_ACCOUNT="${VALHALLA_STORAGE_ACCOUNT:-capewisefddev}"
TILE_SHARE_NAME="${VALHALLA_TILE_SHARE:-valhalla-tiles}"
NETWORK_VERSION="${VALHALLA_NETWORK_VERSION:-OSM_WESTERN_CAPE_2026_Q4}"
TILE_SUBPATH="${VALHALLA_TILE_SUBPATH:-releases/${NETWORK_VERSION}}"
VALHALLA_IMAGE="${VALHALLA_IMAGE:-ghcr.io/gis-ops/docker-valhalla/valhalla:latest}"
ROUTING_TIMEOUT_MS="${ACCESSIBILITY_ROUTING_TIMEOUT_MS:-2000}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BICEP_TEMPLATE="${SCRIPT_DIR}/azure-container-app.bicep"

echo "===================================================="
echo "CAPEWISE PRIVATE VALHALLA AZURE CONTAINER APP DEPLOY"
echo "Resource Group:   ${RESOURCE_GROUP}"
echo "Target WebApp:    ${APP_NAME}"
echo "Storage Account:  ${STORAGE_ACCOUNT}"
echo "Tile Share Path:  ${TILE_SHARE_NAME}/${TILE_SUBPATH}"
echo "Network Version:  ${NETWORK_VERSION}"
echo "Container Image:  ${VALHALLA_IMAGE}"
echo "===================================================="

if ! az account show >/dev/null 2>&1; then
  echo "ERROR: Not logged into Azure CLI. Run 'az login' first." >&2
  exit 1
fi

echo "==> 1. Ensuring Azure Files tile share '${TILE_SHARE_NAME}' exists..."
STORAGE_ACCOUNT_KEY="$(az storage account keys list \
  --resource-group "${RESOURCE_GROUP}" \
  --account-name "${STORAGE_ACCOUNT}" \
  --query '[0].value' \
  --output tsv)"

if [ -z "${STORAGE_ACCOUNT_KEY}" ]; then
  echo "ERROR: Could not retrieve storage account key for '${STORAGE_ACCOUNT}'." >&2
  exit 1
fi

az storage share-rm create \
  --resource-group "${RESOURCE_GROUP}" \
  --storage-account "${STORAGE_ACCOUNT}" \
  --name "${TILE_SHARE_NAME}" \
  --quota 32 >/dev/null

echo "==> 2. Deploying private Valhalla Container App & VNet infrastructure..."
DEPLOYMENT_NAME="capewise-valhalla-$(date -u +%Y%m%d%H%M%S)"
DEPLOY_OUTPUTS="$(az deployment group create \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${DEPLOYMENT_NAME}" \
  --template-file "${BICEP_TEMPLATE}" \
  --parameters \
    valhallaImage="${VALHALLA_IMAGE}" \
    networkVersion="${NETWORK_VERSION}" \
    storageAccountName="${STORAGE_ACCOUNT}" \
    tileFileShareName="${TILE_SHARE_NAME}" \
    tileShareSubPath="${TILE_SUBPATH}" \
    storageAccountKey="${STORAGE_ACCOUNT_KEY}" \
  --query '{valhallaInternalUrl: properties.outputs.valhallaInternalUrl.value, appServiceSubnetId: properties.outputs.appServiceSubnetId.value}' \
  --output json)"

VALHALLA_INTERNAL_URL="$(printf '%s' "${DEPLOY_OUTPUTS}" | node -e "const d = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(d.valhallaInternalUrl || '');")"
APP_SERVICE_SUBNET_ID="$(printf '%s' "${DEPLOY_OUTPUTS}" | node -e "const d = JSON.parse(require('fs').readFileSync(0, 'utf8')); console.log(d.appServiceSubnetId || '');")"

if [ -z "${VALHALLA_INTERNAL_URL}" ] || [ -z "${APP_SERVICE_SUBNET_ID}" ]; then
  echo "ERROR: Deployment did not return required valhallaInternalUrl/appServiceSubnetId outputs." >&2
  exit 1
fi

echo "    Private Valhalla URL: ${VALHALLA_INTERNAL_URL}"

echo "==> 3. Wiring Regional VNet Integration on ${APP_NAME}..."
az webapp vnet-integration add \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${APP_NAME}" \
  --vnet "${APP_SERVICE_SUBNET_ID%/subnets/*}" \
  --subnet "${APP_SERVICE_SUBNET_ID}" >/dev/null

az webapp config set \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${APP_NAME}" \
  --vnet-route-all-enabled true >/dev/null

echo "==> 4. Configuring VALHALLA_ROUTING_URL and timeout settings on ${APP_NAME}..."
az webapp config appsettings set \
  --resource-group "${RESOURCE_GROUP}" \
  --name "${APP_NAME}" \
  --settings \
    "VALHALLA_ROUTING_URL=${VALHALLA_INTERNAL_URL}" \
    "VALHALLA_NETWORK_VERSION=${NETWORK_VERSION}" \
    "ACCESSIBILITY_ROUTING_TIMEOUT_MS=${ROUTING_TIMEOUT_MS}" >/dev/null

echo "===================================================="
echo "PRIVATE VALHALLA DEPLOYMENT COMPLETE"
echo "Internal URL:     ${VALHALLA_INTERNAL_URL}"
echo "Network Version:  ${NETWORK_VERSION}"
echo "Timeout (ms):     ${ROUTING_TIMEOUT_MS}"
echo "===================================================="
