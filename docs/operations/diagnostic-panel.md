<!--
FILE: docs/operations/diagnostic-panel.md
PURPOSE: Operations or runbook document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Real-Time Spatial Diagnostics & Health Checker Panel

## 1. Overview
The **Spatial Diagnostics Overlay** is an elite map-overlay and debugging system implemented directly inside the client workspace interface. It provides real-time transparency into client state matrices, spatial coordinate systems (EPSG conversions), API latencies, and service connection flags. This ensures engineers and advanced urban analysts can monitor system health without opening browser developer tools.

---

## 2. UI Layout Design

The overlay is situated as a dark floating panel on the map interface. It uses a high-contrast monospaced layout aligned to the **Analyst Neutral** theme, detailed below:

```text
+-----------------------------------------------------------+
| [X] Spatial Diagnostics Overlay                           |
+---------------------+---------------------+---------------+
|  Performance (Perf) |   Identity & DB     |   Services    |
+---------------------+---------------------+---------------+
|                                                           |
| REAL-TIME SERVICE DIAGNOSTICS             [Refresh Icon]  |
| -----------------------------                             |
|                                                           |
| [DB Icon] Firebase Connection                 [Healthy]   |
|           Direct cache & Auth token latency: 15ms         |
|                                                           |
| [Map Icon] Google Maps JS API                 [Healthy]   |
|            Places Autocomplete and static tiles: OK       |
|                                                           |
| [Term Icon] Algolia Property Index            [Degraded]  |
|             Search network sync delay active              |
|                                                           |
| --------------------------------------------------------- |
| [Shield] Real-time telemetry queries check direct API     |
|          responsiveness and cache sync status.            |
|                                                           |
+-----------------------------------------------------------+
```

### Aesthetic & Docking Specifications
*   **Typography:** JetBrains Mono for numbers, coordinates, and latency indicators. Inter for descriptions.
*   **Color Accents:** Emerald Green (`#34d399`) for healthy status, Amber/Gold (`#fbbf24`) for warning/degraded, Cyan (`#22d3ee`) for active processing, and Rose/Crimson (`#f87171`) for disconnected/fault states.
*   **Transparency & Theme:** High-contrast dark backdrop (`bg-surface-950/95 border-surface-800 backdrop-blur-md`).
*   **Docking & Layout Invariants:** Positioned at `bottom-1.5 left-4 z-20` directly beside `RecentActivityPanel` (`bottom-1.5 left-[216px]`). MapLibre `ScaleControl` is styled with `.maplibregl-ctrl-bottom-left { margin-bottom: 30px !important; margin-left: 12px !important; }` to maintain strict 0-collision visual clearance.
*   **Exclusive HUD Coordination:** Listens for and respects `capewise:hud:exclusive-expand` custom DOM events to prevent multi-panel occlusion.

---

## 3. HealthChecker Logic & Service Connectors

To evaluate system health without inducing unnecessary network loads or cost, we implement lightweight, specialized validation routines for each integrated partner.

```mermaid
flowchart TD
    A[Trigger health check] --> B{Service?}
    B -->|Firebase| C[Write a temporary field with timestamp to '/diagnostics_ping' path]
    B -->|Google Maps| D[Validate 'window.google.maps' reference and run basic geocode]
    B -->|Algolia| E[Trigger lightweight index seek for default value with 500ms timeout]
    C --> F[Calculate round-trip latency & return status]
    D --> F
    E --> F
```

### A. Firebase Connection Health Checks
Rather than a simple passive check, the Firebase health validator performs a quick read/write cycle:
1.  **Write Check:** Writes a lightweight timestamp payload to `/users/{uid}/diagnostics/ping` inside the database.
2.  **Read Check:** Instantly reads back that document value.
3.  **Latency Tracking:** Measures execution time using high-precision performance monitors:
    ```typescript
    const startTime = performance.now();
    await updateDoc(docRef, { ping: serverTimestamp() });
    const latency = performance.now() - startTime;
    ```
4.  **Security Failures:** If a `403 Permission Denied` occurs during this run, it immediately changes the state to `degraded` or `unauthorized`, verifying firestore path scoping works correctly.

### B. Google Maps JS API Health Checks
Checks that map tile layers can render and geocoding operations can execute:
1.  **Object Verification:** Verifies the global `window.google` and `window.google.maps` modules are fully loaded into memory.
2.  **Geocoding Loop:** Executes a fast mock geocoding search for "Cape Town Civic Centre" to confirm billing limits or token flags have not expired.
3.  **Result Mapping:** If geocoding fails or the script is missing, sets status to `error`, pointing out that address-autocompletes will fail.

### C. Algolia Search Engine Health Checks
Validates that our fast-search indices for property records are actively querying:
1.  **Client Connection:** Asserts that the Algolia client can establish a clean connection.
2.  **Query Verification:** Executes an empty search query (`index.search('', { hitsPerPage: 1 })`).
3.  **Response Profiling:** If the query takes more than 1500ms to return, marks the index search status as `degraded` due to slow network conditions.

---

## 4. Implementation Path for 'HealthChecker' Component

The telemetry aggregation state resides inside the standard React tree inside `/src/components/map/SpatialDiagnosticsOverlay.tsx`:

1.  **Define Status Types:**
    ```typescript
    export type DiagnosticStatus = 'checking' | 'healthy' | 'degraded' | 'error';
    
    export interface ServiceHealthState {
      status: DiagnosticStatus;
      message: string;
      latency: number;
    }
    ```
2.  **Mount Hook States:** Wrap health routines inside a centralized function `checkServicesHealth()` triggered automatically on mount, and manually via the Refresh (`RefreshCw`) button.
3.  **Coordinate with RLS Context:** During Firebase Health checks, verify that the logged-in user context matches the targeted `/users/{uid}` database path.

---

## 5. Next Actions

1.  **Refine Latency Benchmarking:** Ensure that the results of the latency checks are kept in local component states to evaluate network stability over long map sessions.
2.  **Integrate Alert Flags:** Hook up system alerts on the outer sidebar if critical GIS APIs (like FastAPI or Google Maps) return `error` states, prompting the analyst with immediate visual troubleshoot guidelines.
