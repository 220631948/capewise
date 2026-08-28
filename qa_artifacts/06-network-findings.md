# Network Findings Ledger

Status: partial
Date: 2026-08-21
Owner: ox-alpha orchestrator

## Google Tiles 404 Analysis

- Finding: Google Maps Tile Session requests return 404.
- Cause: Map Tiles API not enabled + billing disabled in cloud console.
- Disposition: external action required.

## CoCT ArcGIS 500 Analysis

- Finding: CoCT ArcGIS MapServer queries return 500.
- Cause: upstream municipal service down.
- Client behavior: client degrades gracefully.

## Proxy Behavior

<!-- TODO: fill during mission -->
