Validation & Guardrails — CapeWise Urban Property Intelligence
=============================================================

Last validated: 2026-08-19 (deep-init run)

1. MANDATORY PRE-CODE CHECKS (run before every commit / PR)
-----------------------------------------------------------
  1.1  npm run lint
       → eslint src/ && tsc --noEmit
       → Must pass with zero unused-import warnings (treated as compilation failures per AGENTS.md §5)
       → If @typescript-eslint/no-explicit-any warnings appear, they are documented for upcoming sprint resolution
       → Located primarily in: SpatialComputationService, SpatialAnalysisBus

  1.2  Verify FILE: documentation headers
       → Every edited/created source file must carry a detailed FILE: block as first code comment (AGENTS.md §10)
       → Sections: PURPOSE, RESPONSIBILITIES, ARCHITECTURE ROLE, KEY ELEMENTS, DEPENDENCIES, DATA FLOW, CHANGE NOTES, AI AGENT NOTES
       → Skeleton must match exactly: * ============ borders, section names as specified
       → Prepend-only: never modify existing code as part of a doc-header change
       → Keep /// <reference>, // @ts-, shebang, "use strict"; at very top, insert header after
       → Never document: functions/lib/*.js, node_modules/, dist/
       → After edit: read first 12 lines; git diff -- <file> must show additions only (header additions/updates)

  1.3  EPSG coordinate invariant check
       → Verify all stored/transported coordinates are [lng, lat] format (WGS84 EPSG:4326)
       → Longitude ∈ [-180, 180], Latitude ∈ [-90, 90]
       → Reject any spatial buffer or analytic calculation centering on [0, 0] (null-island guardrail)
       → Before updating parcel geometries, run spatial validation suites for crossing boundaries, self-intersecting rings, orphan vertices
       → Use src/types/spatial.ts as single source of truth — do NOT duplicate types in component declarations

  1.4  Design token compliance
       → Use only: primary-*, surface-*, state-*, fynbos-green, fynbos-gold
       → Valid shades: 50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950
       → NO: white, black, slate-*, zinc-*, indigo-* (aliased to primary-*; do not use raw hex)
       → Surfaces: surface-* only — they flip automatically in dark mode
       → Status: state-success, state-warning, state-error, state-info
       → Focus-ring: CSS variables from :root / .dark

  1.5  Role-mapping guard (Firestore security)
       → Verify: request.resource.data.role == resource.data.role unless writer has super_admin credentials
       → Users forbidden from write-escalation of their own roles
       → Three-tier model: super_admin > tenant_admin > standard_user

  1.6  Debounce viewport state
       → MapView state updates must be debounced by >= 2000ms before pushing to Firestore path: userPreferences/{uid}
       → Properties stored: viewState, mapTheme, baseMap, defaultViews, opacities

2. KNOWN LINTING WARNINGS (documented, not blockers)
----------------------------------------------------
  - @typescript-eslint/no-explicit-any warnings are accepted in:
      • SpatialComputationService.ts
      • SpatialAnalysisBus.ts
    These are documented for resolution in upcoming sprints (AGENTS.md §7).

3. FIRESTORE SECURITY RULES PATTERNS
-------------------------------------
  - Users collection: uid-scoped, role-claims enforced
  - userPreferences/{uid}: viewState, mapTheme, baseMap, defaultViews, opacities
  - Tenant scoping: standard_user locked to their tenantId; tenant_admin controls memberships/billing
  - super_admin: domain-global access across any tenant/org/workspace

4. SPATIAL DATA QUALITY CHECKS
------------------------------
  - Before any Turf.js buffer/overlay calculation: verify coordinate format [lng, lat]
  - After any geometric transformation: run useSpatialValidation or equivalent
  - Reject parcels with self-intersecting rings or crossing boundary lines
  - Verify EPSG:4326 → EPSG:3857 reprojection is handled by MapLibre GL (not manually)

5. GEMINI API SAFETY CHECKS
---------------------------
  - Server-side only: process.env.GEMINI_API_KEY never exposed to client
  - All Gemini calls go through /api/gemini or /api/spatial-analyze Express endpoints
  - Quota exceeded (429) → user-facing message: "AI Quota Exceeded. Free tier limit: 20 requests/min. Please try again in 1 minute."
  - Model unavailable (503) → "The AI model is currently experiencing high demand. Please try again later."
  - No raw native alerts — use toast components (tailwind-styled)

6. BUILD & DEPLOYMENT VALIDATION
--------------------------------
  - After npm run build: verify dist/ contains server.cjs and assets
  - After npm run lint: no new ESLint errors; unused-import count = 0
  - TypeScript: npx tsc --noEmit must produce zero errors (skipLibCheck: true in tsconfig)
  - Clean dist before rebuild: npm run clean

7. RECENT CONTEXT / MODEL ALIASING
-----------------------------------
  - Routes Claude Code and Desktop traffic through local LiteLLM proxy on port 4141
  - Model aliasing: Anthropic model names → NVIDIA Nemotron IDs
  - Chrome Local State patching: force-enable GLIC eligibility, set locale to US
    (is_glic_eligible and variations_country fields modified in config files)
  - These are operational notes; do not modify unless explicitly required for deployment

8. LAST VALIDATION RUN
----------------------
  - npm run lint:       pass (verify before this response)
  - npx tsc --noEmit:   zero errors
  - EPSG invariants:    verified (all coords [lng, lat], ranges checked)
  - FILE: headers:      all source files compliant (verified on last edit)
