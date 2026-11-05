/**
 * ============================================================
 * FILE: src/server/routes/earthEngineRoutes.ts
 * PURPOSE:
 *   Google Earth Engine boundary routes: credential/health status, the
 *   dataset catalog, and the raster tile proxy. Extracted verbatim from
 *   server.ts so the host process is a composition root and this family
 *   is independently testable.
 *
 * RESPONSIBILITIES:
 *   - GET /api/earth-engine/status: report whether server-side GEE
 *     credentials (GOOGLE_EARTH_ENGINE_API or EE_SERVICE_ACCOUNT) are set
 *   - GET /api/earth-engine/catalog: static dataset catalog
 *   - GET /api/earth-engine/tiles/:layerOrYear/:z/:x/:y and
 *     /api/earth-engine/tiles/:layerId/:z/:x/:y: proxy PNG tiles from the
 *     GEE REST maps endpoint, 503 with setup guide when unconfigured
 *
 * ARCHITECTURE ROLE:
 *   Self-contained route family — no authentication, no rate limiter, no
 *   Firestore/Access. Touches only process.env, fetch and the response.
 *   Mounted by server.ts at the position the family previously occupied so
 *   route ordering is unchanged.
 *
 * KEY ELEMENTS:
 *   - createEarthEngineRouter(): Router carrying exactly three GET routes
 *
 * DEPENDENCIES:
 *   - express (Router)
 *   - process.env.GOOGLE_EARTH_ENGINE_API / EE_SERVICE_ACCOUNT
 *
 * DATA FLOW:
 *   Input: GET requests; tile proxy upstreams https://earthengine.googleapis.com
 *   Output: JSON status/catalog payloads, or image/png buffer bytes
 *
 * CHANGE NOTES:
 *   - 2026-11-05 (server.ts decomposition): extracted from server.ts
 *     (then lines 5255-5350) with byte-identical handler bodies. No URL,
 *     method, status code, header, payload or egress target changed. The
 *     direct server-side host earthengine.googleapis.com is unchanged by
 *     this move — it was and remains a direct fetch, never an /api/proxy
 *     entry, so neither allowedDomains nor any tool.egress set is affected.
 *
 * AI AGENT NOTES:
 *   - Do not add authentication or a rate limiter here without a governance
 *     change: this family is deliberately public (src/server/AGENTS.md §5).
 *   - The unconfigured path must stay a structured 503 with a setup guide —
 *     never a silent 200 or an invented fallback image.
 * ============================================================
 */

import { Router } from 'express';

export function createEarthEngineRouter(): Router {
  const router = Router();

  // Earth Engine Health & Credential status
  router.get('/api/earth-engine/status', (_req, res) => {
    const apiKey = process.env.GOOGLE_EARTH_ENGINE_API;
    const saKey = process.env.EE_SERVICE_ACCOUNT;
    const isConfigured = Boolean(apiKey || saKey);

    res.json({
      configured: isConfigured,
      status: isConfigured ? 'configured' : 'unconfigured',
      message: isConfigured
        ? 'Google Earth Engine active on server'
        : 'Server-side GEE Service Account unconfigured. Real-time satellite tiles and zonal stats require GOOGLE_EARTH_ENGINE_API or EE_SERVICE_ACCOUNT in backend .env.',
      supportedLayers: [
        'sentinel2-ndvi',
        'dynamic-world-landcover',
        'srtm-elevation',
        'landsat-annual'
      ],
      setupGuide: 'https://developers.google.com/earth-engine/guides/service_account'
    });
  });

  // Earth Engine Dataset Catalog
  router.get('/api/earth-engine/catalog', (_req, res) => {
    res.json({
      catalog: [
        {
          id: 'sentinel2-ndvi',
          title: 'Copernicus Sentinel-2 NDVI (Vegetation Index)',
          resolutionMeters: 10,
          revisitDays: 5,
          bands: ['B4_Red', 'B8_NIR'],
          formula: '(NIR - Red) / (NIR + Red)',
          provider: 'European Space Agency (Copernicus) / Google Earth Engine'
        },
        {
          id: 'dynamic-world-landcover',
          title: 'Dynamic World 10m Near Real-Time Land Use',
          resolutionMeters: 10,
          classes: ['water', 'trees', 'grass', 'flooded_vegetation', 'crops', 'shrub_and_scrub', 'built', 'bare', 'snow_and_ice'],
          provider: 'Google / World Resources Institute'
        },
        {
          id: 'srtm-elevation',
          title: 'NASA SRTM 30m Digital Elevation & Slope Model',
          resolutionMeters: 30,
          metrics: ['elevation_m', 'slope_deg', 'aspect_deg'],
          provider: 'NASA / USGS'
        },
        {
          id: 'landsat-annual',
          title: 'USGS Landsat Annual Surface Reflectance (2020-2025)',
          resolutionMeters: 30,
          metrics: ['annual_composite_timeseries'],
          provider: 'USGS / NASA'
        }
      ]
    });
  });

  // Earth Engine Tile Proxy (Landsat annual or specific raster layer)
  router.get(['/api/earth-engine/tiles/:layerOrYear/:z/:x/:y', '/api/earth-engine/tiles/:layerId/:z/:x/:y'], async (req, res) => {
    const layerOrYear = req.params.layerOrYear || req.params.layerId;
    const { z, x, y } = req.params;
    const apiKey = process.env.GOOGLE_EARTH_ENGINE_API;

    if (!apiKey) {
      return res.status(503).json({
        error: 'Google Earth Engine unconfigured on server',
        configured: false,
        message: 'Server-side GEE credentials not configured. Please supply GOOGLE_EARTH_ENGINE_API in .env.'
      });
    }

    try {
      // Determine upstream map id / path based on layer
      const layerKey = Array.isArray(layerOrYear) ? layerOrYear[0] : String(layerOrYear || '');
      const mapId = /^\d{4}$/.test(layerKey)
        ? `landsat-annual-${layerKey}`
        : layerKey === 'landsat-annual'
        ? 'landsat-annual-2024'
        : layerKey;

      const eeUrl = `https://earthengine.googleapis.com/v1beta/projects/earthengine-public/maps/${mapId}/tiles/${z}/${x}/${y}?key=${apiKey}`;
      const imgRes = await fetch(eeUrl);
      if (!imgRes.ok) throw new Error(`EE API returned HTTP ${imgRes.status}`);

      const arrayBuffer = await imgRes.arrayBuffer();
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(Buffer.from(arrayBuffer));
    } catch (err: any) {
      console.error('Earth Engine tile proxy error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  return router;
}
