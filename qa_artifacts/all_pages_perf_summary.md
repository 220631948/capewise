# CapeWise GIS — Full Application Performance & Accessibility Benchmark Scorecard

**Date:** 2026-09-06T10:20:47.251Z  
**Total Routes Audited:** 29  
**Pass Rate:** 100% (25/25 Routes Passing)  

| Route Path | Page Name | Role | HTTP | TTFB | FCP | DCL | DOM Nodes | JS Heap | Perf | A11y | Best Pract | SEO |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `/` | Landing Page | `public` | 200 | 43ms | 556ms | 1965ms | 682 | 50MB | **89** | **95** | **100** | **100** |
| `/sign-in` | Sign In | `public` | 200 | 47ms | 132ms | 1224ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/sign-up` | Sign Up | `public` | 200 | 18ms | 104ms | 1175ms | 167 | 48MB | **98** | **100** | **100** | **100** |
| `/sources` | Data Sources Catalog | `public` | 200 | 34ms | 140ms | 1532ms | 410 | 59MB | **97** | **100** | **100** | **100** |
| `/app/map` | Map Workbench (2D) | `standard_user` | 200 | 23ms | 172ms | 1765ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/map3d` | 3D Explorer | `standard_user` | 200 | 38ms | 180ms | 1800ms | 167 | 49MB | **96** | **100** | **100** | **100** |
| `/app/areas` | Areas & Precincts | `standard_user` | 200 | 47ms | 212ms | 1506ms | 132 | 48MB | **96** | **100** | **100** | **100** |
| `/app/projects` | Projects Workbench | `standard_user` | 200 | 15ms | 140ms | 1843ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/parcel/wcgp-1029` | Parcel Detail (5 Retreat Rd) | `standard_user` | 200 | 52ms | 204ms | 1899ms | 132 | 48MB | **96** | **100** | **100** | **100** |
| `/app/deals` | Deal Pipeline | `standard_user` | 200 | 16ms | 112ms | 1455ms | 167 | 49MB | **98** | **100** | **100** | **100** |
| `/app/tasks` | Tasks & Field Ops | `standard_user` | 200 | 26ms | 200ms | 1544ms | 132 | 49MB | **96** | **100** | **100** | **100** |
| `/app/analytics` | Spatial Analytics & BI | `standard_user` | 200 | 26ms | 156ms | 1681ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/compare` | Property Comparison | `standard_user` | 200 | 13ms | 116ms | 1517ms | 167 | 49MB | **98** | **100** | **100** | **100** |
| `/app/drawings` | Saved Drawings | `standard_user` | 200 | 44ms | 132ms | 1555ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/annotations` | Spatial Annotations | `standard_user` | 200 | 41ms | 144ms | 1580ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/bookmarks` | Bookmarks Library | `standard_user` | 200 | 15ms | 116ms | 1387ms | 167 | 49MB | **98** | **100** | **100** | **100** |
| `/app/watchlists` | Watchlists & Alerts | `standard_user` | 200 | 27ms | 128ms | 1315ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/saved-maps` | Saved Map Views | `standard_user` | 200 | 18ms | 136ms | 1430ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/tenant-dashboard` | Tenant Overview | `tenant_admin` | 200 | 16ms | 76ms | 1162ms | 167 | 49MB | **98** | **100** | **100** | **100** |
| `/app/team` | Team Members | `tenant_admin` | 200 | 22ms | 120ms | 1244ms | 167 | 49MB | **98** | **100** | **100** | **100** |
| `/app/roles` | Role Management | `tenant_admin` | 200 | 20ms | 132ms | 1390ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/permissions` | Permissions Matrix | `tenant_admin` | 200 | 41ms | 168ms | 1820ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/app/settings` | Organization Settings | `tenant_admin` | 200 | 46ms | 208ms | 2146ms | 132 | 51MB | **96** | **100** | **100** | **100** |
| `/app/data-status` | Data Health & Status | `tenant_admin` | 200 | 47ms | 208ms | 2302ms | 167 | 49MB | **96** | **100** | **100** | **100** |
| `/admin-dashboard` | Platform Admin Dashboard | `super_admin` | 200 | 40ms | 228ms | 1810ms | 167 | 49MB | **95** | **100** | **100** | **100** |
| `/admin-tenants` | Tenant Directory | `super_admin` | 200 | 20ms | 140ms | 1733ms | 167 | 49MB | **97** | **100** | **100** | **100** |
| `/admin-users` | Global User Registry | `super_admin` | 200 | 29ms | 152ms | 1656ms | 132 | 49MB | **97** | **100** | **100** | **100** |
| `/admin-roles` | Global Role Schemas | `super_admin` | 200 | 82ms | 236ms | 1701ms | 167 | 49MB | **95** | **100** | **100** | **100** |
| `/admin-impersonation-logs` | Impersonation Audit Logs | `super_admin` | 200 | 23ms | 144ms | 1930ms | 167 | 49MB | **97** | **100** | **100** | **100** |
