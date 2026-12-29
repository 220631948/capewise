#!/usr/bin/env bash
# ============================================================
# FILE: infra/valhalla/build-western-cape-tiles.sh
# PURPOSE:
#   Repeatable pipeline to build versioned Western Cape pedestrian
#   Valhalla routing tiles and swap them cleanly with zero downtime.
# RESPONSIBILITIES:
#   - Download or ingest a Western Cape OSM .pbf extract clipped to
#     the Western Cape bounding box (17.7,-34.9,24.2,-30.4)
#   - Build Valhalla tiles tagged with WESTERN_CAPE_EXTRACT_VERSION
#   - Emit a versioned manifest.json with SHA-256 provenance
#   - Atomically update the active symlink for zero-downtime swap
# ============================================================

set -euo pipefail

NETWORK_VERSION="${WESTERN_CAPE_EXTRACT_VERSION:-OSM_WESTERN_CAPE_2026_Q4}"
OSM_SOURCE_URL="${WESTERN_CAPE_OSM_URL:-https://download.geofabrik.de/africa/south-africa-latest.osm.pbf}"
OUTPUT_ROOT="${VALHALLA_TILE_ROOT:-/var/lib/capewise/valhalla}"
WESTERN_CAPE_BBOX="17.7,-34.9,24.2,-30.4"
VALHALLA_IMAGE="${VALHALLA_IMAGE:-ghcr.io/gis-ops/docker-valhalla/valhalla:latest}"

BUILD_DIR="${OUTPUT_ROOT}/releases/${NETWORK_VERSION}"
RAW_PBF="${BUILD_DIR}/source.osm.pbf"
CLIPPED_PBF="${BUILD_DIR}/western-cape-${NETWORK_VERSION}.osm.pbf"
MANIFEST_PATH="${BUILD_DIR}/manifest.json"
ACTIVE_LINK="${OUTPUT_ROOT}/active"

mkdir -p "${BUILD_DIR}"

if [[ -n "${LOCAL_OSM_PBF:-}" && -f "${LOCAL_OSM_PBF}" ]]; then
  cp "${LOCAL_OSM_PBF}" "${RAW_PBF}"
else
  echo "Downloading OSM extract from ${OSM_SOURCE_URL}..."
  curl -fsSL --retry 3 "${OSM_SOURCE_URL}" -o "${RAW_PBF}"
fi

if command -v osmium >/dev/null 2>&1; then
  echo "Clipping extract to Western Cape bbox (${WESTERN_CAPE_BBOX})..."
  osmium extract --bbox "${WESTERN_CAPE_BBOX}" --strategy=complete_ways "${RAW_PBF}" -o "${CLIPPED_PBF}" --overwrite
  rm -f "${RAW_PBF}"
else
  mv "${RAW_PBF}" "${CLIPPED_PBF}"
fi

EXTRACT_SHA256="$(sha256sum "${CLIPPED_PBF}" | awk '{print $1}')"
BUILT_AT="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"

echo "Building Valhalla pedestrian tiles for ${NETWORK_VERSION}..."
docker run --rm \
  -v "${BUILD_DIR}:/custom_files" \
  -e "serve_tiles=False" \
  -e "force_rebuild=True" \
  -e "build_admins=False" \
  -e "build_time_zones=False" \
  -e "build_elevation=False" \
  -e "build_transit=False" \
  -e "build_tar=True" \
  "${VALHALLA_IMAGE}"

cat > "${MANIFEST_PATH}" <<EOF
{
  "networkVersion": "${NETWORK_VERSION}",
  "region": "Western Cape, South Africa",
  "bbox": [17.7, -34.9, 24.2, -30.4],
  "extractFile": "$(basename "${CLIPPED_PBF}")",
  "extractSha256": "${EXTRACT_SHA256}",
  "builtAt": "${BUILT_AT}"
}
EOF

ln -sfn "${BUILD_DIR}" "${ACTIVE_LINK}.tmp"
mv -Tf "${ACTIVE_LINK}.tmp" "${ACTIVE_LINK}"

echo "Western Cape routing tiles built and activated: ${NETWORK_VERSION}"
echo "Manifest written to ${MANIFEST_PATH}"
