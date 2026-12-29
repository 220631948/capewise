#!/usr/bin/env bash
# ============================================================
# FILE: scripts/deploy-all.sh
# PURPOSE:
#   Full-stack dual-cloud deployment orchestrator for CapeWise.
#   Builds once, deploys Express API to Azure App Service,
#   deploys SPA to Firebase Hosting, and runs comprehensive smoke tests.
#
# RESPONSIBILITIES:
#   - Build production assets once (Vite SPA + server.cjs)
#   - Deploy backend to Azure App Service via ./scripts/deploy-azure.sh
#   - Deploy frontend to Firebase Hosting via ./scripts/deploy-firebase.sh
#   - Run full end-to-end smoke tests against production endpoints with
#     EXPECTED_AZURE_COMMIT_SHA revision verification
#
# ARCHITECTURE ROLE:
#   Top-level production release script for local operator releases.
#   Usage: ./scripts/deploy-all.sh
# ============================================================

set -euo pipefail

echo "===================================================="
echo "CAPEWISE FULL DUAL-CLOUD PRODUCTION DEPLOYMENT"
echo "Target 1: Azure App Service (capewise-fd-dev-api)"
echo "Target 2: Firebase Hosting (capewise-fd-dev.web.app)"
echo "Timestamp: $(date -u +"%Y-%m-%dT%H:%M:%SZ")"
echo "===================================================="

# 1. Run full local build
echo "==> 1. Building unified production artifacts..."
npm run build

DEPLOY_COMMIT_SHA="${DEPLOY_COMMIT_SHA:-$(git rev-parse HEAD 2>/dev/null || true)}"

# 2. Deploy Azure Backend (skip smoke during individual step, will run at end)
echo "==> 2. Deploying Backend to Azure App Service (commit: ${DEPLOY_COMMIT_SHA:-unknown})..."
DEPLOY_COMMIT_SHA="${DEPLOY_COMMIT_SHA}" ./scripts/deploy-azure.sh --no-build --skip-smoke

# 3. Deploy Firebase Hosting
echo "==> 3. Deploying Frontend to Firebase Hosting..."
./scripts/deploy-firebase.sh --no-build --skip-smoke

# 4. Run unified smoke test gate
echo "==> 4. Executing production deployment smoke test suite..."
sleep 5
EXPECTED_AZURE_COMMIT_SHA="${DEPLOY_COMMIT_SHA}" npx tsx scripts/smoke-test-deployment.ts

echo "===================================================="
echo "DUAL-CLOUD RELEASE FULLY DEPLOYED & VERIFIED!"
echo "===================================================="
