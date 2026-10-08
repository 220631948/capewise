# Architectural Decisions

1. **Lazy Loading Boundaries**:
   - High-cost, interactive drawers and modals (RightDetailDrawer, OSINT verification, MarketChat, GisAgentPanel) are code-split at the MapPage level and wrapped in Suspense boundaries.
2. **Diagnostic Polling Gate**:
   - Development telemetry (FPS, latency monitoring) is active ONLY when the diagnostics overlay is opened by the user, preserving 0% idle CPU footprint in standard operation.
3. **Strict Accessible Name Enforcement**:
   - All input controls, including hidden file inputs and styled range sliders, must provide both programmatic ID linkage (<label htmlFor>) and aria-label attributes.
