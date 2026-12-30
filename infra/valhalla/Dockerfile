# ============================================================
# FILE: infra/valhalla/Dockerfile
# PURPOSE:
#   Self-hosted Valhalla pedestrian routing container scoped to a
#   versioned Western Cape OpenStreetMap extract for CapeWise.
# RESPONSIBILITIES:
#   - Pre-configure Valhalla for pedestrian-only isochrone routing
#   - Tag active routing tiles with WESTERN_CAPE_EXTRACT_VERSION
#   - Expose internal HTTP port 8002 and /status healthcheck
# ============================================================

FROM ghcr.io/gis-ops/docker-valhalla/valhalla:latest

ARG WESTERN_CAPE_EXTRACT_VERSION=OSM_WESTERN_CAPE_2026_Q4
# Leave tile_urls empty by default so runtime containers serve prebuilt tiles
# mounted at /custom_files without attempting outbound Geofabrik downloads.
ARG WESTERN_CAPE_OSM_URL=""

ENV WESTERN_CAPE_EXTRACT_VERSION=${WESTERN_CAPE_EXTRACT_VERSION} \
    tile_urls=${WESTERN_CAPE_OSM_URL} \
    serve_tiles=True \
    use_tiles_ignore_pbf=True \
    force_rebuild=False \
    build_admins=False \
    build_time_zones=False \
    build_elevation=False \
    build_transit=False \
    build_tar=False \
    min_x=17.7 \
    min_y=-34.9 \
    max_x=24.2 \
    max_y=-30.4 \
    server_threads=4

LABEL org.opencontainers.image.title="CapeWise Western Cape Valhalla Pedestrian Router" \
      org.opencontainers.image.description="Private internal Valhalla routing engine scoped to Western Cape OSM extracts" \
      za.co.capewise.network-version="${WESTERN_CAPE_EXTRACT_VERSION}"

EXPOSE 8002

HEALTHCHECK --interval=15s --timeout=3s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8002/status || exit 1
