#!/usr/bin/env bash
# ============================================================
# FILE: scripts/package-azure-artifact.sh
# PURPOSE:
#   Assembles the lean Azure App Service deployment zip archive
#   for the CapeWise Express API backend (dist/server.cjs).
#
# RESPONSIBILITIES:
#   - Validate required build and runtime artifacts exist before packaging
#   - Stage dist/server.cjs (stripping any trailing sourceMappingURL comment),
#     package.json, public/data/suburb-choropleth.geojson, build-meta.json,
#     and optional firebase-applet-config.json
#   - Produce a deterministic zip archive at the requested output path
#
# ARCHITECTURE ROLE:
#   Shared archive builder invoked by both .github/workflows/deploy-production.yml
#   and scripts/deploy-azure.sh so CI and local deploys ship identical artifacts.
#   Usage: ./scripts/package-azure-artifact.sh [output-zip-path]
#
# DEPENDENCIES:
#   - bash, zip, sed, mktemp, node
# ============================================================

set -euo pipefail

ZIP_PATH="${1:-azure-app.zip}"

if [ ! -f "dist/server.cjs" ]; then
  echo "ERROR: dist/server.cjs not found! Run npm run build first." >&2
  exit 1
fi

if [ ! -f "package.json" ]; then
  echo "ERROR: package.json not found in $(pwd)." >&2
  exit 1
fi

if [ ! -f "public/data/suburb-choropleth.geojson" ]; then
  echo "ERROR: public/data/suburb-choropleth.geojson not found! Run npm run data:suburbs first." >&2
  exit 1
fi

case "${ZIP_PATH}" in
  /*) ZIP_ABS="${ZIP_PATH}" ;;
  *)  ZIP_ABS="$(pwd)/${ZIP_PATH}" ;;
esac

STAGE_DIR="$(mktemp -d)"
cleanup() {
  rm -rf "${STAGE_DIR}"
}
trap cleanup EXIT

mkdir -p "${STAGE_DIR}/dist" "${STAGE_DIR}/public/data" "$(dirname "${ZIP_ABS}")"

cp dist/server.cjs "${STAGE_DIR}/dist/server.cjs"
# The source map is intentionally NOT packaged. Drop the dangling
# sourceMappingURL comment so Node never probes for a file that isn't there.
if grep -q '^//# sourceMappingURL=' < <(tail -n 1 "${STAGE_DIR}/dist/server.cjs"); then
  sed '$d' "${STAGE_DIR}/dist/server.cjs" > "${STAGE_DIR}/dist/server.cjs.tmp"
  mv "${STAGE_DIR}/dist/server.cjs.tmp" "${STAGE_DIR}/dist/server.cjs"
fi

cp package.json "${STAGE_DIR}/package.json"
# The choropleth route reads process.cwd()/public/data at runtime, so the
# generated artifact must ship with the server bundle.
cp public/data/suburb-choropleth.geojson "${STAGE_DIR}/public/data/suburb-choropleth.geojson"

if [ -f "firebase-applet-config.json" ]; then
  cp firebase-applet-config.json "${STAGE_DIR}/firebase-applet-config.json"
fi

COMMIT_SHA="${DEPLOY_COMMIT_SHA:-${GITHUB_SHA:-}}"
if [ -z "${COMMIT_SHA}" ] && command -v git >/dev/null 2>&1; then
  COMMIT_SHA="$(git rev-parse HEAD 2>/dev/null || true)"
fi
BUILT_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

node -e '
  const commitSha = process.argv[1] || null;
  const builtAt = process.argv[2];
  process.stdout.write(JSON.stringify({ commitSha, builtAt }, null, 2) + "\n");
' "${COMMIT_SHA}" "${BUILT_AT}" > "${STAGE_DIR}/build-meta.json"

rm -f "${ZIP_ABS}"
(cd "${STAGE_DIR}" && zip -q -r "${ZIP_ABS}" .)
