# CapeWise GIS — Full Application Performance & Accessibility Benchmark Scorecard

**Date:** 2026-09-02T11:15:45.657Z  
**Total Routes Audited:** 29  
**Pass Rate:** 100% (25/25 Routes Passing)  

| Route Path | Page Name | Role | HTTP | TTFB | FCP | DCL | DOM Nodes | JS Heap | Perf | A11y | Best Pract | SEO |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `/` | Landing Page | `public` | 200 | 9ms | 948ms | 1161ms | 476 | 37MB | **81** | **100** | **100** | **100** |
| `/sign-in` | Sign In | `public` | 200 | 11ms | 728ms | 922ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/sign-up` | Sign Up | `public` | 200 | 9ms | 760ms | 941ms | 157 | 32MB | **85** | **100** | **100** | **100** |
| `/sources` | Data Sources Catalog | `public` | 200 | 9ms | 772ms | 995ms | 376 | 37MB | **85** | **100** | **100** | **100** |
| `/app/map` | Map Workbench (2D) | `standard_user` | 200 | 11ms | 768ms | 943ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/map3d` | 3D Explorer | `standard_user` | 200 | 11ms | 716ms | 893ms | 157 | 36MB | **86** | **100** | **100** | **100** |
| `/app/areas` | Areas & Precincts | `standard_user` | 200 | 9ms | 732ms | 903ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/projects` | Projects Workbench | `standard_user` | 200 | 9ms | 764ms | 929ms | 157 | 35MB | **85** | **100** | **100** | **100** |
| `/app/parcel/wcgp-1029` | Parcel Detail (5 Retreat Rd) | `standard_user` | 200 | 15ms | 840ms | 995ms | 157 | 35MB | **83** | **100** | **100** | **100** |
| `/app/deals` | Deal Pipeline | `standard_user` | 200 | 9ms | 836ms | 1014ms | 157 | 35MB | **83** | **100** | **100** | **100** |
| `/app/tasks` | Tasks & Field Ops | `standard_user` | 200 | 8ms | 748ms | 897ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/analytics` | Spatial Analytics & BI | `standard_user` | 200 | 7ms | 752ms | 929ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/compare` | Property Comparison | `standard_user` | 200 | 12ms | 796ms | 974ms | 157 | 35MB | **84** | **100** | **100** | **100** |
| `/app/drawings` | Saved Drawings | `standard_user` | 200 | 9ms | 752ms | 898ms | 157 | 35MB | **85** | **100** | **100** | **100** |
| `/app/annotations` | Spatial Annotations | `standard_user` | 200 | 8ms | 748ms | 960ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/bookmarks` | Bookmarks Library | `standard_user` | 200 | 9ms | 740ms | 944ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/watchlists` | Watchlists & Alerts | `standard_user` | 200 | 7ms | 808ms | 1004ms | 157 | 35MB | **84** | **100** | **100** | **100** |
| `/app/saved-maps` | Saved Map Views | `standard_user` | 200 | 7ms | 776ms | 940ms | 157 | 35MB | **84** | **100** | **100** | **100** |
| `/app/tenant-dashboard` | Tenant Overview | `tenant_admin` | 200 | 9ms | 736ms | 926ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/team` | Team Members | `tenant_admin` | 200 | 8ms | 816ms | 997ms | 157 | 36MB | **84** | **100** | **100** | **100** |
| `/app/roles` | Role Management | `tenant_admin` | 200 | 8ms | 740ms | 934ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/permissions` | Permissions Matrix | `tenant_admin` | 200 | 7ms | 756ms | 917ms | 157 | 36MB | **85** | **100** | **100** | **100** |
| `/app/settings` | Organization Settings | `tenant_admin` | 200 | 9ms | 872ms | 1052ms | 157 | 35MB | **83** | **100** | **100** | **100** |
| `/app/data-status` | Data Health & Status | `tenant_admin` | 200 | 11ms | 832ms | 1028ms | 157 | 36MB | **83** | **100** | **100** | **100** |
| `/admin-dashboard` | Platform Admin Dashboard | `super_admin` | 200 | 8ms | 784ms | 966ms | 476 | 38MB | **84** | **100** | **100** | **100** |
| `/admin-tenants` | Tenant Directory | `super_admin` | 200 | 8ms | 872ms | 1059ms | 476 | 38MB | **83** | **100** | **100** | **100** |
| `/admin-users` | Global User Registry | `super_admin` | 200 | 9ms | 2784ms | 2948ms | 476 | 38MB | **75** | **100** | **100** | **100** |
| `/admin-roles` | Global Role Schemas | `super_admin` | 200 | 7ms | 780ms | 969ms | 476 | 38MB | **84** | **100** | **100** | **100** |
| `/admin-impersonation-logs` | Impersonation Audit Logs | `super_admin` | 200 | 6ms | 4568ms | 4752ms | 476 | 37MB | **75** | **100** | **100** | **100** |
