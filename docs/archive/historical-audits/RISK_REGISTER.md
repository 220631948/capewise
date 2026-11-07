<!--
FILE: docs/archive/historical-audits/RISK_REGISTER.md
PURPOSE: Historical or superseded documentation retained as evidence, not current instruction.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# Risk Register — CapeWise Urban Property Intelligence

> Authoritative risk ledger for the CapeWise repo. Table format; severity
> High/Medium/Low. Reconciled 2026-09-13.

| ID | Risk | Severity | Mitigation / Status |
|---|---|---|---|
| R-1 | Gemini quota burn on ungated legacy `/api/gemini` routes | High | Mitigated/closed 2026-09-14: `chat`/`insights` ID-token gated with client token forwarding + guest local fallbacks; `parseQuery` intentionally public (cheap model + limiter + validation). |
| R-2 | OpenAQ measured station coverage across CoCT is sparse | Medium | Modelled Open-Meteo (CAMS) base is always available; measured merged only within ~10km. |
| R-3 | Prompt injection via client-leaked evidence history | Medium | Mitigated by server-derive summary (evidence pack assembled server-side); Facts/Interpretation split retained. |
| R-4 | Google Solar `dataLayers` cache-retention ToS | Medium | Mitigated by 25-day refresh + pilot scope (CBD + 2 suburbs). |
| R-5 | StatsSA ward join staleness | Low | Demographics used as summary-fuel only (no dedicated UI). |