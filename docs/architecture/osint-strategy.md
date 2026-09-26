<!--
 * ============================================================
 * FILE: docs/architecture/osint-strategy.md
 * PURPOSE:
 *   Defines the lawful Open Source Intelligence (OSINT) strategy for
 *   CapeWise, focusing on public records, spatial boundaries, provenance,
 *   licensing, and strict POPIA compliance.
 *
 * RESPONSIBILITIES:
 *   - Map legitimate public geospatial intelligence sources in South Africa
 *   - Enforce POPIA privacy boundaries (strip owner names, IDs, phones)
 *   - Document licensing compliance (ODbL for OSM, CoCT Open Data terms)
 *   - Specify egress domain allowlisting and SSRF protections
 *
 * ARCHITECTURE ROLE:
 *   Legal, ethical, and architectural guide for public data collection.
 *
 * KEY ELEMENTS:
 *   - Lawful public data sources (CoCT ODP, WCG, Deeds Office public roll, OSM)
 *   - POPIA PII redaction pipeline (geminiService.scrubParcelData)
 *   - Citation and attribution rules
 *
 * DEPENDENCIES:
 *   - server.ts (/api/proxy), src/services/geminiService.ts
 *
 * DATA FLOW:
 *   Input: Public municipal endpoints and OpenStreetMap servers
 *   Output: Anonymized, provenance-tracked geospatial intelligence
 *
 * CHANGE NOTES:
 *   - 2026-09-07: Added explicit POPIA compliance protocols under D7.
 *
 * AI AGENT NOTES:
 *   - Never scrape or ingest private personal information.
 * ============================================================
 -->

# CapeWise OSINT Strategy (Lawful Public-Source Intelligence)

## 1. Guiding Principle
CapeWise defines OSINT strictly as: **"Lawful public-source intelligence with verifiable provenance."**
The platform never uses stolen, private, leaked, or credentialed personal data.

## 2. Authorized Public Geospatial Sources
- **Municipal Cadastre & Zoning**: City of Cape Town Open Data Portal (ArcGIS REST FeatureServers). Statutory public records under the Municipal Property Rates Act.
- **Provincial Environmental & Land Cover**: Western Cape Government GIS portal (biodiversity, wetlands, fire scars).
- **Urban POIs & Infrastructure**: OpenStreetMap via Overpass API and Nominatim geocoder (attributed under ODbL).
- **Street-Level Imagery & Validation**: Google Places API and Google Street View static imagery.
- **Satellite Earth Observation**: Public Sentinel-2 and Landsat-9 imagery via open STAC catalogs.

## 3. Privacy & POPIA Compliance Mandate
- Statutory valuation rolls publish property valuations and ERF numbers, which are public municipal records.
- Owner personal names, identity numbers, and contact information are **strictly scrubbed** (`geminiService.scrubParcelData`) before any LLM processing or multi-tenant caching.
- Egress proxy (`server.ts`) sends only geometric bounding boxes and ERF numbers to external APIs.
