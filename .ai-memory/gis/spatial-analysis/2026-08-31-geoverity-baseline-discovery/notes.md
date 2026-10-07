# Session Notes: GeoVerity / CapeWise Architecture & Diagnostic Audit

## Repository Observations (Verified Evidence)
1. **Frontend & Map Engine**:
   - MapLibre GL JS 5.24.0, `@deck.gl` 9.3.2, `@turf/turf` 7.3.5, `@vis.gl/react-google-maps` 1.8.3.
   - Tailwind CSS v4.1.14 with design tokens declared in `src/index.css`.
   - 32 sub-pages under `src/pages/app/` covering analytics, 3D simulation, parcel details, municipal areas, tenant admin, superadmin diagnostics, and project workspaces.
2. **Backend & Proxies**:
   - `server.ts` (Express 5.2.1) acts as fullstack API proxy, ArcGIS Hartebeesthoek94/EPSG:2048/2052 reprojection proxy, dynamic MVT vector tile generator via `geojson-vt`/`vt-pbf`, and server-side `@google/genai` gateway.
3. **Database Architecture**:
   - Dual-persistence architecture:
     a) Firestore (`studio-77615614-4629c` / `ai-studio-capetownurbanpro-43c07d7e-fcdf-4ab5-ac4d-7f5aa22d4570`) for user preferences, workspaces, annotations, drawings, and tenant metadata.
     b) Cloud SQL PostgreSQL (`urban-property-db`) managed via Drizzle ORM for structured relational data (users, property notes, field observations, leads).
4. **Security & RBAC**:
   - Three-tiered custom claim hierarchy (`super_admin`, `tenant_admin`, `standard_user`).
   - Rate limiting on impersonation and auth endpoints.
   - Strict security rules in `firestore.rules`.
5. **GIS & Mathematical Invariants**:
   - Storage/Interchange in standard WGS84 `[lng, lat]` (EPSG:4326).
   - Viewport rendering in EPSG:3857.
   - City of Cape Town statutory sliding tier valuation calculations across FY2024/2025/2026.
