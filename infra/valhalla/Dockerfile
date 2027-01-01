# ============================================================
# FILE: infra/valhalla/Dockerfile
# PURPOSE:
#   Self-hosted Valhalla pedestrian routing container scoped to a
#   versioned Western Cape OpenStreetMap extract for CapeWise.
# RESPONSIBILITIES:
#   - Bake prebuilt Western Cape routing tiles (from build-western-cape-tiles.sh)
#     into /custom_files during image build so the container boots offline
#   - Disable runtime tile_urls downloads so internal: true networks boot cleanly
#   - Tag active routing tiles with WESTERN_CAPE_EXTRACT_VERSION
#   - Expose internal HTTP port 8002 and /status healthcheck
# ============================================================

FROM ghcr.io/gis-ops/docker-valhalla/valhalla:latest

ARG WESTERN_CAPE_EXTRACT_VERSION=OSM_WESTERN_CAPE_2026_Q4
ARG PREBUILT_TILES_DIR=tiles
ARG REQUIRE_BAKED_TILES=false

ENV WESTERN_CAPE_EXTRACT_VERSION=${WESTERN_CAPE_EXTRACT_VERSION} \
    tile_urls="" \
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

COPY ${PREBUILT_TILES_DIR}/ /custom_files/

RUN rm -f /custom_files/.gitkeep /custom_files/*.osm.pbf && \
    if [ "${REQUIRE_BAKED_TILES}" = "true" ] && [ ! -f /custom_files/valhalla_tiles.tar ] && [ ! -d /custom_files/valhalla_tiles ]; then \
      echo "ERROR: Prebuilt Western Cape tiles missing from /custom_files. Run infra/valhalla/build-western-cape-tiles.sh first." >&2; \
      exit 1; \
    fi

LABEL org.opencontainers.image.title="CapeWise Western Cape Valhalla Pedestrian Router" \
      org.opencontainers.image.description="Private internal Valhalla routing engine with baked Western Cape OSM tiles" \
      za.co.capewise.network-version="${WESTERN_CAPE_EXTRACT_VERSION}"

EXPOSE 8002

HEALTHCHECK --interval=15s --timeout=3s --start-period=60s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8002/status || exit 1
