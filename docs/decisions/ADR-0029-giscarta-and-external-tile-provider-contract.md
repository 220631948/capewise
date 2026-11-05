<!--
FILE: docs/decisions/ADR-0029-giscarta-and-external-tile-provider-contract.md
PURPOSE: Records architectural decision and security boundary for integrating GISCARTA
         and third-party Web GIS layer providers as external tile bridges.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created as Proposed ADR in top-level docs/decisions sequence.
-->

# ADR-0029 — GISCARTA & External Tile Provider Boundary Contract

**Status:** Accepted (2026-11-04) — dated owner acceptance recorded for PBI-051 intake. Binding for the PBI-051 implementation.  
**Supersedes:** none.  
**Related:** `ADR-001` (identity and tenancy, Approved), `ADR-0024` (GIS provenance, Proposed), `ADR-0028` (cloud-native tiling, Accepted).

> Citing this ADR does not approve it. `docs/DOCUMENTATION_MAP.md` §4 requires full-path citation.

---

## 1. Context

Urban planning and environmental consulting teams working on CapeWise frequently prepare complex, bespoke spatial overlays in desktop GIS tools (QGIS / ArcGIS) and seek to share them with client project workspaces. GISCARTA (https://giscarta.com) offers cloud map publishing via a native QGIS plugin.

However, integrating a third-party commercial GIS SaaS into CapeWise introduces key architectural questions:
1. **Data Sovereignty & POPIA:** Customer property searches, valuations, and private workspace dossiers must never leak to third-party cloud platforms.
2. **System Availability & Vendor Lock-In:** Core property due diligence and statutory rates calculations must remain 100% operational even if external GIS services experience downtime.

---

## 2. Decision

### D1 — Hybrid External Tile Gateway Pattern
- CapeWise interfaces with GISCARTA exclusively as an **External Tile Provider (Read-Only WMS / XYZ / Vector Tile Stream)**.
- CapeWise does NOT replace its core PostGIS database, Drizzle ORM schemas, or Express API routes with GISCARTA backend services.

### D2 — Strict Security & Zero-PII Boundary
- External tile requests are authenticated via short-lived or scoped tenant API tokens passed in tile query strings.
- **Zero PII Transmission:** No user identification, email addresses, property financial valuations, or customer ownership data are transmitted to GISCARTA.

### D3 — Client-Side Fallback Resilience
- External GIS layers rendered in MapLibre GL are wrapped with error-handling listeners:
  ```typescript
  map.on('error', (e) => {
    if (e.sourceId?.startsWith('external-giscarta-')) {
      console.warn(`[GIS Layer Warning] External tile provider unreachable: ${e.sourceId}`);
      // Gracefully disable overlay without affecting core cadastre
    }
  });
  ```

---

## 3. Consequences

### Positive
- Allows GIS analysts to publish QGIS layers to CapeWise in minutes.
- Absolute preservation of CapeWise data sovereignty, POPIA compliance, and tenant isolation.
- Zero platform lock-in; external tile sources can be swapped or disabled at any time.

### Negative
- Dependent on external provider network uptime for those specific third-party overlay layers.

---

## 4. Acceptance Conditions
This ADR becomes binding upon owner approval and verification of:
1. Tile provider configuration schema supporting WMS/XYZ/Vector tiles with scoped tokens.
2. Verified error-fallback test confirming core map functionality persists when external tile servers fail.
