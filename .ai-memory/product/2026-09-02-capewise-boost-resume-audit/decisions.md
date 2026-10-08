# Architectural Decisions — CapeWise Boost Resume

1. **Retain Live Server on Port 3000**:
   - `server.ts` provides both Express API endpoints and Vite frontend bundling. `verify-all-flows.ts` requires the server running on port 3000 to validate auth tokens and API gates.
2. **Preserve Section 10 File Header Standard**:
   - All touched files must maintain Section 10 architectural headers (`FILE:`, `PURPOSE:`, `RESPONSIBILITIES:`, `ARCHITECTURE ROLE:`, `KEY ELEMENTS:`, `DEPENDENCIES:`, `DATA FLOW:`, `CHANGE NOTES:`, `AI AGENT NOTES:`).
3. **No Artificial Data or Bypass**:
   - All spatial tests must use valid real-world coordinates for Cape Town (e.g. `[18.4241, -33.9249]`) and reject Null Island (`[0, 0]`).
4. **Skill Optimization**:
   - Dynamically route tasks to specialized skills: GIS specialist, A11y, Performance, Security rules auditor, DevTools forensics.
