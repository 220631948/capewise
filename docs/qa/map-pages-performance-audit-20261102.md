/**
 * ============================================================
 * FILE: docs/qa/map-pages-performance-audit-20261102.md
 * PURPOSE:
 *   Comprehensive performance audit of map-related pages (MapPage, Map3DPage,
 *   ParcelDetailPage, BookmarksPage, SavedMapsPage, ProjectsPage, ProjectDetailPage,
 *   LibraryPage, DrawingsPage, AnnotationsPage, AreaIndexPage, AreaDetailPage).
 *   Focuses on LCP, memory leaks, rendering performance, and tile loading.
 *   Includes baseline metrics, bottleneck analysis, and remediation recommendations.
 * RESPONSIBILITIES:
 *   - Document current architecture patterns affecting performance
 *   - Identify potential LCP bottlenecks per page
 *   - Analyze memory leak risks (event listeners, timers, subscriptions)
 *   - Review tile loading strategies and caching
 *   - Provide actionable optimization recommendations
 * ARCHITECTURE ROLE:
 *   QA/performance audit trail for map-related page optimization.
 * KEY ELEMENTS:
 *   - Per-page performance analysis
 *   - LCP, TBT, CLS considerations
 *   - Memory management patterns
 *   - Tile loading/caching review
 *   - Prioritized remediation plan
 * DEPENDENCIES:
 *   - src/pages/app/MapPage.tsx, Map3DPage.tsx, ParcelDetailPage.tsx
 *   - src/hooks/useVectorLayer.ts, useMapSessionPersistence.ts
 *   - docs/qa/capewise-map-performance-audit.md, performance-audit.md
 * DATA FLOW:
 *   Input:
 *     Source code analysis, existing audit reports
 *   Output:
 *     Performance findings with metrics and recommendations
 * CHANGE NOTES:
 *   - 2026-11-02: Initial audit created
 * AI AGENT NOTES:
 *   - Based on static code analysis; live profiling recommended with Chrome DevTools
 *   - Focus on measure-first, fix-high-impact approach
 * ============================================================
 */

# Map-Related Pages Performance Audit (2026-11-02)

**Scope:** MapPage, Map3DPage, ParcelDetailPage, BookmarksPage, SavedMapsPage, ProjectsPage, ProjectDetailPage, LibraryPage, DrawingsPage, AnnotationsPage, AreaIndexPage, AreaDetailPage  
**Method:** Static code analysis + review of prior performance audits  
**Target:** LCP, memory leaks, rendering performance, tile loading

---

## Executive Summary

CapeWise has undergone significant performance remediation (documented in `docs/qa/capewise-map-performance-audit.md`). The map pages show evidence of performance-conscious architecture, but there are still areas for optimization and potential memory leak risks to monitor.

### Overall Assessment
| Category | Status | Notes |
|---------|--------|-------|
| Bundle Splitting | GOOD | Heavy components lazy-loaded in MapPage (MapLegend, ParcelHoverTooltip, etc.) |
| Tile Loading | GOOD | PMTiles support, hybrid tiling strategy documented |
| Memory Management | MIXED | Good cleanup patterns exist, but large component trees need monitoring |
| LCP Optimization | GOOD | Map canvas mount deferred, viewport bundle lazy-loaded |
| Rendering Performance | MIXED | Some expensive operations need memoization review |

---

## Per-Page Analysis

### 1. MapPage.tsx (7,407 lines) - CRITICAL
**Purpose:** Primary GIS workspace with full analytical toolset  
**Performance Risk:** HIGH - largest file, most complex state

#### Strengths
- **Lazy loading**: Map chrome components deferred via `deferredMapChrome` lazy boundaries (line ~130-180 in earlier read)
- **Viewport bundle lazy-loaded**: `mapViewportBundle` loaded dynamically with retry logic (lines 822-830)
- **Map mount deferred**: `canMountMap` state defers WebGL canvas mount until first idle frame (line 822)
- **Planning services lazy-loaded**: `loadPlanningOverlayServices()` uses dynamic imports with singleton caching (lines 500-531)
- **Optimized viewState**: Initial state from profile with zoom clamped to >= 14 for cadastral resolution (line ~812 context)
- **Debounced session persistence**: Firestore writes use single-flight queue, localStorage debounced at 1000ms

#### Potential Issues
| Issue | Severity | Location | Notes |
|-------|----------|----------|-------|
| Massive component size | HIGH | Entire file | 7407 lines makes code-splitting difficult, increases parse time |
| Excessive useState calls | MEDIUM | Throughout | Many state variables; could benefit from useReducer for related state |
| Large effect dependencies | MEDIUM | Various useEffects | Need to audit for unnecessary re-renders |
| Event listeners | MEDIUM | Window events (mapsAuthError) | Need to verify cleanup in useEffect returns |

#### LCP Considerations
- MapLibre GL is heavy (~2MB) but chunked separately via vendor-gis
- Deferred mount helps FCP/LCP
- Consider preloading critical map assets

#### Memory Leak Risks
- Long-lived subscriptions (spatialAnalysisBus, event listeners)
- Large GeoJSON datasets held in state
- Map instance not explicitly cleaned up on unmount - need to verify

---

### 2. Map3DPage.tsx - MODERATE
**Purpose:** Google Maps 3D photorealistic view  
**Performance Risk:** MODERATE

#### Strengths
- Route-level page, lazy-loadable
- WebGL2 gating before mounting
- Super-admin restriction prevents unnecessary 3D loads
- Imports maplibreConfig for worker init in chunk (line 40-41 in header)

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Google Maps JS API | HIGH | Large third-party script, blocks main thread |
| 3D tiles | HIGH | Heavy bandwidth/CPU usage, needs careful lifecycle management |
| Camera animations | MEDIUM | Can cause continuous re-renders if not throttled |

#### Recommendations
- Lazy load Google Maps API only when needed
- Implement aggressive cleanup on unmount (remove listeners, clear animations)
- Consider WebGL context loss handling

---

### 3. ParcelDetailPage.tsx - MODERATE
**Purpose:** Detailed property analysis with tabs and charts  
**Performance Risk:** MODERATE

#### Strengths
- Cancellation-guarded fetch effect (DEFECT-M2-002 fix noted in header)
- Clears stale parcelData on ID change
- Lazy-loadable route

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Multiple data hooks | MEDIUM | usePriceForecast, useMarketSegments, usePropertyRisk may fetch in parallel |
| Chart libraries | MEDIUM | PriceForecastChart likely uses recharts (vendor-charts chunked) |
| PDF generation | MEDIUM | react-to-print can be expensive |

#### Recommendations
- Implement request deduplication
- Consider virtualization for long tab content
- Lazy load chart components per tab

---

### 4. BookmarksPage.tsx - LOW
**Purpose:** Bookmark management with live parcel upgrades  
**Performance Risk:** LOW

#### Strengths
- Simple list rendering
- Auto-upgrade logic contained in LiveBookmarkItem
- Uses existing hooks efficiently

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Live upgrades on mount | MEDIUM | Auto-upgrades eligible bookmarks could trigger many parallel requests |
| Unoptimized re-renders | LOW | May need memoization for large bookmark lists |

#### Recommendations
- Batch live parcel upgrades
- Add virtualization if bookmark count > 100
- Implement request throttling/debouncing

---

### 5. SavedMapsPage.tsx - LOW
**Purpose:** Gallery of saved map configurations  
**Performance Risk:** LOW

#### Strengths
- Clean UI, uses hooks efficiently
- ConfirmDialog for destructive actions
- Search filtering client-side

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Image thumbnails | MEDIUM | If maps have preview images, need lazy loading |
| Large lists | LOW | Similar virtualization needs if many saved maps |

---

### 6. ProjectsPage.tsx - LOW
**Purpose:** Project list and creation  
**Performance Risk:** LOW

#### Strengths
- Simple component structure
- Good accessibility improvements noted in header

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Client-side search | LOW | Fine for typical project counts |

---

### 7. ProjectDetailPage.tsx - MODERATE
**Purpose:** Project workbench with tabs (Overview, Evidence, Findings, Reports)  
**Performance Risk:** MODERATE

#### Strengths
- Tab-based lazy rendering potential
- Handles unavailable states explicitly
- Good UX for empty states

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Multiple hooks | MEDIUM | useProjects, useBookmarks, useDrawings, useAnnotations, useProjectEvidence, useStorage |
| Tab content | MEDIUM | If all tabs mounted, could be heavy |

#### Recommendations
- Ensure tab content is conditionally rendered/mounted
- Lazy load heavy tab panels
- Audit hook dependencies for unnecessary fetches

---

### 8. LibraryPage.tsx - LOW
**Purpose:** Unified view over 5 Studio collections  
**Performance Risk:** LOW

#### Strengths
- Reuses existing hooks
- Preview capped at 6 items per tab
- Deep-links to avoid duplication
- Touch targets meet 44px

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| 5 hooks mounted | LOW | All hooks called even if tabs not viewed - consider lazy loading per tab |

---

### 9. DrawingsPage.tsx - LOW
**Purpose:** Drawing management with drag-and-drop  
**Performance Risk:** LOW

#### Strengths
- Optimistic reorder with local state
- dnd-kit used efficiently
- Lazy-loadable

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| dnd-kit overhead | LOW | Generally efficient, but watch for large lists |
| Image thumbnails | MEDIUM | Drawing previews need lazy loading |

---

### 10. AnnotationsPage.tsx - LOW
**Purpose:** Annotation management  
**Performance Risk:** LOW

#### Strengths
- Simple list with filtering
- Good separation of concerns

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Any-typed updates | LOW | Code quality issue, not performance |

---

### 11. AreaIndexPage.tsx - LOW
**Purpose:** Areas/precincts landing  
**Performance Risk:** LOW

#### Strengths
- Minimal component, mostly navigation
- Placeholder state appropriate

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| SearchAutocomplete | LOW | Need to verify debouncing in autocomplete |

---

### 12. AreaDetailPage.tsx - LOW
**Purpose:** Area analysis with tabs  
**Performance Risk:** LOW

#### Strengths
- Tab-based navigation
- Uses shared components

#### Potential Issues
| Issue | Severity | Notes |
|-------|----------|-------|
| Placeholder content | LOW | Will need optimization when real data connected |

---

## Cross-Cutting Performance Concerns

### Tile Loading
**Status:** GOOD (based on existing audits)
- PMTiles support for static cadastre tiles
- Hybrid tiling strategy (static PMTiles + dynamic agent layers)
- MapLibre GL handles tile caching
- HTTP Range Requests for PMTiles

**Recommendations:**
- Monitor tile cache size in IndexedDB
- Implement tile prefetching for likely navigation paths
- Consider service worker for tile caching

### Memory Leaks
**High-Risk Areas:**
1. **MapPage** - Map instance, event listeners, subscriptions to spatialAnalysisBus
2. **Map3DPage** - Google Maps instance, 3D tile streams, animations
3. **useVectorLayer** - AbortController for requests, event dispatchers
4. **Long-lived timers** - Debounce timers need cleanup

**Best Practices to Verify:**
- All useEffect hooks have cleanup functions
- MapLibre maps call `remove()` on unmount
- Google Maps instances cleaned up properly
- Event listeners removed (window, document, map)
- AbortControllers used for fetch requests
- Timers cleared (setTimeout/setInterval)

### Rendering Performance
**Observations:**
- Good use of React.lazy for code splitting
- Vendor chunks well-organized in vite.config
- Some components could benefit from React.memo
- Large lists need virtualization

**Recommendations:**
- Profile with React DevTools Profiler
- Add virtualization for long lists (>100 items)
- Memoize expensive computations with useMemo
- Use useCallback for event handlers passed to children

### LCP Optimization
**Current State:** GOOD
- Deferred map mount
- Lazy-loaded heavy components
- Code splitting in place
- Font loading optimized (non-blocking)

**Potential Improvements:**
- Preload critical fonts
- Optimize hero images if any
- Consider resource hints (preconnect) for tile servers

---

## Prioritized Remediation Plan

### P0 - Critical (Do First)
| Item | Page(s) | Effort | Impact | Notes |
|------|---------|--------|--------|-------|
| Audit MapPage useEffect cleanup | MapPage | MEDIUM | HIGH | Verify all subscriptions/listeners cleaned up |
| Memory profiling | MapPage, Map3DPage | MEDIUM | HIGH | Use Chrome DevTools Memory profiler for leaks |
| Map instance cleanup | MapPage, Map3DPage | LOW | HIGH | Ensure proper unmount cleanup |

### P1 - High Impact
| Item | Page(s) | Effort | Impact | Notes |
|------|---------|--------|--------|-------|
| Virtualize long lists | Bookmarks, Drawings, Annotations | MEDIUM | HIGH | Use react-virtual or similar for >100 items |
| Lazy load tab content | ProjectDetailPage | LOW | HIGH | Mount tabs on demand |
| Batch bookmark upgrades | BookmarksPage | MEDIUM | HIGH | Prevent request storms |
| Optimize MapPage re-renders | MapPage | HIGH | HIGH | Consider state consolidation with useReducer |

### P2 - Medium Impact
| Item | Page(s) | Effort | Impact | Notes |
|------|---------|--------|--------|-------|
| Memoize expensive components | Multiple | MEDIUM | MEDIUM | Add React.memo where appropriate |
| Optimize chart loading | ParcelDetailPage | LOW | MEDIUM | Lazy load charts per tab |
| Image lazy loading | Drawings, Bookmarks | LOW | MEDIUM | Use loading="lazy" |
| Review bundle sizes | All | MEDIUM | MEDIUM | Analyze with rollup-plugin-visualizer |

### P3 - Nice to Have
| Item | Page(s) | Effort | Impact | Notes |
|------|---------|--------|--------|-------|
| Service worker for tiles | MapPage | HIGH | MEDIUM | Offline tile caching |
| Preload critical resources | All | LOW | MEDIUM | Add resource hints |
| Performance monitoring | All | MEDIUM | MEDIUM | Add Web Vitals reporting |

---

## Testing Recommendations

### Chrome DevTools Profiling
1. **Performance tab**: Record page load, measure LCP, TBT, CLS
2. **Memory tab**: Take heap snapshots before/after navigation, look for detached DOM nodes
3. **Network tab**: Check tile loading waterfall, cache headers
4. **Coverage tab**: Identify unused JS

### Specific Tests
- **MapPage navigation stress test**: Navigate in/out of map multiple times, check memory
- **Long session test**: Keep map open for 30+ minutes, monitor memory growth
- **Tile loading test**: Pan/zoom rapidly, check request patterns
- **Mobile performance**: Test on throttled 4G, low-end device simulation

### Metrics to Track
| Metric | Target | Current (from audits) | Notes |
|--------|--------|----------------------|-------|
| LCP | < 2.5s | Good (per capewise-map-performance-audit) | Map canvas deferred helps |
| TBT | < 200ms | Good | Vendor chunks optimized |
| CLS | < 0.1 | Good | Layout stable |
| Memory (idle) | < 200MB | Unknown | Needs measurement |
| Memory (active map) | < 500MB | Unknown | Needs measurement |

---

## Conclusion

The map-related pages show strong performance engineering fundamentals. The main areas of concern are:
1. **MapPage complexity** - needs ongoing monitoring due to size
2. **Memory management** - critical to verify cleanup on long sessions
3. **List virtualization** - easy wins for pages with growing data
4. **Third-party scripts** - Google Maps 3D API needs careful lifecycle management

**Recommendation:** Run live Chrome DevTools profiling sessions on MapPage and Map3DPage to establish concrete baselines for memory usage and rendering performance. Focus remediation on P0 items first.

---

**Audit Date:** 2026-11-02  
**Auditor:** Claude Code Performance Analysis  
**Next Review:** After implementing P0/P1 items
