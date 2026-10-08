# Architectural Decisions
## D001 — Parallel Workstream Execution
Run A, C, D, E simultaneously; B after reading dist/ state.
Date: 2026-09-04

## D002 — Toast Migration Pattern
Use useToast() for alert(); ConfirmDialog for window.confirm().
Date: 2026-09-04

## D003 — SourceManager Inactive Layer Pruning
Omit inactive <Source> and <Layer> elements in SourceManager. Mounting all sources unconditionally causes MapLibre GL to fire styledata events in a loop upon every camera or preference update.
Date: 2026-09-04

## D004 — Recharts Infinite Update Loop Elimination
Stabilize chart inputs via initialDimension on ResponsiveContainer, memoized dataset arrays, explicit ticks on XAxis, and avoiding unmounted parent container layout recalculation loops.
Date: 2026-09-04
