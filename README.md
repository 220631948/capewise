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

### 4. Advanced System Enhancements
- **Fully Responsive AppLayout**: Polished desktop, tablet, and mobile viewing modes with collapsible navigation drawers.
- **Voice Intelligence**: Hands-free property lookup capabilities via Web Speech API integration in the global search bar.
- **Robust Cache Management**: IndexedDB offline capability and proxy GIS fallbacks to withstand intermittent municipal server outages.
- **Data Analytics Sidebar**: Integrated visualizations for property valuation trends, historical pricing models, and zoning constraints using Recharts.
- **Improved Spatial Workflows**: Resizable drawer controls to inspect individual features without losing analytical map context, including property comparisons.

## 🛠️ Technical Stack

- **Frontend**: React 19, TypeScript, Vite, React Router 7.
- **Styling**: Tailwind CSS v4, Motion (animations), Lucide icons.
- **Mapping**: `@vis.gl/react-google-maps`, `react-map-gl`, `maplibre-gl`, `deck.gl`.
- **Backend / Services**: Node.js 22+, Express, Firebase (Auth, Firestore, Storage, Functions).
- **AI**: Gemini API (`@google/genai`).

## 📦 Prerequisites

- **Node.js**: v22.0.0 or higher.
- **npm**: v10.0.0 or higher.
- **Firebase CLI**: `npm install -g firebase-tools`
- **GCP Project**: Access to a Google Cloud Project with Billing enabled.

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

1. **Build**:
   ```bash
   npm run build
   ```

2. **Deploy**:
   ```bash
   firebase deploy
   ```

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

