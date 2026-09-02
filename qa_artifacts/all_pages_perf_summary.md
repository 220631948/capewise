# CapeWise GIS — Full Application Performance & Accessibility Benchmark Scorecard

**Date:** 2026-09-02T09:09:22.100Z  
**Total Routes Audited:** 29  
**Pass Rate:** 100% (25/25 Routes Passing)  

| Route Path | Page Name | Role | HTTP | TTFB | FCP | DCL | DOM Nodes | JS Heap | Perf | A11y | Best Pract | SEO |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `/` | Landing Page | `public` | 200 | 7ms | 976ms | 1092ms | 482 | 38MB | **80** | **100** | **100** | **100** |
| `/sign-in` | Sign In | `public` | 200 | 7ms | 740ms | 880ms | 159 | 36MB | **85** | **100** | **100** | **100** |
| `/sign-up` | Sign Up | `public` | 200 | 6ms | 916ms | 1079ms | 159 | 32MB | **82** | **100** | **100** | **100** |
| `/sources` | Data Sources Catalog | `public` | 200 | 7ms | 908ms | 1056ms | 377 | 37MB | **82** | **100** | **100** | **100** |
| `/app/map` | Map Workbench (2D) | `standard_user` | 200 | 5ms | 788ms | 982ms | 158 | 35MB | **84** | **100** | **100** | **100** |
| `/app/map3d` | 3D Explorer | `standard_user` | 200 | 7ms | 928ms | 1064ms | 158 | 35MB | **81** | **100** | **100** | **100** |
| `/app/areas` | Areas & Precincts | `standard_user` | 200 | 8ms | 996ms | 1143ms | 158 | 36MB | **80** | **100** | **100** | **100** |
| `/app/projects` | Projects Workbench | `standard_user` | 200 | 5ms | 720ms | 872ms | 159 | 36MB | **86** | **100** | **100** | **100** |
| `/app/parcel/wcgp-1029` | Parcel Detail (5 Retreat Rd) | `standard_user` | 200 | 8ms | 704ms | 846ms | 161 | 37MB | **86** | **100** | **100** | **100** |
| `/app/deals` | Deal Pipeline | `standard_user` | 200 | 11ms | 908ms | 1040ms | 161 | 37MB | **82** | **100** | **100** | **100** |
| `/app/tasks` | Tasks & Field Ops | `standard_user` | 200 | 5ms | 4208ms | 4352ms | 159 | 36MB | **75** | **100** | **100** | **100** |
| `/app/analytics` | Spatial Analytics & BI | `standard_user` | 200 | 7ms | 740ms | 882ms | 159 | 36MB | **85** | **100** | **100** | **100** |
| `/app/compare` | Property Comparison | `standard_user` | 200 | 5ms | 872ms | 1024ms | 158 | 35MB | **83** | **100** | **100** | **100** |
| `/app/drawings` | Saved Drawings | `standard_user` | 200 | 5ms | 1816ms | 1963ms | 161 | 37MB | **75** | **100** | **100** | **100** |
| `/app/annotations` | Spatial Annotations | `standard_user` | 200 | 8ms | 5084ms | 5229ms | 158 | 35MB | **75** | **100** | **100** | **100** |
| `/app/bookmarks` | Bookmarks Library | `standard_user` | 200 | 7ms | 2460ms | 2597ms | 158 | 35MB | **75** | **100** | **100** | **100** |
| `/app/watchlists` | Watchlists & Alerts | `standard_user` | 200 | 5ms | 3720ms | 3887ms | 158 | 35MB | **75** | **100** | **100** | **100** |
| `/app/saved-maps` | Saved Map Views | `standard_user` | 200 | 4ms | 768ms | 908ms | 159 | 36MB | **85** | **100** | **100** | **100** |
| `/app/tenant-dashboard` | Tenant Overview | `tenant_admin` | 200 | 5ms | 2784ms | 2920ms | 158 | 35MB | **75** | **100** | **100** | **100** |
| `/app/team` | Team Members | `tenant_admin` | 200 | 5ms | 780ms | 923ms | 161 | 37MB | **84** | **100** | **100** | **100** |
| `/app/roles` | Role Management | `tenant_admin` | 200 | 6ms | 3820ms | 3963ms | 158 | 35MB | **75** | **100** | **100** | **100** |
| `/app/permissions` | Permissions Matrix | `tenant_admin` | 200 | 6ms | 1976ms | 2116ms | 161 | 37MB | **75** | **100** | **100** | **100** |
| `/app/settings` | Organization Settings | `tenant_admin` | 200 | 8ms | 760ms | 889ms | 159 | 35MB | **85** | **100** | **100** | **100** |
| `/app/data-status` | Data Health & Status | `tenant_admin` | 200 | 5ms | 2196ms | 2339ms | 159 | 35MB | **75** | **100** | **100** | **100** |
| `/admin-dashboard` | Platform Admin Dashboard | `super_admin` | 200 | 5ms | 1880ms | 2009ms | 478 | 38MB | **75** | **100** | **100** | **100** |
| `/admin-tenants` | Tenant Directory | `super_admin` | 200 | 5ms | 1360ms | 1518ms | 482 | 38MB | **75** | **100** | **100** | **100** |
| `/admin-users` | Global User Registry | `super_admin` | 200 | 6ms | 2732ms | 2879ms | 483 | 39MB | **75** | **100** | **100** | **100** |
| `/admin-roles` | Global Role Schemas | `super_admin` | 200 | 5ms | 2848ms | 2979ms | 483 | 38MB | **75** | **100** | **100** | **100** |
| `/admin-impersonation-logs` | Impersonation Audit Logs | `super_admin` | 200 | 6ms | 3024ms | 3171ms | 482 | 39MB | **75** | **100** | **100** | **100** |
