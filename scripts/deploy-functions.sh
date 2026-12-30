#!/usr/bin/env bash
# ============================================================
# FILE: scripts/deploy-functions.sh
# PURPOSE:
#   Builds and deploys all Firebase Cloud Functions in functions/
#   to Firebase project capewise-fd-dev.
#
# RESPONSIBILITIES:
#   - Verify Firebase CLI availability and authentication
#     (GOOGLE_APPLICATION_CREDENTIALS or `firebase login`)
#   - Install and compile functions/ unless --no-build is set
#   - Deploy Cloud Functions via `firebase deploy --only functions`
#     (firebase.json predeploy hooks also enforce npm ci + build)
#
# ARCHITECTURE ROLE:
#   Operator deployment script for Firebase Cloud Functions (nodejs24).
#   Usage: ./scripts/deploy-functions.sh [--no-build]
#
# DEPENDENCIES:
#   - firebase-tools (firebase), npm, node >= 24.15.0 (Node 24 LTS, see .nvmrc)
#
# CHANGE NOTES:
#   - 2026-12-30: Initial implementation to deploy all functions/src/index.ts exports.
# ============================================================

set -euo pipefail

FIREBASE_PROJECT="capewise-fd-dev"
NO_BUILD=false

for arg in "$@"; do
  case "${arg}" in
    --no-build)
      NO_BUILD=true
      ;;
    *)
      echo "ERROR: Unknown argument '${arg}'. Usage: ./scripts/deploy-functions.sh [--no-build]" >&2
      exit 1
      ;;
  esac
done

echo "===================================================="
echo "CAPEWISE FIREBASE CLOUD FUNCTIONS DEPLOYMENT"
echo "Firebase Project:     ${FIREBASE_PROJECT}"
echo "Functions Source:     functions/"
echo "Timestamp:            $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "===================================================="

# 1. Check Firebase CLI availability & authentication
echo "==> 1. Verifying Firebase CLI authentication..."
if ! command -v firebase >/dev/null 2>&1; then
  echo "ERROR: Firebase CLI ('firebase') is not installed. Run 'npm install -g firebase-tools'." >&2
  exit 1
fi

if [ -n "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]; then
  if [ ! -f "${GOOGLE_APPLICATION_CREDENTIALS}" ]; then
    echo "ERROR: GOOGLE_APPLICATION_CREDENTIALS points to a missing file." >&2
    exit 1
  fi
  echo "    Authenticated via GOOGLE_APPLICATION_CREDENTIALS."
else
  CURRENT_USER=$(firebase login:list 2>&1 | grep "Logged in as" | awk '{print $4}' || true)
  if [ -z "${CURRENT_USER}" ]; then
    echo "ERROR: Not logged into Firebase CLI. Run 'firebase login' or set GOOGLE_APPLICATION_CREDENTIALS." >&2
    exit 1
  fi
  echo "    Logged in as: ${CURRENT_USER}"
fi

# 2. Install & compile functions package locally (pre-flight check)
if [ "${NO_BUILD}" = false ]; then
  echo "==> 2. Installing and building functions/..."
  npm --prefix functions ci
  npm --prefix functions run build
else
  echo "==> 2. Skipping pre-flight build (--no-build flag set; firebase.json predeploy will still run)..."
fi

if [ ! -f "functions/package.json" ]; then
  echo "ERROR: functions/package.json not found!" >&2
  exit 1
fi

# 3. Deploy Cloud Functions
echo "==> 3. Deploying Firebase Cloud Functions (${FIREBASE_PROJECT})..."
firebase deploy --only functions --project "${FIREBASE_PROJECT}"

echo "===================================================="
echo "FIREBASE CLOUD FUNCTIONS DEPLOYMENT COMPLETED!"
echo "Project: ${FIREBASE_PROJECT}"
echo "===================================================="
