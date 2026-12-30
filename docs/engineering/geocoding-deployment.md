<!--
============================================================
FILE: docs/engineering/geocoding-deployment.md
PURPOSE:
  Deployment, configuration, and health-check runbook for CapeWise
  server-side geocoding using OpenCage and/or a self-hosted or
  commercial Nominatim-compatible endpoint.
RESPONSIBILITIES:
  - Document required server-only environment variables
  - Document self-hosted South Africa / Western Cape Nominatim container setup
  - Document commercial secondary Nominatim-compatible provider configuration
  - Document health-check endpoints, fail-closed 503 alerts, and ODbL attribution
CHANGE NOTES:
  - 2026-12-30: Created alongside src/server/services/geocodingAdapter.ts and
    infra/nominatim/docker-compose.yml.
============================================================
-->

# CapeWise Geocoding Deployment & Health-Check Runbook

CapeWise routes all forward and reverse geocoding (`/api/geocode/forward`, `/api/geocode/reverse`, bulk CSV enrichment in `csvEnrichmentService`, and agent/MCP `osm_geocoder`) through the shared server-side adapter (`src/server/services/geocodingAdapter.ts`).

Public `nominatim.openstreetmap.org` is **never** used as a default and is **explicitly rejected** in production (`NODE_ENV=production`) with HTTP `503` (`PUBLIC_NOMINATIM_FORBIDDEN`).

---

## 1. Environment Variables (Server-Only)

Never expose geocoding keys with a `VITE_` prefix. Configure these in Azure App Service Application Settings or your container secret store:

| Variable | Required | Description |
|---|---|---|
| `OPENCAGE_API_KEY` | Recommended (primary) | Server-only OpenCage API key (`api.opencagedata.com`). Fallback alias: `GEOCODING_API_KEY`. |
| `GEOCODER_NOMINATIM_BASE_URL` | Required if `OPENCAGE_API_KEY` unset (or for failover) | Base URL of a private self-hosted Nominatim container (e.g. `http://nominatim-geocoder:8080` or `https://nominatim.internal.capewise.co.za`) or a commercial Nominatim-compatible API (e.g. LocationIQ `https://us1.locationiq.com/v1`). |
| `GEOCODER_NOMINATIM_API_KEY` | Optional | API key appended as `?key=` for commercial Nominatim-compatible providers. |
| `GEOCODER_PRIMARY_PROVIDER` | Optional | `'opencage'` (default) or `'nominatim'`. Controls primary vs failover order when both are configured. |
| `NOMINATIM_CONTACT_EMAIL` / `NOMINATIM_USER_AGENT` | Optional | Identifying contact or full `User-Agent` string sent to upstream geocoding servers. |

At least one valid provider (`OPENCAGE_API_KEY` or `GEOCODER_NOMINATIM_BASE_URL`) must be configured. When neither is configured, geocoding endpoints fail closed with HTTP `503` (`GEOCODER_NOT_CONFIGURED`) and emit a Sentry warning.

---

## 2. Option A — Self-Hosted South Africa / Western Cape Nominatim Container

CapeWise ships a private-network Docker Compose configuration at [`infra/nominatim/docker-compose.yml`](../../infra/nominatim/docker-compose.yml) targeting the Geofabrik South Africa extract (`south-africa-latest.osm.pbf`, `address` import style).

### Start the container

```bash
export NOMINATIM_DB_PASSWORD="<strong-random-password>"
docker compose -f infra/nominatim/docker-compose.yml up -d
```

Initial import of South Africa with `IMPORT_STYLE=address` takes ~10–25 minutes depending on CPU/SSD IOPS and uses ~4 GB RAM.

### Point CapeWise at the container

```bash
GEOCODER_NOMINATIM_BASE_URL="http://nominatim-geocoder:8080"
# Optional: keep OPENCAGE_API_KEY set as primary commercial provider with
# self-hosted Nominatim as high-throughput failover, or set:
# GEOCODER_PRIMARY_PROVIDER="nominatim"
```

---

## 3. Option B — Commercial Secondary Provider (Nominatim-Compatible)

To run a managed commercial secondary provider (such as LocationIQ) alongside OpenCage without operating a container:

```bash
OPENCAGE_API_KEY="<opencage-paid-key>"
GEOCODER_NOMINATIM_BASE_URL="https://us1.locationiq.com/v1"
GEOCODER_NOMINATIM_API_KEY="<locationiq-key>"
```

OpenCage handles primary requests; if OpenCage fails or enters cooldown, `geocodingAdapter.ts` automatically fails over to the commercial secondary endpoint.

---

## 4. Health Checks & Verification

### Self-hosted Nominatim readiness probe

```bash
curl -fsS "http://127.0.0.1:8080/status.php?format=json"
# Expected: {"status":0,"message":"OK","data_updated":"...","software_version":"..."}
```

### Forward & reverse smoke checks against CapeWise API

```bash
# Forward geocode (requires valid Firebase Bearer token)
curl -fsS -X POST "https://<api-host>/api/geocode/forward" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"q":"12 Long Street, Cape Town"}'

# Reverse geocode (EPSG:4326)
curl -fsS -X POST "https://<api-host>/api/geocode/reverse" \
  -H "Authorization: Bearer <token>" \
  -H "Content-Type: application/json" \
  -d '{"lat":-33.9249,"lng":18.4241}'
```

### Fail-closed configuration alert check

If `NODE_ENV=production` and neither `OPENCAGE_API_KEY` nor a valid private `GEOCODER_NOMINATIM_BASE_URL` is configured (or if `GEOCODER_NOMINATIM_BASE_URL` is set to `https://nominatim.openstreetmap.org`), `/api/geocode/forward` and `/api/geocode/reverse` return:

- HTTP `503 Service Unavailable`
- JSON `{ "error": { "code": "GEOCODER_NOT_CONFIGURED" | "PUBLIC_NOMINATIM_FORBIDDEN", "message": "..." } }`
- Server `console.error` log + Sentry warning event tagged with `route` and `code`.

---

## 5. Attribution & Licensing

Both OpenCage (OSM-derived results) and self-hosted Nominatim are registered in [`docs/planning/08-licence-registry.json`](../planning/08-licence-registry.json) (`DATA-034`, `DATA-035`). All UI surfaces, reports, and agent evidence items must preserve OpenStreetMap ODbL attribution:

> `© OpenStreetMap contributors (ODbL)`
