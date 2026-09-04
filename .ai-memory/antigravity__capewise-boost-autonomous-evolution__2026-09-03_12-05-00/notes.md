# Notes — CapeWise Autonomous Product Evolution

- Repository: CapeWise GIS & Property Intelligence (`firebase-project`)
- Node/Vite stack with React 19, Tailwind CSS 4, MapLibre GL 5.24, Turf.js 7.3, @dnd-kit
- Key architectural boundaries:
  - EPSG:4326 for storage, APIs, Turf analytics (Null-Island guard [0,0] rejected)
  - EPSG:3857 for MapLibre visual viewport rendering
  - 10-stage deal pipeline: lead, qualified, site_analysis, due_diligence, valuation, negotiation, offer, under_contract, closed, lost
  - Mandatory documentation headers required on every file create/edit per AGENTS.md Sec.10
  - Design tokens from `src/index.css`: surface-*, primary-*, state-* only
