#!/usr/bin/env bash
# ============================================================
# FILE: scripts/deploy-firebase.sh
# PURPOSE:
#   Builds and deploys the CapeWise Vite SPA (dist/) to Firebase
#   Hosting project capewise-fd-dev.
#
# RESPONSIBILITIES:
#   - Verify Firebase CLI login status
#   - Build production bundle (HTML, JS, CSS assets) via npm run build
#   - Ensure .env has azure-mode storage flags for production SPA
#   - Deploy static assets to Firebase Hosting with SPA rewrites & headers
#   - Verify live SPA availability
#
# ARCHITECTURE ROLE:
#   Operator deployment script for client frontend on Firebase Hosting.
#   Usage: ./scripts/deploy-firebase.sh [--no-build] [--skip-smoke]
#
# DEPENDENCIES:
#   - firebase-tools (firebase), npm, node >= 20
# ============================================================

set -euo pipefail

FIREBASE_PROJECT="capewise-fd-dev"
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
echo "CAPEWISE FIREBASE HOSTING DEPLOYMENT"
echo "Firebase Project:     ${FIREBASE_PROJECT}"
echo "Hosting Target:       https://${FIREBASE_PROJECT}.web.app"
echo "Timestamp:            $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "===================================================="

# 1. Check Firebase CLI login
echo "==> 1. Verifying Firebase CLI authentication..."
CURRENT_USER=$(firebase login:list 2>&1 | grep "Logged in as" | awk '{print $4}' || true)
if [ -z "${CURRENT_USER}" ]; then
  echo "ERROR: Not logged into Firebase CLI. Run 'firebase login' first." >&2
  exit 1
fi
echo "    Logged in as: ${CURRENT_USER}"

# 2. Build SPA bundle if needed
if [ "$NO_BUILD" = false ]; then
  echo "==> 2. Building production client bundle..."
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

if [ ! -f "dist/index.html" ]; then
  echo "ERROR: dist/index.html not found! Run npm run build first." >&2
  exit 1
fi

# 3. Deploy to Firebase Hosting
echo "==> 3. Deploying to Firebase Hosting (${FIREBASE_PROJECT})..."
firebase deploy --only hosting --project "${FIREBASE_PROJECT}"

# 4. Post-deploy smoke test
if [ "$SKIP_SMOKE" = false ]; then
  echo "==> 4. Verifying live SPA delivery..."
  curl -s -f -I "https://${FIREBASE_PROJECT}.web.app" | head -n 5
  echo "    Live SPA verified!"
fi

echo "===================================================="
echo "FIREBASE HOSTING DEPLOYMENT COMPLETED SUCCESSFULLY!"
echo "URL: https://${FIREBASE_PROJECT}.web.app"
echo "===================================================="
