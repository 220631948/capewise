# Session Notes — Phase-Gated WebGIS Audit

## Environment Profile
- Node / TSX: Express 5 + Vite 6 + React 19 + Tailwind v4 + MapLibre GL v5 + Deck.gl v9
- Local Dev Server: `http://localhost:3000` (Express with Vite middlewareMode)
- Test Roles:
  - super_admin: `fdavids0214@gmail.com`
  - tenant_admin: `admin@companya.com`
  - standard_user: `user@companya.com`

## Quality Directives
- Lighthouse: 100/100/100/100 (Performance, Accessibility, Best Practices, SEO)
- Spatial Coordinate Invariant: EPSG:4326 for storage, EPSG:3857 for canvas rendering
- Tenancy Boundary: SuperAdmin domain-global, TenantAdmin & StandardUser strictly tenant-isolated
- Mandatory File Header on all code modifications
