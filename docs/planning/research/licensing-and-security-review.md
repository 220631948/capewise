<!--
FILE: docs/planning/research/licensing-and-security-review.md
PURPOSE: Security, privacy, POPIA compliance, and open-source licensing review
         governing GEOINT, OSINT, and spatial analytics integration in CapeWise.
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created POPIA, licensing boundary, and surveillance exclusion analysis.
-->

# Licensing, Privacy & Security Governance Review

This document establishes the mandatory legal, privacy, and architectural security boundaries for ingesting open-source tools, Earth Observation data, and municipal datasets into CapeWise.

---

## 1. South African Legal & Privacy Framework (POPIA)

The **Protection of Personal Information Act 4 of 2013 (POPIA)** governs the collection, processing, and storage of personal information in South Africa.

### 1.1 Cadastral & Property Data Boundaries
- **Public Domain Cadastre:** Cadastral boundaries, SG numbers, erf numbers, zoning designations, and municipal valuation rolls published by the City of Cape Town under Section 49 of the Local Government: Municipal Property Rates Act (MPRA) are public statutory records.
- **Personal Information Boundary:** Individual property owner names, identity numbers, phone numbers, email addresses, and title deed bond amounts constitute **Personal Information** under POPIA.
- **CapeWise Guardrail:** CapeWise does **NOT** ingest, store, or index individual natural person identity numbers or contact numbers from deed registries without explicit user consent. Property lookups operate strictly on geographic, cadastral (`SG26`), or erf identifiers.

### 1.2 Mandatory PII Scrubbing Protocol (`AGENTS.md` §6)
Before any spatial feature payload, municipal objection text, or parcel record is submitted to an external Large Language Model (e.g., Gemini API proxy), it **MUST** pass through `scrubParcelData()` (`src/services/geminiService.ts`).
- Owner names, street house numbers, and contact details are redacted and replaced with synthetic spatial tokens.
- Spatial geometries and planning zoning codes are preserved for advisory analysis.

---

## 2. Surveillance & Military Intelligence Exclusion Boundary

While CapeWise evaluates open-source intelligence (OSINT) and GEOINT architectures (such as God's Eye View and OSIRIS), the platform **STRICTLY EXCLUDES** the following capabilities:

| Excluded Capability | Reason for Prohibition | Enforced Architecture Policy |
|---|---|---|
| **Individual Person Tracking / Facial Recognition** | Severe POPIA violation; out of scope for property intelligence. | Zero biometric or personal identification modules permitted in the codebase. |
| **Live Vehicle License Plate Recognition (ALPR)** | Unlawful mass surveillance without statutory law enforcement warrant. | Prohibited from ingestion into CapeWise pipelines. |
| **Private Wi-Fi / Cell Tower Triangulation** | Infringes on constitutional privacy rights (Section 14 of the Constitution). | Only public municipal infrastructure networks (feeder substations, water mains) may be mapped. |
| **Unattributed Social Media Doxxing Feeds** | Low data provenance and high defamation / legal liability. | Only verified public news channels and official municipal press alerts are ingested. |

---

## 3. Open-Source License Compatibility Matrix

CapeWise is a commercial multi-tenant SaaS application. All third-party libraries and tools must comply with license boundary isolation:

```
┌────────────────────────────────────────────────────────────────────────┐
│                        PERMISSIBLE IN CLIENT BUNDLE                     │
│  MIT (MapLibre, React, Drizzle) | BSD-3-Clause (PMTiles) | Apache-2.0   │
└────────────────────────────────────────────────────────────────────────┘
                                    │
                         API Network / HTTP Boundary
                                    │
┌────────────────────────────────────────────────────────────────────────┐
│                 PERMISSIBLE IN ISOLATED SERVICES / BACKEND              │
│  GPL-2.0 / 3.0 (PostGIS, pgRouting, QGIS/QField Server)                │
│  * Server-side database and standalone CLI tools that do not contaminate│
│    client-side proprietary application code over network boundaries.    │
└────────────────────────────────────────────────────────────────────────┘
                                    │
┌────────────────────────────────────────────────────────────────────────┐
│                            STRICTLY PROHIBITED                          │
│  AGPL-3.0 (Affero GPL) in any directly linked core API service          │
│  Commercial / CC-BY-NC (Non-Commercial) datasets in paid tiers          │
└────────────────────────────────────────────────────────────────────────┘
```

### License Guidelines
1. **Frontend Bundle (`src/`):** Must strictly contain **MIT, BSD, Apache 2.0, or ISC** packages. Never include GPL-licensed code in the client web bundle.
2. **Database & Standalone Engines:** PostGIS (`GPL-2.0`) and pgRouting (`GPL-2.0+`) are executed server-side within PostgreSQL. Network interaction over SQL/REST does not trigger copyleft propagation to CapeWise source code.
3. **Data Attribution:** All MapLibre layers rendering City of Cape Town Open Data, Copernicus Sentinel imagery, or OpenStreetMap MUST display clear attribution in the map viewport footer.
