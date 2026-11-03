<!--
FILE: docs/plans/migration/risk-register.md
PURPOSE: Comprehensive technical, legal, and operational risk register for
         the geospatial intelligence and Earth Observation migration.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created risk register with mitigation strategies and fallback plans.
-->

# Geospatial Intelligence Risk Register

This document tracks all identified technical, architectural, legal, and operational risks associated with integrating open-source GEOINT, Earth Observation, and external GIS platforms into CapeWise.

---

## 1. Risk Matrix & Mitigation Strategies

| Risk ID | Category | Description | Severity | Likelihood | Mitigation Strategy & Architectural Guardrail | Fallback Plan |
|---|---|---|:---:|:---:|---|---|
| **R-GEO-01** | **Performance** | Large PMTiles parcel archive (>500MB) causes high initial byte-range latency on mobile networks. | High | Medium | Implement multi-resolution tile pyramids (Z0-Z12 low-res overview, Z13-Z18 full cadastre) with Brotli compression. | Fall back to dynamic Martin MVT queries on slow connections. |
| **R-GEO-02** | **Availability** | External STAC API (Planetary Computer / AWS) experiences transient downtime during live user sessions. | Medium | Medium | Cache processed raster PNG tiles with HTTP immutable cache headers (`Cache-Control: 604800`) on CDN/Azure Blob. | Display advisory alert and fall back to high-res aerial base orthophotos. |
| **R-GEO-03** | **Compliance** | User-submitted field survey photos contain natural person faces or vehicle license plates (POPIA risk). | High | Medium | Enforce client-side face/plate blurring before upload and require explicit POPIA survey consent. | Restrict photo attachments to private authenticated tenant workspaces. |
| **R-GEO-04** | **Licensing** | Third-party external layer (via GISCARTA/QField) uses restrictive non-commercial (CC-BY-NC) data in commercial tiers. | High | Low | Enforce machine-readable licence checking in layer registration schema (`ADR-0029`). | Disable layer automatically if licence is non-commercial and workspace is paid commercial. |
| **R-GEO-05** | **Bundle Size** | CesiumJS WebGL bundle increases frontend initial load time by > 5MB. | High | High | Implement strict dynamic route-level code splitting (`React.lazy()`) in `CesiumTwinPage.tsx`. | Do not import CesiumJS in core 2D map bundle (`MapPage.tsx`). |
| **R-GEO-06** | **Data Integrity** | Outdated NASA FIRMS fire detection coordinates trigger false emergency alarms for property buyers. | Medium | Medium | Display clear timestamps, sensor confidence ratings (0-100%), and the disclaimer `Advisory Open Satellite Observation`. | Exclude fire detections older than 72 hours from active risk score calculation. |
| **R-GEO-07** | **Vendor Lock-In** | Commercial GIS SaaS changes pricing or API format unexpectedly. | Medium | Low | Enforce strict adapter boundary (`ADR-0029`); CapeWise only consumes standard OGC WMS/XYZ streams. | Switch tile endpoint to alternative self-hosted Martin or GeoServer instance. |
