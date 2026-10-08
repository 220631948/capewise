# Notes & Forensic Observations
- Initial prompt reported errors:
  1. POST /api/maps/session -> 404 Not Found
  2. Firestore permission denied on quotaUsage and custom map presets (hardcoded tenant_coct_statutory vs tenant_companya)
  3. React render side effects in mapsDiagnostics.ts / use-debounce.js
  4. Vector tile issues with maptiles.westerncape.gov.za
