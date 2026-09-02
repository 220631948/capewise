# CapeWise GIS — Full Application Performance & Accessibility Benchmark Scorecard

**Date:** 2026-09-02T10:28:10.368Z  
**Total Routes Audited:** 29  
**Pass Rate:** 100% (25/25 Routes Passing)  

| Route Path | Page Name | Role | HTTP | TTFB | FCP | DCL | DOM Nodes | JS Heap | Perf | A11y | Best Pract | SEO |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `/` | Landing Page | `public` | 200 | 21ms | 920ms | 1320ms | 476 | 36MB | **82** | **100** | **100** | **100** |
| `/sign-in` | Sign In | `public` | 200 | 16ms | 812ms | 1231ms | 157 | 35MB | **84** | **100** | **100** | **100** |
| `/sign-up` | Sign Up | `public` | 200 | 19ms | 964ms | 1219ms | 157 | 32MB | **81** | **100** | **100** | **100** |
| `/sources` | Data Sources Catalog | `public` | 200 | 20ms | 836ms | 1585ms | 376 | 37MB | **83** | **100** | **100** | **100** |
| `/app/map` | Map Workbench (2D) | `standard_user` | 200 | 25ms | 4284ms | 4697ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/map3d` | 3D Explorer | `standard_user` | 200 | 25ms | 948ms | 1733ms | 157 | 35MB | **81** | **100** | **100** | **100** |
| `/app/areas` | Areas & Precincts | `standard_user` | 200 | 19ms | 1076ms | 1792ms | 157 | 35MB | **78** | **100** | **100** | **100** |
| `/app/projects` | Projects Workbench | `standard_user` | 200 | 36ms | 1752ms | 2195ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/parcel/wcgp-1029` | Parcel Detail (5 Retreat Rd) | `standard_user` | 200 | 36ms | 864ms | 1749ms | 157 | 35MB | **83** | **100** | **100** | **100** |
| `/app/deals` | Deal Pipeline | `standard_user` | 200 | 19ms | 1244ms | 1772ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/tasks` | Tasks & Field Ops | `standard_user` | 200 | 13ms | 1900ms | 2294ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/analytics` | Spatial Analytics & BI | `standard_user` | 200 | 15ms | 888ms | 1819ms | 157 | 35MB | **82** | **100** | **100** | **100** |
| `/app/compare` | Property Comparison | `standard_user` | 200 | 21ms | 3168ms | 3703ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/drawings` | Saved Drawings | `standard_user` | 200 | 23ms | 6952ms | 7357ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/annotations` | Spatial Annotations | `standard_user` | 200 | 14ms | 5404ms | 5794ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/bookmarks` | Bookmarks Library | `standard_user` | 200 | 18ms | 4864ms | 5312ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/watchlists` | Watchlists & Alerts | `standard_user` | 200 | 11ms | 3020ms | 3415ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/saved-maps` | Saved Map Views | `standard_user` | 200 | 16ms | 4432ms | 4895ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/tenant-dashboard` | Tenant Overview | `tenant_admin` | 200 | 12ms | 1568ms | 2036ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/team` | Team Members | `tenant_admin` | 200 | 18ms | 2048ms | 2451ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/roles` | Role Management | `tenant_admin` | 200 | 44ms | 1772ms | 2243ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/permissions` | Permissions Matrix | `tenant_admin` | 200 | 27ms | 3900ms | 4275ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/settings` | Organization Settings | `tenant_admin` | 200 | 20ms | 5128ms | 5542ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/app/data-status` | Data Health & Status | `tenant_admin` | 200 | 25ms | 3240ms | 3663ms | 157 | 35MB | **75** | **100** | **100** | **100** |
| `/admin-dashboard` | Platform Admin Dashboard | `super_admin` | 200 | 18ms | 2312ms | 2643ms | 476 | 37MB | **75** | **100** | **100** | **100** |
| `/admin-tenants` | Tenant Directory | `super_admin` | 200 | 20ms | 3056ms | 3414ms | 476 | 36MB | **75** | **100** | **100** | **100** |
| `/admin-users` | Global User Registry | `super_admin` | 200 | 17ms | 1248ms | 1779ms | 476 | 37MB | **75** | **100** | **100** | **100** |
| `/admin-roles` | Global Role Schemas | `super_admin` | 200 | 14ms | 3648ms | 4010ms | 476 | 36MB | **75** | **100** | **100** | **100** |
| `/admin-impersonation-logs` | Impersonation Audit Logs | `super_admin` | 200 | 18ms | 4364ms | 4769ms | 476 | 37MB | **75** | **100** | **100** | **100** |
