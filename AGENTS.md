# CapeWise Urban Property Intelligence — AI Agent Handbook (`AGENTS.md`)

This handbook serves as the structural contract and persistent system memory for AI Agents operating on the CapeWise GIS platform. It governs software design, spatial data boundaries, database structures, and analytical schemas.

---

## 1. System Vision & Purpose

CapeWise is a multi-tenant enterprise Urban Property Intelligence and GIS analysis application focused on the City of Cape Town (CoCT), South Africa. It integrates statutory municipal valuation rolls, real-time spatial buffer computation, zoning registries, and advanced comparable sales models.

---

## 2. Spatial Data Interchange & Projection Mandates

To ensure maximum precision and mathematical consistency across API boundaries, external geo-services, and client rendering viewports, all code must respect the following **EPSG Spatial Invariants**:

*   **Primary Interchange & Database Boundary (EPSG:4326):**
    *   All coordinates stored in Firestore database collections, passed through JSON endpoints, proxy servers, or computed offline using Turf.js **MUST** be expressed as standard WGS84 coordinates: `[longitude, latitude]`.
    *   *Null-Island Guardrails:* Reject any spatial buffer or analytic calculation centering precisely around `[0,0]`. Throw structured exceptions explaining geographic threshold failure.
    *   *Range Boundaries:* Verify that longitude conforms to `[-180, 180]` and latitude conforms to `[-90, 90]`.
*   **Visual Viewport Render Boundary (EPSG:3857):**
    *   MapLibre GL and base canvas rendering elements utilize Spherical Mercator projections natively. All GeoJSON features fed into interactive vector or raster sources are reprojected on-the-fly.
    *   *Basemap Layering Order:* Avoid relative layer index positioning (`beforeId` overlays) during rapid tile state resets to prevent visual canvas flickering or breaking. Mount raster tiles underneath vector overlay definitions.
*   **Topology Integrity Checks:**
    *   Before updating parcel geometries, run spatial validation suites to detect crossing boundary lines, self-intersecting polygon rings, or orphan vertices.

---

## 3. Security, Role Mapping & Tenancy Boundaries

A strict three-tiered access model governs CapeWise GIS. Profiles are stored in the `/users/` Firestore collection:

| Custom Claim Role | Description | Tenancy Constraints |
| :--- | :--- | :--- |
| **`super_admin`** | Platform administrator | Domain-global access. Can view/operate on any tenant organization or workspace. |
| **`tenant_admin`** | Dedicated organization lead | Confined to their respective `tenantId` container. Controls memberships, billing preferences, and custom imported maps. |
| **`standard_user`** | General analyst profile | Locked to their `tenantId`. Can create drawings, workspace views, annotations, and run spatial buffers within designated active projects. |

*   **Database Invariant:** Users are forbidden from write-escalation of their own roles. In Firestore security rules, verify `request.resource.data.role == resource.data.role` unless the writer possesses `super_admin` credentials.

---

## 4. User Preference & Map State Persistence

To provide full cross-device state preservation, MapView settings are persistently synchronized under the Firestore `userPreferences/{uid}` path:

*   **State Matrix:** The document schema must store the following properties continuously:
    *   `viewState`: `{ latitude: number, longitude: number, zoom: number, pitch?: number, bearing?: number }`
    *   `mapTheme`: `string` (e.g., `'analyst-neutral'`, `'dark-intelligence'`)
    *   `baseMap`: `string` (e.g., `'satellite'`, `'roadmap'`, `'hybrid'`)
    *   `defaultViews`: `string[]` (active layer identifier strings)
    *   `opacities`: `Record<string, number>` (per-layer sliding transparency values)
*   **Performance Guard:** Debounce viewport state updates locally by at least `2000ms` before pushing adjustments to Firestore to prevent network degradation or connection-loop cascades.

---

## 5. Municipal Valuation Tiers & Rate Formulas (CoCT Statutory Calculations)

Calculations regarding municipal property taxes, utilities, and services must align with the official City of Cape Town sliding-tier frameworks:

```typescript
export interface MunicipalValuationBand {
  id: string;
  name: string;
  minValZar: number;
  maxValZar: number;
  tier: string;
  residentialRateFactor: number;  // Tariff factor as decimal percentage (e.g., 0.0063)
  commercialRateFactor: number;   // Business tariff factor as decimal percentage (e.g., 0.0126)
  rebatePercent: number;          // Standard percentage discount for registered exemptions or pensioners
  fixedWaterTariffZar: number;    // Basic access rate ZAR
  fixedElectricityServiceZar: number; // Access service grid charge ZAR
  fixedRefuseChargeZar: number;   // Garbage retrieval service base index ZAR
  description: string;
}
```

*   **Calculation Logic:**
    1.  Determine zoning type from property properties. If the code matches commercial (`GB1`, `MU`, `SR2-Commercial` etc.), apply `commercialRateFactor`. Otherwise, default to `residentialRateFactor`.
    2.  Check for default rebates or minimum valuation exclusions (e.g., statutory deduction of first R300,000 for residential properties).
    3.  Compute `monthlyPropertyRatesZar = (taxableValuation * rateFactor) / 12`.
    4.  Aggregate fixed service overheads to compile the `totalMonthlyUtilityEstimateZar`.

---

## 6. Code Craftsmanship & Quality Standards

*   **Zero Unused Imports:** Always run `npx eslint --quiet "src/"` prior to final builds. Unused or stray imports are treated as compilation failures.
*   **Modular Types:** Shared domain interfaces, contracts, and enums reside under `src/types/spatial.ts`. Do not duplicate definitions inside component declarations.
*   **No Raw Native Alerts:** Standardize warning feedback on the UI using tailwind-styled toast triggers or visual fallback cards (`AlertTriangle`).

## 7. Technical Debt & Quality Standards

*   **Linting Warnings**: The project maintains a significant number of `@typescript-eslint/no-explicit-any` warnings, primarily within spatial service utilities (`SpatialComputationService`, `SpatialAnalysisBus`). These are documented for resolution in upcoming sprints.

---

## 8. Provisioned Cloud Services & Antigravity Handover

*   **Firebase Project**: `studio-77615614-4629c`
*   **Firestore Database ID**: `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`
*   **Firestore Region**: `us-west2`
*   **Full Handover Guide**: See `HANDOVER.md` in root for detailed component lists, spatial invariants, CoCT tax equations, Gemini proxy endpoints, and step-by-step Antigravity developer procedures.

---
