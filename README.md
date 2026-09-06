# Cape Town & Western Cape Property Intelligence Platform

An enterprise-grade, project-aware geospatial workspace and property intelligence platform for the City of Cape Town and Western Cape region. This application provides professionals with a high-performance, AI-assisted environment for urban analysis, property monitoring, and spatial insights.

## 🚀 Key Capabilities

### 1. Project-Based Map Workspace
- **Persistent Sessions**: Every map interaction, annotation, and viewport state is linked to a Project.
- **Auto-Save Map State**: Viewport coordinates, zoom, pitch, and bearing are automatically saved and restored per-project using a debounced hook.

### 2. Advanced Geospatial Visualization
- **Google Maps & Street View Integration**: Immersive 2D and 3D experiences using the Maps JavaScript API and Photorealistic 3D Tiles, with an interactive full-screen Street View modal featuring POV orientation and pitch controls.
- **Interactive Property Media Carousel**: Embedded photo gallery inside parcel popovers featuring multi-angle Street View POVs (Front, East, South, West) and metadata architectural previews with expand controls.
- **Smart Collision Detection**: Dynamic map bounds collision avoidance ensuring parcel summary popovers remain seamlessly positioned within visible canvas boundaries regardless of click position.
- **3D Spatial Orientation HUD**: Live MapCompass overlay tracking bearing and pitch, with single-click Reset-North alignment.
- **Hybrid Vector & Raster Rendering**: Built-in support for MapLibre GL for vector parcel layers and Google Maps for high-resolution satellite/terrain basemaps.

### 3. Municipal Intelligence & AI Analytics Pipeline
- **CoCT Statutory Valuation Engine**: Real-time property tax and service charge calculations adhering to City of Cape Town sliding-scale tariff bands and zoning rules.
- **Automated PDF Property Reports**: One-click generation and downloading of formatted property intelligence documents including valuation trends, zoning limits, coordinates, and ownership categories.
- **Area & Parcel Summaries**: Natural language geospatial summaries for selected properties and search radii.
- **Gemini Intelligence**: Uses Gemini Pro & Flash (`@google/genai`) to synthesize spatial data into actionable insights, zoning compliance reviews, and comparable property assessments.
- **Agent Core (POC 6)**: Deterministic rule-based NL-query engine (`src/agent-core/`) answering natural-language spatial questions over CoCT open data and OSM with evidence-tiered citations, step traces, and budget enforcement — served via `POST /api/agent/run`, demoable with `npx tsx scripts/poc6-demo.ts`.

### 4. Advanced System Enhancements
- **Fully Responsive AppLayout**: Polished desktop, tablet, and mobile viewing modes with collapsible navigation drawers.
- **Voice Intelligence**: Hands-free property lookup capabilities via Web Speech API integration in the global search bar.
- **Robust Cache Management**: IndexedDB offline capability and proxy GIS fallbacks to withstand intermittent municipal server outages.
- **Data Analytics Sidebar**: Integrated visualizations for property valuation trends, historical pricing models, and zoning constraints using Recharts.
- **Improved Spatial Workflows**: Resizable drawer controls to inspect individual features without losing analytical map context, including property comparisons.

## 🛠️ Technical Stack

- **Frontend**: React 19, TypeScript, Vite, React Router 7.
- **Styling**: Tailwind CSS v4, Motion (animations), Lucide icons.
- **Mapping**: `@vis.gl/react-google-maps`, `react-map-gl`, `maplibre-gl`.
- **Backend / Services**: Node.js 20+ (CI pins 20; local dev 24), Express 5, Firebase (Auth, Firestore, Storage, Functions nodejs24).
- **Object storage (opt-in offload)**: Azure Blob (`@azure/storage-blob`, private container, server-minted SAS) with Firebase Storage as default/fallback — see [Deployment](#-deployment).
- **AI**: Gemini API (`@google/genai` proxy + Firebase AI Logic SDK).

## 📦 Prerequisites

- **Node.js**: v20.0.0 or higher (CI pins Node 20; local dev runs 24).
- **npm**: v10.0.0 or higher.
- **Firebase CLI**: `npm install -g firebase-tools`
- **GCP Project**: Access to a Google Cloud Project. Billing (Blaze) is only required for Blaze-gated services (e.g. a future App Hosting backend) — Hosting/Auth/Firestore/Functions deploy on the free tier.

## 🏃‍♂️ Quick Start

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure Environment Variables**:
   Create a `.env` file based on `.env.example`. Required variables:
   - `GEMINI_API_KEY`: Google AI Studio API key.
   - `GOOGLE_MAPS_PLATFORM_KEY`: Maps platform key (with Maps JS and 3D Tiles enabled).
   - `FIREBASE_SERVICE_ACCOUNT_KEY`: Service account JSON string.
   - `VITE_FIREBASE_*`: Client configuration.

3. **Development Server**:
   ```bash
   npm run dev
   ```

### 🚀 Local Development & Google Antigravity Export
This project is designed with a full-stack architecture (Express + Vite) fully compatible with standard Node.js environments:

1. **Export**: Use the "Export to GitHub/ZIP" option in the AI Studio settings menu.
2. **Setup**: Once unzipped, ensure you have `node` (v22+) and `npm` installed.
3. **Local Dev**: Install dependencies (`npm install`) and run the local development server (`npm run dev`). The server automatically proxies API calls and serves the frontend. 
4. **Deploy**: Use `firebase deploy` to host on production GCP/Firebase infrastructure.


## 🛠️ Deployment

**Live site:** `https://capewise-fd-dev.web.app` (Firebase project `capewise-fd-dev`, see `.firebaserc`).

1. **Build** (Vite SPA into `dist/` + esbuild `server.ts` → `dist/server.cjs`):
   ```bash
   npm run build
   ```

2. **Release static hosting** (versioned; rollback via Firebase console):
   ```bash
   firebase deploy --only hosting
   ```

> **Backend gap (known):** `firebase.json` serves the static SPA only. The Express API (`server.ts`, `/api/*`) has **no production host** — there is no `apphosting.yaml`/Cloud Run backend, so `/api/*` calls fail on the live site until an App Hosting (or equivalent) backend is provisioned. Cloud Functions (`functions/`, `nodejs24`) deploy separately via `firebase deploy --only functions`.

3. **Object storage — provider flag:**
   - Default: Firebase Storage (`VITE_STORAGE_PROVIDER` unset or `firebase`).
   - Opt-in Azure Blob offload: set `VITE_STORAGE_PROVIDER=azure` (client) and `AZURE_STORAGE_CONNECTION_STRING` + `AZURE_STORAGE_CONTAINER` (server env only — never commit secrets).
   - Azure account: `capewisefddev` (StorageV2 Hot LRS, East US) → blob endpoint `https://capewisefddev.blob.core.windows.net/`, private container `app-uploads`. Browser uploads use short-lived server-minted SAS (`POST /api/storage/azure/sas`, Firebase ID-token gated, `users/{uid}/` confined) and auto-fall back to Firebase on failure.
   - Account CORS allows `PUT` from `https://capewise-fd-dev.web.app`, `https://capewise-fd-dev.firebaseapp.com`, and localhost dev origins (`:3000`, `:5173`, `:5000`).

## 🧩 Troubleshooting

- **Firestore Offline Errors**: Check if multiple tabs are open; persistence is disabled if exclusive access is not granted.
- **Google Maps API Errors**: Ensure API key is whitelisted for `localhost:3000` (dev) and your production domain in Google Cloud Console.
- **Missing API Domain Whitelist**: Add your domain to the Credentials page in Google Cloud Console (HTTP referrers).

## 📝 Contribution Guidelines

1. Fork the repository.
2. Create feature branch (`git checkout -b feature/amazing-feature`).
3. Commit changes (`git commit -m 'Add amazing feature'`).
4. Push to branch (`git push origin feature/amazing-feature`).
5. Open a Pull Request.

---
Built for professionals. Dedicated to the Western Cape.

