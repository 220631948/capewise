# CapeWise Urban Property Intelligence

A multi-tenant enterprise GIS platform focused on the City of Cape Town (CoCT), South Africa. Integrates statutory municipal valuation rolls, real-time spatial buffer computation, zoning registries, and advanced comparable sales models for urban property intelligence.

## Overview

CapeWise provides sophisticated spatial analysis tools for property professionals, urban planners, and GIS analysts. The platform combines official CoCT data with modern web GIS technologies to deliver actionable insights through an intuitive web interface.

### Key Capabilities

- **Parcel Intelligence**: Access detailed property records including ERF numbers, zoning, addresses, and valuation bands
- **Spatial Analysis**: Perform buffer analysis, intersection calculations, and proximity queries
- **Zoning & Planning**: View official CoCT zoning regulations and land use designations
- **Valuation Modeling**: Calculate municipal rates and taxes using statutory CoCT valuation bands
- **3D Visualization**: Explore terrain and building massing through **unified single-canvas MapLibre GL JS** with fill extrusion for building heights. The prior dual-canvas architecture (separate WebGL + MapLibre instances) has been consolidated into one `TerrainHeroMap` instance serving as the unified terrain hero visualization, with lazy-loaded WebGL canvas and static SVG fallback for reduced-motion and mobile environments.
- **Multi-tenancy**: Secure isolation between organizations with role-based access control
- **Data Import**: Upload custom spatial datasets via secure Azure Blob Storage integration
- **MapLibre GL JS**: High-performance vector tile rendering with custom styling and 3D capabilities
- **Express API Backend**: Robust Node.js server handling authentication, data processing, and third-party integrations
- **Firebase Authentication**: Secure user management with custom role claims (super_admin, tenant_admin, standard_user)
- **Azure Blob Storage**: Production-ready file uploads with SAS token security
- **Drizzle ORM**: Type-safe SQL query builder with PostgreSQL support
- **Algolia Integration**: Fast, relevant search functionality for property and document discovery
- **AI Agent Framework**: Rule-based spatial reasoning engine for automated GIS workflows

## Technology Stack

### Frontend
- **React 19** with **Vite 6** build tool
- **Tailwind CSS 4** for utility-first styling
- **MapLibre GL JS 6.6** for interactive maps and 3D terrain visualization
- **Framer Motion** for accessible animations
- **Radix UI** for accessible primitive components
- **React Router v7** for client-side routing
- **Zustand** for state management
- **Turf.js** for client-side spatial calculations
- **Lucide Icons** for consistent iconography
- **TypeScript** for type safety

### Backend
- **Node.js** with **Express 5**
- **Firebase Admin SDK** for authentication and Firestore (development)
- **Azure Storage Blob** for production file uploads
- **PostgreSQL** via **node-postgres** (pg) and **Drizzle ORM**
- **Google Cloud BigQuery** for analytics workloads
- **Algolia Search** for full-text search
- **Google Gemini AI** for natural language processing

### Infrastructure & Deployment
- **Frontend**: Static SPA hosted via Firebase Hosting (development) or Azure Static Web Apps (production)
- **API**: Express server deployed to Azure App Service
- **Storage**: 
  - Development: Firebase Storage (not fully provisioned - falls back to Azure)
  - Production: Azure Blob Storage account `capewisefddev` with container `app-uploads`
- **Database**: 
  - Development: Firestore (local emulator or Firebase project)
  - Production: Azure PostgreSQL (via Drizzle ORM)
- **CI/CD**: GitHub Actions for linting, testing, and builds
- **Monitoring**: Custom diagnostic panels for Google Maps API and Firestore

## Getting Started

### Prerequisites
- Node.js >= 20.x
- pnpm or npm
- Git
- Google Cloud Platform account (for Maps API key in development)
- Firebase project (for local development)
- Azure Storage account (for production-like uploads)

### Installation
```bash
# Clone the repository
git clone <repository-url>
cd capewise

# Install dependencies
npm install

# Set up environment variables
cp .env.example .env.local
# Edit .env.local with your configuration
```

### Environment Variables
Create a `.env.local` file in the root directory with the following variables:

| Variable | Description | Example/Format |
|----------|-------------|----------------|
| `VITE_API_BASE_URL` | Base URL for API requests (dev) | `http://localhost:4000/api` |
| `VITE_GOOGLE_MAPS_PLATFORM_KEY` | Google Maps Platform API key | `AIzaSy...` |
| `VITE_STORAGE_PROVIDER` | Storage provider (`firebase` or `azure`) | `azure` |
| `VITE_AZURE_STORAGE_CONTAINER` | Azure Blob container name | `app-uploads` |
| `AZURE_STORAGE_CONNECTION_STRING` | Azure Storage connection string (server-only) | `DefaultEndpointsProtocol=https;` |
| `GOOGLE_APPLICATION_CREDENTIALS` | Path to GCP service account key (for BigQuery) | `./gcp-key.json` |
| `FIREBASE_PROJECT_ID` | Firebase project ID (for local dev) | `capewise-fd-dev` |
| `FIREBASE_PRIVATE_KEY` | Firebase private key (for local dev) | `-----BEGIN PRIVATE KEY-----\n...` |
| `FIREBASE_CLIENT_EMAIL` | Firebase service account email | `firebase-adminsdk@project-id.iam.gserviceaccount.com` |
| `POSTGRES_URL` | PostgreSQL connection string (for Drizzle) | `postgres://user:pass@host:5432/db` |
| `ALGOLIA_APP_ID` | Algolia application ID | `XXXXXXXXXX` |
| `ALGOLIA_SEARCH_KEY` | Algolia search-only API key | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `ALGOLIA_ADMIN_KEY` | Algolia admin API key | `xxxxxxxxxxxxxxxxxxxxxxxx` |
| `GEMINI_API_KEY` | Google Gemini API key | `xxxxxxxxxxxxxxxxxxxxxxxx` |

### Development
```bash
# Start the development server (Vite frontend + Express backend)
npm run dev

# Frontend only (if API is running separately)
# npm run dev:frontend

# API only
# npm run dev:api
```

The application will be available at:
- Frontend: http://localhost:5173
- API: http://localhost:4000
- Health check: http://localhost:4000/api/health

### Building for Production
```bash
# Create production builds
npm run build

# Preview production build locally
npm run preview
```

The build output will be in the `dist/` directory.

### Linting and Type Checking
```bash
# Run ESLint and TypeScript compiler
npm run lint
```

### Database Operations
```bash
# Seed the database with sample data
npm run seed

# Clean build artifacts
npm run clean
```

## Architecture

### High-Level Structure
```
capewise/
├── src/                  # Frontend React application
│   ├── components/       # Reusable UI components
│   ├── contexts/         # React Context providers
│   ├── layouts/          # Page layouts (PublicLayout, AppLayout)
│   ├── pages/            # Route components
│   ├── services/         # Service classes (SpatialComputationService, etc.)
│   ├── utils/            # Utility functions and configuration
│   ├── agent-core/       # Rule-based spatial reasoning engine
│   ├── index.css         # Tailwind CSS configuration and design tokens
│   ├── main.tsx          # React entry point
│   └── App.tsx           # Application shell and routing
├── server.ts             # Express API entry point
├── scripts/              # Utility scripts (seed, etc.)
├── firebase/             # Firebase configuration (local development)
├── .firebaserc           # Firebase project aliases
├── firebase-applet-config.json # Firebase app configuration
└── package.json          # Project dependencies and scripts
```

### Key Architectural Decisions

1. **Spatial Data Invariants (EPSG:4326)**:
   - All coordinates stored and transmitted as `[longitude, latitude]` in WGS84
   - Null-island protection ([0,0] coordinates rejected)
   - Range validation: longitude `[-180, 180]`, latitude `[-90, 90]`

2. **Map Projections**:
   - Storage & interchange: EPSG:4326 (WGS84)
   - Rendering: EPSG:3857 (Web Mercator) via MapLibre GL JS
   - Automatic reprojection between storage and render

3. **Tenancy & Security**:
   - Three-tier role model:
     - `super_admin`: Platform-wide access
     - `tenant_admin`: Organization-scoped access
     - `standard_user`: Project-scoped analyst access
   - Firestore security rules prevent role escalation
   - Azure AD authentication for production (planned)
   - Custom Firebase ID token verification for API security

4. **Map State Persistence**:
   - User preferences (view state, theme, basemap, layer opacities) stored in Firestore under `userPreferences/{uid}`
   - Debounced updates (2000ms) to prevent excessive writes

5. **Hybrid Vector Tiling**:
   - Static parcels (~700k) served as PMTiles from Azure Blob Storage
   - Dynamic agent layers served via Express `geojson-vt` middleware
   - Azure Blob account: `capewisefddev`, container: `app-uploads`

6. **3D Terrain Visualization**:
   - **Single unified canvas**: One `TerrainHeroMap` instance (MapLibre GL JS) serving as the unified terrain hero visualization — replaces the prior dual-canvas architecture
   - MapLibre GL JS fill-extrusion layer for building heights
   - Terrain visualization via DEM rasters and custom shaders
   - Dynamic camera control for cinematic spatial storytelling
   - Set terrain guarded with `@ts-expect-error` for MapLibre v6 type gap
   - Static SVG fallback for reduced-motion and mobile environments

7. **Agent Framework**:
   - Rule-based spatial reasoning engine (`src/agent-core/`)
   - Deterministic planner with LLM fallback (Gemini 3 Flash)
   - Tool execution with evidence tiering (computed, open data, intelligence)
   - Cost tracking and budget enforcement per query
   - Streaming results via Server-Sent Events

## API Reference

### Authentication Endpoints
All API routes require Firebase ID token verification unless noted.

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/auth/verify` | Verify Firebase ID token and return user profile |
| `POST` | `/api/storage/azure/sas` | Generate SAS URL for Azure Blob upload (requires valid Firebase token) |
| `GET`  | `/api/health` | Health check endpoint (returns 200 OK) |
| `POST` | `/api/agent/run` | Execute spatial agent query (synchronous) |
| `POST` | `/api/agent/stream` | Execute spatial agent query (streaming via SSE) |

### Spatial Agent Tools
The agent framework includes the following tools:

#### Core Spatial Tools
- `spatial_buffer`: Create buffer around point/line/polygon geometries
- `spatial_intersection`: Calculate intersection of two geometries
- `cct_parcels`: Query CoCT Land Parcels feature server
- `cct_zoning`: Query CoCT Zoning feature server
- `cct_valuations`: Get parcel registry data (address, erf, zoning, ward)
- `osm_query`: Execute Overpass QL queries against OpenStreetMap
- `osm_geocoder`: Forward/reverse geocoding via Nominatim

#### Analysis Tools
- `coctFY2025()`: Return current fiscal year valuation bands (residential/commercial rates)
- Municipal rate calculation: Apply rebates, compute monthly rates from valuation

### Data Models

#### Parcel Properties (from CoCT Land Parcels)
- `OBJECTID`: Unique identifier
- `PRTY_NMBR`: ERF number
- `ADR_NO`: Street number
- `STR_NAME`: Street name
- `OFC_SBRB_NAME`: Official suburb name
- `WARD_NAME`: Ward name
- `ZONING`: Zoning code
- `SL_LAND_PRCL_KEY`: Join key to Zoning layer
- `Shape__Area`: Area in square meters
- `Shape__Length`: Perimeter in meters

#### Zoning Properties (from CoCT Zoning)
- `LU_IZNG_CD_KEY`: International zoning code key
- `INT_ZONE_DESC`: Zoning description
- `SL_LAND_PRCL_KEY`: Join key to Parcels layer
- `Shape__Area`: Area in square meters

#### Municipal Valuation Bands (CoCT FY2025)
See `src/services/SpatialComputationService.ts` for current bands:
- Residential rate factor: 0.0063
- Commercial rate factor: 0.0126
- Standard rebate: varies by band
- Fixed service charges: water, electricity, refuse

## Deployment

### Development
- Frontend: Vite dev server with hot module replacement
- API: Express server via `tsx server.ts`
- Database: Local Firebase emulator or actual Firebase project
- Storage: Firebase Storage (development) with fallback to Azure

### Production
- Frontend: 
  - Azure Static Web Apps (recommended) OR
  - Firebase Hosting (if using Firebase-only services)
- API: Azure App Service (Linux, Node.js 20)
- Storage: Azure Blob Storage (Hot LRS, East US)
  - Account: `capewisefddev`
  - Container: `app-uploads`
  - CORS: Configured for `PUT` from authorized origins
- Database: Azure PostgreSQL (Flexible Server)
  - Connection managed via Drizzle ORM
  - Connection string in `POSTGRES_URL` environment variable
- Authentication: 
  - Development: Firebase Authentication
  - Production: Azure AD B2C (planned) or continued Firebase with custom claims
- Monitoring:
  - Azure Monitor for API performance
  - Custom diagnostic endpoints for Google Maps API usage
  - Lighthouse CI for performance budgets

### Environment-Specific Behavior
The frontend detects deployment environment via:
- `VITE_STORAGE_PROVIDER`: `firebase` (dev) or `azure` (prod)
- API URL: Configured via `VITE_API_BASE_URL`
- Storage provider resolution: `resolveStorageProviderId()` in `src/utils/storage.ts`

## Design System

### Color Tokens
All colors sourced from `src/index.css` (Tailwind CSS 4 `@theme`):

#### Neutrals (Surface)
- `surface-50` to `surface-950` - Automatic dark mode switching
- **Never use**: `white`, `black`, `slate-*`, `zinc-*` for surfaces/borders

#### Primary
- `primary-500`: `#0e98d9` (ocean blue) - aliased as `indigo-*`
- Use `primary-*` tokens exclusively

#### Semantic Status
- `state-success`: `#10b981` (emerald)
- `state-warning`: `#f59e0b` (amber)
- `state-error`: `#ef4444` (red)
- `state-info`: `#3b82f6` (blue)
- `focus-ring`: `--tw-ring-color` CSS variable

#### Botanical Accents
- `fynbos-green`: `#10b981` (emerald) - native vegetation
- `fynbos-gold`: `#fbbf24` (amber) - protea flower

### Typography
- **Headings**: Use display weights for hierarchy
- **Body**: `font-sans` (system UI) with sensible defaults
- **Metrics**: `font-mono` for numeric data
- **Labels**: `font-semibold` for clarity
- **Constraints**: Only use valid Tailwind scales (50,100,...,900,950)

### Components
- **SpatialCard**: Glass-surface container with accent variants (`accent-blue`, `accent-green`, `accent-amber`)
- **SpatialSectionHeader**: Section title with spatial icon prefix
- **LayerChip**: Compact badge for toggling map layers
- **GeoBadge**: Small circular indicator for geographic features
- **SpatialMetric**: Statistic display with sparkline and comparative value
- **GeoConnection**: Animated line showing relationships between locations
- **SectionDivider**: Thin line with spatial texture
- **SpatialStepBadge**: Numbered badge for workflow steps
- **InsightCard**: Card for presenting analytical findings

### Motion & Animation
- Prefers-reduced-motion respected via `motion/react` `<Config reducedMotion="user">`
- Purposeful animations: terrain reveal, layer transitions, camera movements
- No decorative or distracting animations
- All animations have clear affordances and spatial meaning

## Guidelines for Contributors

### File Headers
Every source file **MUST** include a FILE: documentation header as the first comment. See `src/components/ui/Button.tsx` for reference.

### Spatial Data
- Always use `[longitude, latitude]` coordinate order
- Validate coordinates before spatial operations
- Reject null-island ([0,0]) calculations with structured errors
- Use Turf.js for client-side calculations when appropriate

### Design System
- Import design tokens from `src/index.css` only
- Use `primary-*`, `surface-*`, `state-*`, `focus-ring` tokens
- Never use raw hex values or restricted palettes (`slate-*`, `zinc-*`)
- Validate color shades: only 50,100,200,...,900,950 are valid

### Accessibility
- All interactive elements must be keyboard accessible
- Provide visible focus outlines
- Ensure color contrast ratios meet WCAG 2.1 AA
- Use semantic HTML elements
- Provide alternative text for non-decorative imagery
- Respect `prefers-reduced-motion` media query

### Performance
- Lazy-load non-critical routes and components
- Optimize images (WebP, appropriate dimensions)
- Minimize WebGL draw calls in map components
- Avoid layout shifts
- Keep JavaScript bundle size under budget
- Use `requestIdleCallback` for low-priority work

### Testing
- Write unit tests for utility functions and pure components
- Integration tests for critical user flows
- End-to-end tests for authentication and key workflows
- Test accessibility with axe-core
- Test spatial calculations with known fixtures

## Known Limitations

### Current State
- **Firebase Storage**: Not fully provisioned in production; Azure Blob Storage is the primary upload path
- **BigQuery Integration**: Configured but not fully utilized in all analytics workflows
- **Azure AD Authentication**: Planned for production; currently using Firebase Authentication
- **PostgreSQL Migration**: Development still uses Firestore; production PostgreSQL schema is being finalized
- **3D Building Data**: Relies on OpenStreetMap heights; official CoCT building footprint data integration pending
- **Multispectral Imagery**: STAC API integration in place; Sentinel-2 L2A COG processing requires further tuning

### Documentation Gaps
- Detailed API reference for all endpoints
- Comprehensive guide to spatial agent tool development
- Enterprise deployment checklist (Azure AD, monitoring, alerting)
- User manual for advanced spatial analysis workflows
- Administrator guide for tenant management and billing

## Project Status

| Aspect | Status |
|--------|--------|
| **Core GIS Functionality** | ✅ Implemented |
| **Property Valuation Engine** | ✅ Implemented (uses CoCT FY2025 bands) |
| **Spatial Analysis Tools** | ✅ Implemented (buffer, intersection, etc.) |
| **3D Terrain & Building Visualization** | ✅ Implemented (MapLibre GL JS fill extrusion) |
| **Multi-tenancy & Role-Based Access** | ✅ Implemented |
| **Custom Data Import (Azure Blob)** | ✅ Implemented |
| **AI Agent Framework** | ✅ Implemented (rule-based with LLM fallback) |
| **Production PostgreSQL Database** | 🔧 Migration in progress |
| **Azure AD Authentication** | 🔧 Planned |
| **Advanced Analytics (BigQuery)** | 🔧 Partially implemented |
| **Official CoCT Building Footprints** | 🔧 Planned |
| **Enterprise Monitoring & Alerting** | 🔧 Planned |

## Competitive Intelligence & Strategic Backlog

CapeWise maintains an evidence-backed competitive intelligence engine benchmarking against Tier-1 (Lightstone, Property24, Propple), Tier-2 (DEEDSOnline, Prop Data), and Tier-3 (DeedsWeb, CCT CityMap) platforms:

- [Competitive Landscape & Market Drivers](file:///home/mr/Desktop/firebase-project/docs/competitive/competitive-landscape.md)
- [Feature-by-Feature Capability Matrix](file:///home/mr/Desktop/firebase-project/docs/competitive/competitive-matrix.md)
- [City of Cape Town & Western Cape Competitor Deep Dive](file:///home/mr/Desktop/firebase-project/docs/competitive/cape-town-competitors.md)
- [Competitor Feature Gaps & CPS Scoring](file:///home/mr/Desktop/firebase-project/docs/competitive/competitor-feature-gaps.md)
- [Competitive Research & Source Verification Ledger](file:///home/mr/Desktop/firebase-project/docs/competitive/competitive-research-ledger.md)
- [Product Evolution Backlog Matrix](file:///home/mr/Desktop/firebase-project/docs/product/product-backlog-matrix.md)

## License

This project is licensed under the Apache-2.0 License - see the [LICENSE](LICENSE) file for details.

## Acknowledgments

- City of Cape Town Open Data Portal for providing municipal valuation rolls, zoning, and parcel data
- OpenStreetMap contributors for foundational geographic data
- MapLibre GL JS team for open-source mapping library
- Tailwind CSS and Radix UI teams for excellent developer experience
- Firebase and Azure teams for cloud platform support

## Support

For issues, questions, or contributions, please refer to the project's issue tracker or contact the maintainers.

---
*Last updated: September 2026*
*Documentation reflects the state of the repository at commit: $(git rev-parse --short HEAD)*