# Notes: Geospatial Provider Architecture & GEE Integration

- Server is running on port 3000 (`http://127.0.0.1:3000`).
- Remember: `ActiveVectorLayer.tsx` must maintain hook order above all early returns.
- EPSG:4326 invariants: standard `[longitude, latitude]`, reject `[0,0]` null-island.
- Tailwind 4 design system: use `surface-*` and `primary-*` tokens, never raw hex.
