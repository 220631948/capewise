<!--
FILE: docs/architecture/gods-eye-view-evidence-matrix.md
PURPOSE: System or integration architecture document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# God's Eye View — Evidence Matrix

| Finding | Source | URL/File | Evidence | Confidence | CapeWise Impact |
| ------- | ------ | -------- | -------- | ---------- | --------------- |
| Code is MIT; third-party data/assets excluded | Repository | `LICENSE` FILE | Explicit carve-out note appended to MIT license | HIGH | Must not treat any GEV data as MIT |
| Stack = vanilla JS + CesiumJS + Vite | Repository | `package.json` | deps: cesium ^1.124, vite ^6; no framework | HIGH | Reference only; CapeWise stays MapLibre |
| 13 layers, 11 keyless | Repository | `README.md` | Layer + auth table (🟢/🟡/🔴) | HIGH | Layer-registry pattern to study |
| Server-side proxy for private-key APIs | Repository | `README.md`, `SECURITY.md` | "Every API touching a private key is brokered through a hardened server-side proxy" | HIGH | Direct adopt for CapeWise secret brokering |
| Trusted server / untrusted client split | DeepWiki | `deepwiki.com/.../2.5-security-model...` | Security page (indexed `880a672b`) | MEDIUM (stale) | Adoptable pattern, verify current impl |
| Client-exposed vs server-side secrets | DeepWiki | same | Secret Handling Strategy section | MEDIUM | Directly adoptable taxonomy |
| TeleGeography is CC BY-NC-SA (non-commercial) | Repository | `DATA_SOURCES.md`, `LICENSE` | Explicit "delete for commercial use" | HIGH | CapeWise: do not bundle; find ODbL/alternate |
| FIRMS fires now live proxy, needs MAP_KEY | Repository | `DATA_SOURCES.md` | Snapshot removed 2026-07-16; `/api/firms` 30-min cache | HIGH | SA fire layer must use SAWS/CSIR + keyless |
| Overpass rotates 4 mirrors, rejects cached refusals | Repository | commit `973b4e1` | 2026-09-03 commit message/PR #173 | HIGH | Robust-fetch pattern to reimplement in CapeWise |
| DeepWiki indexed 2026-08-24, main is 2026-09-05 | DeepWiki vs Repo | DeepWiki footer vs `list_commits` | "Last indexed 24 August 2026 (880a67)" | HIGH | Drift: DeepWiki not current truth |
| Esri World Imagery keyless default basemap | Repository | `README.md`, `DATA_SOURCES.md` | Basemap ladder + Esri entry | HIGH | CapeWise can reuse keyless Esri World Imagery for SA satellite |
| Terrain via keyless Re:Earth + EGM96 fallback | Repository | `DATA_SOURCES.md`, `src/mapStackController.js` | quantized-mesh ellipsoid + geoid fallback | HIGH | INSPIRE for CapeWise terrain/elevation |
| CCTV poses are estimated priors (not real) | Repository | `README.md` | "poses are estimated priors you calibrate" | HIGH | CapeWise: don't present camera coverage as fact |
| Traffic is simulated unless TomTom keyed | Repository | `README.md`, `DATA_SOURCES.md` | "Simulated vehicles… 20K free tiles/mo" | HIGH | CapeWise: use open SA road flow data if needed |
| Detection overlay = screen-space bounding boxes | DeepWiki | `/4.1-detection-overlay-(panoptic-detection)` | title indicates rendering, not inference | MEDIUM | Reject (no real recognition) |
| Shader modes exist (NVG/FLIR/CRT/Noir/Anime/Snow) | DeepWiki | `/5.1-shader-modes...` | title | MEDIUM | Reject for CapeWise (entertainment) |
| Voice/OpenAI integration exists | Repository | `README.md` | OpenAI Realtime, $ caps, 28 tools | HIGH | Reject (open-source property GIS ≠ voice agent) |
| No South African data sources | Repository | `DATA_SOURCES.md` | All sources are global/US/UK | HIGH | CapeWise affords net-new SA sourcing |

**Confidence:** HIGH = repository-confirmed. MEDIUM = DeepWiki/README-documented, current manifest not examined in full. LOW = inference.
