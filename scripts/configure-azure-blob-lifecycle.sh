#!/usr/bin/env bash
# ============================================================
# FILE: scripts/configure-azure-blob-lifecycle.sh
# PURPOSE:
#   Applies the declarative Azure Blob Storage lifecycle management policy
#   (infra/azure-blob-lifecycle-policy.json) to the CapeWise storage account
#   so orphaned user/tenant uploads, snapshots, and versions are bounded.
#
# RESPONSIBILITIES:
#   - Validate required Azure resource group and storage account parameters
#   - Substitute the target container name (default: app-uploads) when overridden
#   - Apply the management policy idempotently via Azure CLI
#
# ARCHITECTURE ROLE:
#   Operator infrastructure script complementing Phase 1 cascading deletion.
#   Usage:
#     AZURE_RESOURCE_GROUP=capewise-storage-rg \
#     AZURE_STORAGE_ACCOUNT=<account> \
#     [AZURE_STORAGE_CONTAINER=app-uploads] \
#     bash scripts/configure-azure-blob-lifecycle.sh [--dry-run]
#
# DEPENDENCIES:
#   - azure-cli (az), node
# ============================================================

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
POLICY_TEMPLATE="${REPO_ROOT}/infra/azure-blob-lifecycle-policy.json"
RESOURCE_GROUP="${AZURE_RESOURCE_GROUP:-capewise-storage-rg}"
STORAGE_ACCOUNT="${AZURE_STORAGE_ACCOUNT:-}"
CONTAINER_NAME="${AZURE_STORAGE_CONTAINER:-app-uploads}"
DRY_RUN=false

for arg in "$@"; do
  case "$arg" in
    --dry-run)
      DRY_RUN=true
      shift
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 1
      ;;
  esac
done

if [[ ! -f "$POLICY_TEMPLATE" ]]; then
  echo "ERROR: Lifecycle policy template not found at ${POLICY_TEMPLATE}" >&2
  exit 1
fi

TMP_POLICY="$(mktemp)"
trap 'rm -f "$TMP_POLICY"' EXIT

node -e '
const fs = require("node:fs");
const [templatePath, containerName, outPath] = process.argv.slice(1);
const policy = JSON.parse(fs.readFileSync(templatePath, "utf8"));
for (const rule of policy.rules || []) {
  const prefixes = rule?.definition?.filters?.prefixMatch;
  if (Array.isArray(prefixes)) {
    rule.definition.filters.prefixMatch = prefixes.map((p) =>
      p.replace(/^app-uploads\//, `${containerName}/`)
    );
  }
}
fs.writeFileSync(outPath, JSON.stringify(policy, null, 2));
' "$POLICY_TEMPLATE" "$CONTAINER_NAME" "$TMP_POLICY"

if [[ "$DRY_RUN" == true ]]; then
  echo "Dry-run mode: rendered Azure Blob lifecycle policy for container '${CONTAINER_NAME}':"
  cat "$TMP_POLICY"
  exit 0
fi

if [[ -z "$STORAGE_ACCOUNT" ]]; then
  echo "ERROR: AZURE_STORAGE_ACCOUNT must be set." >&2
  exit 1
fi

echo "Applying Azure Blob lifecycle policy to account '${STORAGE_ACCOUNT}' (resource group '${RESOURCE_GROUP}', container '${CONTAINER_NAME}')..."
az storage account management-policy create \
  --account-name "$STORAGE_ACCOUNT" \
  --resource-group "$RESOURCE_GROUP" \
  --policy "@${TMP_POLICY}"

echo "Azure Blob lifecycle policy applied successfully."
