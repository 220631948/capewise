# Changed Files — CapeWise Suitability Studio & Cryptographic Dossier Wave

| File | Status | Description |
|---|---|---|
| `src/types/dossier.ts` | Created | Domain contracts for cryptographic dossier and verification certificates |
| `src/services/suitabilityDossierService.ts` | Created | Client-side service coordinating evaluation, PDF download, and hash verification |
| `server.ts` | Modified | Added `/api/planning/suitability/evaluate`, `/api/planning/dossier/generate`, `/api/planning/dossier/verify/:sha256` |
| `src/components/map/SpatialSuitabilityStudioDrawer.tsx` | Created | Interactive floating studio drawer with MCDA sliders, yield projector, and cryptographic dossier generator |
| `src/components/map/ContextualSpatialActionBar.tsx` | Modified | Added "Suitability & Dossier" action trigger on parcel selection |
| `src/components/map/RightDetailDrawer.tsx` | Modified | Added launch action into Suitability Studio from property details |
| `src/pages/app/MapPage.tsx` | Modified | Mounts `SpatialSuitabilityStudioDrawer` with parcel state synchronization |
