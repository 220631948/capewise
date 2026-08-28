# Phase 1 — Dynamic Resource Discovery Artifact

- **Phase ID**: 1
- **Objective**: Inventory all available Antigravity skills, MCP tools, subagents, browser forensics, and test capabilities.
- **Timestamp**: 2026-08-27T13:49:00+02:00
- **Owner**: Principal QA Orchestrator

## 1. Connected MCP Tool Inventory

| MCP Server | Key Capabilities | Usage in QA Lifecycle |
| :--- | :--- | :--- |
| **`chrome-devtools`** | `lighthouse_audit`, `performance_start_trace`, `take_screenshot`, `evaluate_script`, `click`, `take_snapshot`, `list_console_messages`, `list_network_requests` | Primary browser forensics, Lighthouse 100 verification, DOM/CSS inspection |
| **`firebase-mcp-server`** | `auth_get_users`, `firestore_query_collection`, `firebase_validate_security_rules` | Firestore and Auth state validation |
| **`google-cloud-firestore`** | `list_documents`, `get_document`, `query_collection` | Direct document inspection |
| **`google-maps`** | `maps_geocode`, `maps_reverse_geocode`, `maps_search_places` | Geocoding and spatial reference verification |
| **`context7`** | `resolve-library-id`, `query-docs` | Up-to-date documentation lookup |
| **`sequential-thinking`** | `sequentialthinking` | Deep-tree reasoning and paradox resolution |
| **`sonarqube`** | `issues`, `quality_gates`, `metrics` | Code quality and vulnerability audits |

## 2. Dynamic Tool Fallback Map

- If `lighthouse_audit` requires specific page focus: Call `select_page` or `take_snapshot` before executing.
- If Carto API returns 401: Fallback gracefully to MapLibre / OpenStreetMap / ArcGIS raster tiles as designed in `src/pages/app/MapPage.tsx`.

## 3. Phase 1 Gate Check

- [x] Actual connected MCP tools verified
- [x] Primary browser forensics tool (`chrome-devtools`) selected
- [x] Fallback mechanisms documented

**Gate Result**: `PASS` → Transitioning to **Phase 2: Repository + Routing Discovery**.
