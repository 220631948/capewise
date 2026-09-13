# CapeWise Urban Property Intelligence — Antigravity Handover & Architecture Document (`HANDOVER.md`)

This document provides a comprehensive system architecture, infrastructure state, and operational handover report for AI Agents and software engineers taking over the **CapeWise GIS** platform in **Antigravity**.

---

## 1. Executive Summary & Platform Identity

**CapeWise** is a multi-tenant enterprise Urban Property Intelligence and GIS analysis application designed for the **City of Cape Town (CoCT)** municipal region in South Africa.

* **Target Region**: City of Cape Town Metropolitan Municipality (Western Cape, South Africa).
* **Core Value proposition**: High-precision parcel boundary inspection, statutory municipal valuation calculations, 3D spatial terrain visualization, Street View panoramic property media carousels, automated PDF reporting, and Gemini AI property analysis.
* **Applet ID**: `43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`
* **GCP / Firebase Project ID**: `studio-77615614-4629c`

---

## 2. Infrastructure & Persistent Storage Integration

### 2.1 Firebase & Firestore Provisioning
The application is provisioned with a dedicated Firebase Enterprise Firestore instance and Firebase Authentication:

* **Firebase Project ID**: `studio-77615614-4629c`
* **Firestore Database ID**: `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`
* **Firestore Region**: `us-west2`
* **Configuration File**: `/firebase-applet-config.json`
* **Security Rules**: `/firestore.rules` (deployed)
* **Blueprint Schema**: `/firebase-blueprint.json`

#### Firebase Config File (`firebase-applet-config.json`)
```json
{
  "projectId": "studio-77615614-4629c",
  "appId": "1:1087164919953:web:4bcfa6a725f382638f0f30",
  "apiKey": "[SECURE_FIREBASE_API_KEY_ENV]",
  "authDomain": "studio-77615614-4629c.firebaseapp.com",
  "firestoreDatabaseId": "ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570",
  "storageBucket": "studio-77615614-4629c.firebasestorage.app",
  "messagingSenderId": "1087164919953"
}
```

#### Safe Firestore Client Wrapper (`/src/lib/firebase.ts`)
To prevent runtime breaks or offline exceptions, all Firestore operations use the `SafeFirestore` wrapper and fallback mechanism (`/src/utils/firestoreDiagnostics.ts` & `preferencesIndexedDB.ts`), storing user preferences, map states, and property annotations seamlessly.

### 2.2 Cloud SQL Provisioning Status
* **Status**: Evaluated during system init. Returned `NO_VALID_PROJECT` eligibility status due to active billing constraints.
* **Architecture Directive**: Per project protocol, the system seamlessly pivoted to full Firestore persistent storage. If a relational PostgreSQL instance is later attached in Antigravity, refer to `/skills/system_skills/cloudsql-setup/SKILL.md` for Drizzle ORM migration patterns.

---

## 3. Spatial Data Invariants & Map Stack

### 3.1 Spatial Projection Mandates (EPSG)
To guarantee coordinate consistency across Google Maps API, MapLibre GL, and Turf.js spatial calculation engines:

1. **EPSG:4326 (WGS84)**:
   * Mandatory storage format for all database records, GeoJSON payloads, API endpoints, and Turf.js spatial buffers: `[longitude, latitude]`.
   * Null-Island Guardrail: Reject coordinates centering around `[0,0]`.
2. **EPSG:3857 (Spherical Mercator)**:
   * Viewport rendering target for vector tiles, raster basemaps, and canvas overlays.

### 3.2 Dual Map Engine Architecture
* **Vector Engine**: MapLibre GL handles high-performance parcel boundaries, zone shading, buffer rings, and drawing annotations.
* **3D Photorealistic Tiles Engine**: Google Maps JavaScript API 3D Tiles (`<gmp-map-3d>`) rendering high-fidelity aerial/building views.
* **3D Orientation HUD**: `MapCompass.tsx` overlay tracking real-time pitch and bearing with single-click Reset-North alignment.

---

## 4. City of Cape Town (CoCT) Municipal Valuation Engine

Property rates and service charges are calculated using official City of Cape Town statutory sliding-scale frameworks (`/src/utils/capeTownMunicipalSearch.ts`):

$$\text{Taxable Valuation} = \max(0, \text{Municipal Valuation} - \text{Statutory Exemption (R300,000)})$$

$$\text{Monthly Property Rates (ZAR)} = \frac{\text{Taxable Valuation} \times \text{Tariff Rate Factor}}{12}$$

**Note:** The factors below are the CoCT FY2025 set. `coctFY2025()` in
`src/services/SpatialComputationService.ts` is the single canonical entry point
(AGENTS.md §5 P0 TRUST rule) — never hardcode these values in UI, export, or
service wrappers; delegate to `coctFY2025()`.

### Tariff Rate Factors & Overhead Overlays
| Category | Tariff Factor | Base Rebate | Fixed Overhead Services |
| :--- | :--- | :--- | :--- |
| **Residential (`SR1`, `SR2`, `GR1-6`)** | `0.0063` (0.63%) | First R300,000 exempt | Water: R185, Elec: R245, Refuse: R175 |
| **Business / Commercial (`GB1-7`, `MU1-3`)** | `0.0126` (1.26%) | R0 exempt | Water: R320, Elec: R480, Refuse: R350 |
| **Industrial (`GI1-2`)** | `0.0150` (1.50%) | R0 exempt | Water: R450, Elec: R650, Refuse: R450 |

---

## 5. Generative AI Architecture (Gemini `@google/genai`)

All AI calls are proxied through server-side endpoints in `server.ts` to keep credentials secure and prevent client-side exposure.

### 5.1 Active Models & Tiers
1. **`gemini-2.5-flash`**: Real-time property address geocoding, metadata tokenization, and rapid spatial walkability commentary.
2. **`gemini-2.5-pro`**: In-depth municipal valuation auditing, comparative market analyses (CMA), and zoning conflict detection.
3. **`gemini-3.1-pro-preview`** (High Thinking Mode): Used for complex urban multi-parcel spatial feasibility queries and statutory density optimization with `thinkingLevel: ThinkingLevel.HIGH`.

### 5.2 Server Route Proxies (`server.ts`)
* `POST /api/gemini/analyze`: General parcel intelligence.
* `POST /api/gemini/zoning`: Detailed zoning compliance audit.
* `POST /api/gemini/comparables`: Automated comparative market sales estimation.
* `GET /api/streetview/static`: Proxies Google Street View Static API with heading, pitch, and FOV controls.
* `POST /api/places/nearbySearch`: Google Places (New) Nearby Search proxy with strict field masks, allowlisted radius {800, 1500, 3000}m, tenant-safe 30-day Firestore caching, and CBD fixture mode.
* `GET /api/places/details/:placeId`: Google Places (New) Place Details proxy with strict field masks and tenant caching.

---

## 6. Key Components Directory

| Path | Primary Responsibility |
| :--- | :--- |
| `src/components/map/FeaturePopup.tsx` | Interactive parcel popover featuring multi-angle Street View photo carousel (Front, East, South, West) & smart map collision detection. |
| `src/components/map/MapController.tsx` | Main map canvas hosting MapLibre GL, layer toggles, buffer analysis tools, and 3D terrain switches. |
| `src/components/map/MapCompass.tsx` | Real-time spatial orientation HUD tracking bearing and pitch with North-reset. |
| `src/components/map/StreetViewModal.tsx` | Fullscreen interactive Google Street View panorama viewer with POV angle adjustments. |
| `src/components/neighborhood/NeighborhoodProfile.tsx` | Neighborhood profile & amenity intelligence panel in RightDetailDrawer (`amenities` tab) with explicit trigger and radius selector. |
| `src/components/neighborhood/AccessibilitySummary.tsx` | Non-composite proximity indicators, explicit unconfigured route notice, and transit reality caveats. |
| `src/components/neighborhood/NeighborhoodMapLayers.tsx` | MapLibre GL overlay rendering category-colored amenity circles and radius buffer polygon. |
| `src/services/neighborhoodProfile.ts` | Domain proximity calculation, Turf geodesic straight-line distances, and dual-tier evidence compilation. |
| `src/agent-core/tools/neighborhoodProfile.ts` | Autonomous agent tool `neighborhood_profile` registered in agent-core registry. |
| `src/components/report/PropertyPDFReport.tsx` | Formal printable property report template conforming to CoCT municipal standards. |
| `src/utils/pdfGenerator.ts` | Automated client-side PDF document compiler and downloader using `html2pdf.js` / `react-to-print`. |
| `src/utils/capeTownMunicipalSearch.ts` | Comprehensive search index and tariff valuation engine for CoCT suburbs and Erf records. |
| `src/types/spatial.ts` | Domain TypeScript interfaces governing geometries, user preferences, and valuation models. |
| `src/types/neighborhood.ts` | TypeScript domain contracts for PlaceRecord, CategorySummary, and NeighborhoodProfileResult. |

---

## 7. Verification & Build Commands

Before deploying or expanding in Antigravity, verify build and lint status:

```bash
# 1. Verify linting & type checks
npx eslint "src/"

# 2. Compile full production bundle
npm run build

# 3. Test backend entry point
npm run start
```

---

## 8. Handover Recommendations for Antigravity Agents

When continuing development in Antigravity:
1. **User Auth UI**: Integrate `signInWithPopup` using `src/lib/firebase.ts` to allow standard users to save custom layer views and property bookmarks to Firestore.
2. **Spatial Export**: Expand `geoExport.ts` to support offline Shapefile (`.shp`) and DXF CAD exports for South African land surveyors.
3. **GCP Cloud SQL**: If upgrading to a dedicated GCP project with active billing, execute the Drizzle ORM setup defined in `drizzle.config.ts`.
