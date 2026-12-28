# ============================================================
# FILE: infra/titiler/Dockerfile
# PURPOSE:
#   Dedicated externalized TiTiler Cloud Optimized GeoTIFF (COG)
#   raster tile worker container for CapeWise Sentinel-2 NDVI.
#   Keeps native GDAL/rasterio binaries completely out of the
#   Node.js / Express 5 Azure App Service runtime.
# ============================================================

FROM ghcr.io/developmentseed/titiler:0.18.10

# Tune GDAL for fast HTTP range reads against Sentinel-2 L2A COGs
ENV GDAL_CACHEMAX=200 \
    GDAL_DISABLE_READDIR_ON_OPEN=EMPTY_DIR \
    GDAL_HTTP_MERGE_CONSECUTIVE_RANGES=YES \
    GDAL_HTTP_MULTIPLEX=YES \
    GDAL_HTTP_VERSION=2 \
    VSI_CACHE=TRUE \
    VSI_CACHE_SIZE=536870912 \
    TITILER_API_CACHECONTROL="public, max-age=604800" \
    PORT=8000

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/healthz')" || exit 1
