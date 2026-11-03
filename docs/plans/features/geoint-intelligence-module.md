<!--
FILE: docs/plans/features/geoint-intelligence-module.md
PURPOSE: Feature specification and planning blueprint for Real-Time Urban Incident
         and Infrastructure Intelligence (FEAT-INTEL-001 / PBI-055).
LAST-VERIFIED: 2026-11-03
CHANGE NOTES:
  - 2026-11-03: Created feature specification for urban incident intelligence.
-->

# FEAT-INTEL-001 — Real-Time Urban Incident & Infrastructure Intelligence

**Status:** Planned  
**Parent Epic:** Urban Risk & Municipal Due Diligence  
**Target PBI:** `PBI-055`

---

## 1. Problem Statement & User Persona

Property buyers, commercial facility managers, and due diligence consultants need real-time situational awareness of municipal infrastructure status (water pipe bursts, electrical sub-transmission feeder trips, road closures, and municipal strike action) affecting specific Cape Town suburbs.

---

## 2. Ingestion & Spatial Clustering Pipeline

```mermaid
flowchart LR
    Feeds["Municipal RSS / Twitter Alerts / CoCT Service Notices"]
    --> Normalizer["Geo-Entity Extraction & Address Geocoding"]

    Normalizer --> SpatialAssign["Match to Nearest Suburb / Cadastral Erf"]
    SpatialAssign --> DecayEngine["Temporal Decay & Cluster Scoring"]

    DecayEngine --> PostGISStore[("PostGIS events Table")]
    PostGISStore --> SSEStream["Express SSE (/api/intelligence/events/stream)"]
    SSEStream --> ClientRail["MapLibre Intelligence Rail Component"]
```

---

## 3. Data Schema Contract

```typescript
export interface UrbanIncidentEvent {
  id: string;
  category: 'POWER_OUTAGE' | 'WATER_SANITATION' | 'TRANSPORT_ROAD' | 'CIVIL_PROTEST' | 'MUNICIPAL_NOTICE';
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  title: string;
  description: string;
  location: {
    lng: number;
    lat: number;
    suburb: string;
    subcouncil?: string;
  };
  reportedAt: string; // ISO-8601 SAST
  expiresAt: string;  // Temporal decay timestamp
  sourcePublisher: string;
  sourceUrl: string;
  provenance: 'Tier 1' | 'Tier 2';
}
```

---

## 4. Acceptance Criteria & Quality Gates
- **AC-1:** Express endpoint `GET /api/intelligence/events` returns active events within a bounding box, filtered by category and minimum severity.
- **AC-2:** Real-time updates push via Server-Sent Events (SSE) to the frontend intelligence rail with `< 2000ms` latency.
- **AC-3:** Events older than their `expiresAt` timestamp automatically decay and transition to historical archive status.
