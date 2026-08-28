# Engineering & Forensics Notes

## Key Findings on /app/map Performance & A11y
1. **Bundle & Main Thread Optimization**:
   - Eager imports of PDF/D3/Recharts modules inside RightDetailDrawer were causing significant initial-load thread pegging.
   - Code-splitting with React.lazy() and Suspense fallback defer loading until user activates parcel details or tools.
2. **Mount-Time Write Amplification**:
   - FirebaseAiLogic constructor unconditionally executed setDoc writes to Firestore on page load. Removed to prevent unnecessary socket saturation.
   - useAutoSaveProjectMap initialized lastSavedStateRef on mount to avoid duplicate writes.
3. **Timer & Polling Hygiene**:
   - SpatialDiagnosticsOverlay previously executed requestAnimationFrame FPS loops and 1-second interval polls even when collapsed. Gated behind isOpen.
   - ConnectionHealthContext added AbortController 3000ms timeouts to prevent external ArcGIS/Earth Engine probes from hanging connections.
   - QuotaMonitor removed mock 15s interval mutating localStorage.
4. **Accessibility (WCAG 2.1 AA)**:
   - Added explicit <label htmlFor="..."> sr-only elements and aria-labels for property searches, layer search, file upload input, and all opacity sliders.
