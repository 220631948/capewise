#!/usr/bin/env bash
# ============================================================
# FILE: scripts/deploy-functions.sh
# PURPOSE:
#   Builds and deploys the CapeWise Firebase Cloud Functions
#   package (functions/) to project capewise-fd-dev.
#
# RESPONSIBILITIES:
#   - Verify Firebase CLI availability and active login session
#   - Install and compile functions/ (unless --no-build is set)
#   - Deploy Firestore indexes and all exported Cloud Functions via
#     firebase deploy --only firestore:indexes,functions
#
# ARCHITECTURE ROLE:
#   Operator deployment script for Firebase Cloud Functions (Gen 2).
#   Usage: ./scripts/deploy-functions.sh [--no-build]
#
# DEPENDENCIES:
#   - firebase-tools (firebase), npm, node >= 24.15.0 (Node 24 LTS, see .nvmrc)
#   - firebase.json (functions.source + predeploy hooks)
# ============================================================

set -euo pipefail

FIREBASE_PROJECT="capewise-fd-dev"
NO_BUILD=false

while [ $# -gt 0 ]; do
  case "$1" in
    --no-build)
      NO_BUILD=true
      ;;
    *)
      echo "ERROR: Unknown argument: $1" >&2
      echo "Usage: ./scripts/deploy-functions.sh [--no-build]" >&2
      exit 1
      ;;
  esac
  shift
done

echo "===================================================="
echo "CAPEWISE FIREBASE CLOUD FUNCTIONS DEPLOYMENT"
echo "Firebase Project:     ${FIREBASE_PROJECT}"
echo "Functions Source:     functions/"
echo "Timestamp:            $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "===================================================="

# 1. Check Firebase CLI availability & login
echo "==> 1. Verifying Firebase CLI authentication..."
if ! command -v firebase >/dev/null 2>&1; then
  echo "ERROR: Firebase CLI ('firebase') is not installed. Run 'npm install -g firebase-tools'." >&2
  exit 1
fi

CURRENT_USER=$(firebase login:list 2>&1 | grep "Logged in as" | awk '{print $4}' || true)
if [ -z "${CURRENT_USER}" ]; then
  echo "ERROR: Not logged into Firebase CLI. Run 'firebase login' first." >&2
  exit 1
fi
echo "    Logged in as: ${CURRENT_USER}"

# 2. Build Cloud Functions bundle if needed
if [ "${NO_BUILD}" = false ]; then
  echo "==> 2. Installing and building functions/..."
  npm --prefix functions ci
  npm --prefix functions run build
else
  echo "==> 2. Skipping pre-build (--no-build flag set; firebase.json predeploy hooks still apply)..."
fi

if [ ! -f "functions/lib/index.js" ]; then
  echo "ERROR: functions/lib/index.js not found! Run 'npm --prefix functions run build' first." >&2
  exit 1
fi

# 3. Deploy Firestore indexes and Cloud Functions
echo "==> 3. Deploying Firestore indexes and Cloud Functions to Firebase (${FIREBASE_PROJECT})..."
firebase deploy --only firestore:indexes,functions --project "${FIREBASE_PROJECT}"

echo "===================================================="
echo "FIREBASE CLOUD FUNCTIONS DEPLOYMENT COMPLETED!"
echo "Project: ${FIREBASE_PROJECT}"
echo "===================================================="
