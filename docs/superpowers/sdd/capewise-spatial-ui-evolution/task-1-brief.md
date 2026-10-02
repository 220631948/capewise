# SDD Task 1 Brief: Canvas Flex-Collapse Repair & WorkspacePanelLayout Synchronization

## TASK
Repair the spatial canvas flex-collapse and panel layout synchronization in `WorkspacePanelLayout.tsx` and `MapPage.tsx`.

## PURPOSE
Eliminate the 30%–80% blank white canvas void shown in screenshots 1, 3, and 4 caused by unallocated flex percentages when side panels or drawers collapse, ensuring the MapLibre canvas fluidly expands to 100% of remaining viewport width.

## USER VALUE
Users experience a responsive, dominant map canvas that immediately expands to fill the entire screen when panels are closed, with zero visual voids or layout jumping.

## SCOPE
- Re-architect panel collapse in `src/components/layout/WorkspacePanelLayout.tsx`:
  * Ensure `<Panel id="detail-drawer">` and `<Panel id="layer-panel">` imperatively collapse to 0% width without leaving unallocated space in `PanelGroup`.
  * Remove `hidden` (`display: none`) classes on panels that cause flexbox calculation anomalies in `react-resizable-panels`.
  * Ensure `workspaceLayoutStorage` correctly deserializes open/closed states without locking the map into a squeezed flex-grow ratio.
  * Trigger MapLibre GL `map.resize()` on all panel resize and collapse events so WebGL canvas buffers update immediately.
- Update `MapPage.tsx` container wrappers to ensure `flex-1 min-w-0 w-full h-full` fills the allocated viewport.

## OUT OF SCOPE
- Re-styling the internal tabs of `RightDetailDrawer` (deferred to Task 3/4).
- Modifying GIS geoprocessing tools or Turf algorithms.

## FILES / MODULES
- `src/components/layout/WorkspacePanelLayout.tsx`
- `src/pages/app/MapPage.tsx`

## INTERFACES
- `WorkspacePanelLayoutProps`
- `ImperativePanelHandle` from `react-resizable-panels`

## DEPENDENCIES
- `react-resizable-panels`
- `react-map-gl/maplibre`

## ACCEPTANCE CRITERIA
1. When `isDetailOpen` is false, `map-viewport` occupies 100% of the space to the right of the active side panels, with 0px white void.
2. When all side panels are collapsed, the map canvas occupies 100% of the viewport width.
3. Dragging panel resize handles updates panel widths smoothly and does not cause canvas distortion.
4. Refreshing the browser does not restore a broken flex ratio where collapsed panels retain blank width.
5. Zero ESLint and zero TypeScript compilation errors.

## TEST REQUIREMENTS
- Typecheck: `npx tsc --noEmit`
- Lint: `npx eslint --quiet "src/components/layout/WorkspacePanelLayout.tsx" "src/pages/app/MapPage.tsx"`

## SECURITY REQUIREMENTS
- Respect tenant boundaries; no tenant data stored in un-scoped cookies or local storage.

## GIS REQUIREMENTS
- EPSG:4326 / EPSG:3857 viewport invariants preserved.
- MapLibre canvas must resize cleanly without losing WebGL context or tile cache.

## ACCESSIBILITY REQUIREMENTS
- Panel resize handles must maintain accessible labels, focus rings, and keyboard resize affordances.

## PERFORMANCE REQUIREMENTS
- Resize events must not trigger unnecessary re-renders of child layers or WebGL canvas remounts.

## EVIDENCE REQUIREMENTS
- Verified absence of blank white space in rendered DOM.
- Clean lint and typecheck output.

## STOP CONDITIONS
- If `react-resizable-panels` API version lacks expected imperative methods, consult documentation via Context7 before proceeding.
