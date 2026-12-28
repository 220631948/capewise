<!--
FILE: docs/GIS_DATA_GOVERNANCE.md
PURPOSE: Supplied CapeWise v0.2 documentation; requirements/proposals remain distinct from current evidence.
LAST-VERIFIED: 2026-10-09 (repository source inspection; runtime limits recorded below)
CHANGE NOTES: 2026-10-09: reconciled supplied v0.2 with the preserved working tree; no feature implementation or Git history changes.
-->

# Geospatial Data Contracts, Sources and Governance

> **Edition:** 0.2 | **Status:** Proposed governance rules anchored to reported CapeWise GIS invariants. Exact datasets, CRS, provider licensing and PostGIS availability require current-code and provider-term validation. See [DATA_MODEL](DATA_MODEL.md), [REPORTING](REPORTING_AND_PROVENANCE.md) and [SECURITY](SECURITY.md).

## Truth model: source ≠ observation ≠ derived claim

For every user-facing property value, record enough information to answer: **who said this, about which parcel, when, under which version, by which method, and can we redistribute it?**

| Type | Example | Product wording | Obligations |
|---|---|---|---|
| Source fact | Official municipal record with identified record ID | “Municipal source record indicates…” | Provider, dataset, effective/retrieved date and link/attribution |
| Derived calculation | Rates estimate using verified inputs and tariff revision | “Calculated estimate based on…” | Calculation version, inputs, units and assumptions |
| User scenario | Hypothetical floor area or height | “Scenario, not an approval” | User input version and rule boundary; cannot override official data |
| Third-party interpretation | Property valuation/comparable model | “Model estimate / third-party estimate” | Source licensing, model/version and uncertainty |
| Unavailable/conflict | No official zoning or two mismatched feeds | “Unknown / conflicting evidence” | Explicit gap, source details and safe next action |

**Prohibition:** Missing statutory data does not become an invented fallback. A geometrically plausible result is not necessarily evidence-supported.

## Spatial coordinate contract

1. **Transport / API interchange:** GeoJSON geometry uses WGS 84 longitude/latitude coordinates, typically EPSG:4326, following format specifications. Record the CRS in internal metadata where relevant.
2. **Coordinate array invariant:** `[longitude, latitude]`. Cape Town sanity tests should catch sign inversion, axis swap, empty geometry and `(0,0)` Null-Island artifacts.
3. **Rendering:** MapLibre visually projects to its map coordinate system; do not interpret its visual tile coordinate space as the input computation CRS.
4. **Metric calculations:** Use a method suitable for requested distance/area and geography (geodesic calculation or validated local metric CRS); do not treat degrees as metres.
5. **Geometry hygiene:** Validate bounds, ring closure/shape, self-intersection behavior, area tolerance, multipart geometries, holes, precision and antimeridian considerations if product scope expands.
6. **Display units:** Use m, km, m², ha and round appropriately; preserve full internal precision where needed for reproducibility.
7. **Projection metadata:** Every imported local shapefile/GPKG source needs a known/validated CRS; never guess when the projection is missing.

### Geometry acceptance fixtures

| Fixture category | Expected assertion |
|---|---|
| Known Cape Town point | Longitude/latitude order and sign match verified fixture |
| Known polygon | Highlight overlays parcel, and area matches trusted reference tolerance |
| Inverted longitude | Location rejected or marked inconsistent; not silently relocated into ocean |
| Null Island | Invalid for a Cape Town parcel search; no source-backed parcel result |
| Missing CRS | Import blocked pending user/source confirmation |
| Nearby buffer | Radius expressed in metres; projected/geodesic buffer passes golden fixture |
| Source geometries disagree | Display mismatch with source/version, don't union blindly |

Do not hardcode a universal projected CRS for all future regions. A projection choice requires an ADR and test fixtures.

## Source provenance schema (PROPOSED)

```json
{
  "sourceId": "provider/dataset/record-id",
  "provider": "City of Cape Town or approved provider",
  "dataset": "official dataset name",
  "recordId": "opaque-record-reference",
  "dataLicenseId": "known-license-or-unknown",
  "attributionText": "source-required attribution",
  "retrievedAt": "ISO-8601 timestamp",
  "effectiveFrom": null,
  "effectiveTo": null,
  "sourceRevision": "known revision or null",
  "confidenceTier": "source-backed|derived|estimated|unavailable",
  "geometryCrs": "EPSG:4326",
  "redistributionAllowed": false,
  "usagePolicyVersion": "reviewed contract identifier"
}
```

All fields are conceptual; verify existing model definitions rather than introducing competing source metadata. `redistributionAllowed: false` is a fail-closed default for unknown rights, not a claim about any specific municipal licence.

## Data registry / ingestion requirements

The operational source register should be machine-readable or linked to owner-controlled configuration. Suggested fields:

`dataset_id | owner | source_url | api_endpoint | licence | attribution | personal_data_risk | refresh_interval | validity_method | schema_version | geometry_crs | effective_period | permitted_uses | permitted_exports | last_verified | operational_owner`.

### Ingestion pipeline (conceptual)

```mermaid
flowchart LR
  P[External provider] --> R[Fetch with audit metadata]
  R --> V[Schema + CRS + licensing validation]
  V -->|valid| C[Versioned cache / canonical storage]
  V -->|failure| Q[Quarantine + alert, no fabricated output]
  C --> A[Parcel evidence aggregation]
  A --> O[Display / analysis / authorized export]
```

Never silently overwrite a prior official effective date with a later fetch timestamp. The current owner of each entity across Firestore and PostgreSQL is unverified; [DATA_MODEL](DATA_MODEL.md) tracks the migration question.

## Statutory interpretation and history

- City DMS and MPBL revisions, including the current R1/R2 names where applicable, must be kept with rule effective dates and versioned explanation.
- Do not conflate one-off valuation roll periods with evergreen objection eligibility. A report should explain the current City process without promising that any objection window remains open.
- An automated report is advisory. A public authority’s Official Zoning Extract and statutory decisions remain external authority.
- Do not promote assumed flood/fire/crime risks as official findings without a relevant authoritative and licensed layer.

## Privacy, ownership and data rights

Distinguish public parcel geometry from identifiable owner/contact information, private customer overlays, licensed deeds/comparable data and inferred behavioral profiles. For each, record lawful basis, allowable purpose, visibility to different actors, retention, deletion and export rights. Consult privacy/legal review before exposing owners or redistributing third-party records commercially.

## Review checklist for new GIS source

- [ ] Provider URL and data licence confirmed as of a dated review.
- [ ] Spatial extent, record identifier, geometry CRS and units explicitly validated.
- [ ] Effective date and retrieval time both tracked when supplied.
- [ ] Missing and conflicting sources render an honest state.
- [ ] Attribution and export rights checked for public/private/paid outputs separately.
- [x] Provider outage, schema drift, stale data and invalid polygons covered by fixtures (`src/server/http/proxyCoordinator.test.ts`, `scripts/qa/verify-gis-upstream-schema.mjs`, `scripts/qa/verify-gis-upstream-schema.test.mjs`).
- [ ] Dataset owner, source refresh and retention policy identified.

## Repository reconciliation (2026-10-09)

This supplied document preserves requirements, contract proposals and reported baseline claims. Current evidence and limitations are in the [implementation matrix](audits/IMPLEMENTATION_VERIFICATION_MATRIX.md), [current audit](audits/CURRENT_STATE_AUDIT.md) and [reconciliation plan](plans/DOCUMENTATION_RECONCILIATION_PLAN.md). `CURRENT` in the imported body is not fresh runtime certification; use VERIFIED/PARTIAL/PLANNED/PROPOSED/SUPERSEDED/UNKNOWN for current maturity and separate workflow blockers. No features or ADR approvals were introduced by this documentation integration.
