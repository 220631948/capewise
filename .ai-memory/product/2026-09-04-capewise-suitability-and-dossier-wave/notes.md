# Notes — CapeWise Suitability Studio & Cryptographic Dossier Wave

- `server.ts` uses `pdf-lib` and Node `crypto`. We can generate PDF documents directly in Express endpoints or in a dedicated service.
- The CoCT tax formula is single-sourced: residential taxable = max(0, valuation - 300,000) * 0.0063 / 12; commercial = valuation * 0.0126 / 12.
- `HousingSuitabilityService` exists in `src/services/planning/HousingSuitabilityService.ts` and can be invoked from both frontend and backend.
- The SHA-256 digest is calculated over the canonical JSON string of parcel attributes + suitability assessment to provide cryptographic immutability.
