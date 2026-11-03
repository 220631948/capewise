<!--
FILE: docs/architecture/data-ingestion-and-provenance.md
PURPOSE: Data ingestion pipelines, lineage hashing, provenance metadata contracts,
         and fail-closed validation rules for spatial and intelligence datasets.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created data ingestion and provenance specification.
-->

# Data Ingestion, Lineage & Provenance Architecture

This document defines the data ingestion pipelines, validation schemas, cryptographic provenance hashing, and metadata standards for all geospatial datasets and open intelligence feeds integrated into CapeWise.

---

## 1. Provenance Metadata Contract

Every feature record, spatial boundary, municipal rate calculation, and intelligence event stored in CapeWise MUST implement the canonical `DataProvenance` contract:

```typescript
export interface DataProvenance {
  sourceId: string;             // Canonical source ID (e.g. "COCT_CADASTRE_2026_11")
  retrievedAt: string;          // ISO-8601 SAST timestamp of retrieval
  evidenceTier: 'Tier 0' | 'Tier 1' | 'Tier 2';
  publisher: string;            // Official publisher entity
  licenseType: string;          // Open Data, CC-BY-4.0, Statutory Public
  effectiveDate?: string;       // Statutory effective date (e.g. "2025-07-01" for GV2025)
  sourceHash: string;           // SHA-256 hash of raw input payload bytes
  transformationLog: string[];  // Ordered list of transformations applied
}
```

---

## 2. Ingestion Pipeline & Validation Gates

```mermaid
flowchart LR
    RawInput["Raw External Source (GeoJSON / Shapefile / WFS)"]
    --> NullIslandGuard{"Null-Island Centroid Check [0,0]?"}

    NullIslandGuard -- Yes --> Reject422["Reject with HTTP 422 INVALID_GEOMETRY"]
    NullIslandGuard -- No --> CRSCheck{"Coordinate System Check"}

    CRSCheck -- Needs Transform --> Proj["Reproject to EPSG:4326 (WGS84 [lng, lat])"]
    CRSCheck -- Already 4326 --> TopologyValidate{"Validate Topology (No Self-Intersections)"}
    Proj --> TopologyValidate

    TopologyValidate -- Invalid --> RepairOrReject["ST_MakeValid() or Reject"]
    TopologyValidate -- Valid --> PIIFilter["PII Redaction Engine (scrubParcelData)"]

    PIIFilter --> HashSign["Compute SHA-256 Provenance Hash"]
    HashSign --> PostGISWrite[("PostGIS / PMTiles Storage")]
```

### Ingestion Validation Invariants (`AGENTS.md` §3, §6, §9)
1. **Null-Island Centroid Rejection:** Centroids evaluating to `[0.0, 0.0]` are fatal input errors.
2. **Coordinate Clamping & Throw:** Latitude must remain strictly within `[-85.0511, +85.0511]`. Out-of-bounds coordinates throw errors rather than silently clipping.
3. **No Unbounded Loops:** Batch spatial lookups must use parameterized `IN (...)` arrays or spatial join indexes (`ST_DWithin` / `ST_Intersects`). Never execute per-feature query loops (strict NO N+1 rule).
4. **Lineage Hash Verification:** The SHA-256 digest of the ingested raw bytes is stored alongside the feature to enable cryptographic report sealing.
