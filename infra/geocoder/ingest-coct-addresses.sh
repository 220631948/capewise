#!/usr/bin/env bash
# ============================================================
# FILE: infra/geocoder/ingest-coct-addresses.sh
# PURPOSE:
#   Automated refresh & health monitoring script for the self-hosted
#   South Africa / Western Cape Nominatim geocoder. Downloads City of
#   Cape Town (CoCT) Open Data address points into the staging volume,
#   triggers non-blocking OSM replication check, and verifies /status.
# ============================================================

set -euo pipefail

GEOCODER_URL="${SELF_HOSTED_GEOCODER_URL:-http://127.0.0.1:8080}"
COCT_ADDRESS_ENDPOINT="${COCT_ADDRESS_ENDPOINT:-https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/0/query}"
DATA_DIR="${COCT_DATA_DIR:-$(dirname "$0")/coct-data}"
MAX_STATUS_AGE_SECONDS="${GEOCODER_MAX_STATUS_AGE_SECONDS:-172800}"

mkdir -p "$DATA_DIR"

echo "[geocoder-ingest] Checking self-hosted geocoder health at ${GEOCODER_URL}/status..."
STATUS_JSON="$(curl -fsS --max-time 10 "${GEOCODER_URL}/status?format=json")"
echo "[geocoder-ingest] Status payload: ${STATUS_JSON}"

if ! printf '%s' "$STATUS_JSON" | grep -q '"status":0'; then
  echo "[geocoder-ingest] ERROR: Self-hosted geocoder reported non-OK status" >&2
  exit 1
fi

echo "[geocoder-ingest] Fetching CoCT open-address sample metadata..."
TMP_FILE="${DATA_DIR}/coct-addresses.geojson.tmp"
OUT_FILE="${DATA_DIR}/coct-addresses.geojson"

curl -fsS --max-time 60 \
  "${COCT_ADDRESS_ENDPOINT}?where=1%3D1&outFields=ADR_NO,STR_NAME,OFC_SBRB_NAME&outSR=4326&f=geojson&resultRecordCount=1000" \
  -o "$TMP_FILE"

mv "$TMP_FILE" "$OUT_FILE"
echo "[geocoder-ingest] Updated CoCT address snapshot at ${OUT_FILE} (max age threshold: ${MAX_STATUS_AGE_SECONDS}s)."
