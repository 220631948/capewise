#!/usr/bin/env bash
# ============================================================
# FILE: scripts/sentry-upload-sourcemaps.sh
# PURPOSE:
#   Injects Sentry debug IDs into built JavaScript bundles and
#   companion .map files, then creates a Sentry release, uploads
#   source maps, and finalizes the release when SENTRY_AUTH_TOKEN
#   is configured.
#
# RESPONSIBILITIES:
#   - Inject Sentry debug IDs into server (dist/server.cjs),
#     client (dist/assets), or all built artifacts before packaging
#   - Create the Sentry release, upload source maps to organization
#     ferdi-fd and project capewise, and finalize the release when
#     SENTRY_AUTH_TOKEN is present
#   - Exit 0 cleanly when SENTRY_AUTH_TOKEN is unset so local or
#     unauthenticated builds never fail
#
# ARCHITECTURE ROLE:
#   Shared release observability script invoked by
#   .github/workflows/deploy-production.yml and
#   .github/workflows/release.yml.
#   Usage: bash scripts/sentry-upload-sourcemaps.sh [server|client|all]
#
# DEPENDENCIES:
#   - bash, npx, @sentry/cli
# ============================================================

set -euo pipefail

SCOPE="${1:-all}"
SENTRY_CLI_VERSION="${SENTRY_CLI_VERSION:-4.9.0}"
export SENTRY_ORG="${SENTRY_ORG:-ferdi-fd}"
export SENTRY_PROJECT="${SENTRY_PROJECT:-capewise}"

case "${SCOPE}" in
  server)
    if [ ! -f "dist/server.cjs" ] || [ ! -f "dist/server.cjs.map" ]; then
      echo "ERROR: dist/server.cjs and dist/server.cjs.map are required for server source map processing." >&2
      exit 1
    fi
    TARGET_DIR="dist"
    TARGET_EXT=".cjs"
    ;;
  client)
    if [ ! -d "dist/assets" ]; then
      echo "ERROR: dist/assets directory is required for client source map processing." >&2
      exit 1
    fi
    TARGET_DIR="dist/assets"
    TARGET_EXT=".js,.mjs"
    ;;
  all)
    if [ ! -f "dist/server.cjs" ] || [ ! -f "dist/server.cjs.map" ] || [ ! -d "dist/assets" ]; then
      echo "ERROR: dist/server.cjs, dist/server.cjs.map, and dist/assets are required for full source map processing." >&2
      exit 1
    fi
    TARGET_DIR="dist"
    TARGET_EXT=".js,.cjs,.mjs"
    ;;
  *)
    echo "ERROR: Unsupported scope '${SCOPE}'. Expected one of: server, client, all." >&2
    exit 1
    ;;
esac

echo "[sentry-sourcemaps] Injecting Sentry debug IDs for scope '${SCOPE}' (${TARGET_DIR}, ext=${TARGET_EXT})..."
npx --yes "@sentry/cli@${SENTRY_CLI_VERSION}" sourcemap inject \
  --ext "${TARGET_EXT}" \
  "${TARGET_DIR}"

if [ -z "${SENTRY_AUTH_TOKEN:-}" ]; then
  echo "[sentry-sourcemaps] SENTRY_AUTH_TOKEN is not set; skipping Sentry release creation and source map upload."
  exit 0
fi

if [ -z "${SENTRY_RELEASE:-}" ]; then
  echo "ERROR: SENTRY_RELEASE must be set when SENTRY_AUTH_TOKEN is provided." >&2
  exit 1
fi

echo "[sentry-sourcemaps] Creating Sentry release '${SENTRY_RELEASE}' in ${SENTRY_ORG}/${SENTRY_PROJECT}..."
npx --yes "@sentry/cli@${SENTRY_CLI_VERSION}" release create \
  "${SENTRY_ORG}/${SENTRY_RELEASE}" \
  --project "${SENTRY_PROJECT}"

echo "[sentry-sourcemaps] Uploading source maps for scope '${SCOPE}'..."
npx --yes "@sentry/cli@${SENTRY_CLI_VERSION}" sourcemap upload \
  "${SENTRY_ORG}/${SENTRY_PROJECT}" \
  "${TARGET_DIR}" \
  --release "${SENTRY_RELEASE}" \
  --ext "${TARGET_EXT}"

echo "[sentry-sourcemaps] Finalizing Sentry release '${SENTRY_RELEASE}'..."
npx --yes "@sentry/cli@${SENTRY_CLI_VERSION}" release finalize \
  "${SENTRY_ORG}/${SENTRY_RELEASE}"
