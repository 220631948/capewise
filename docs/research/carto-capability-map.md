<!--
FILE: docs/research/carto-capability-map.md
PURPOSE: Research or feasibility document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# CARTO Capability Map — CapeWise Integration

> **Generated:** 2026-09-06 | **CARTO subscription:** ~9 months remaining
> **Hypothesis (D5):** CARTO = specialized geospatial engine; CapeWise = system of record

## 1. CARTO MCP Server

- **Endpoint:** `https://<region>.api.carto.com/mcp/<account_id>` (OAuth M2M token)
- **Auth:** `AUTHORIZATION_TYPE=oauth` in `.env.local`; `CLIENT_ID` / `CLIENT_SECRET` / `WORKSPACE_ID`
- **Switch:** Org-level "CARTO AI" toggle must be enabled

## 2. Available MCP Tool Categories

### Explorer Tools (read-only discovery)
| Category | Tools | CapeWise Use |
|---|---|---|
| List tables | `list_tables`, `describe_table` | Expose BQ spatial tables to agent |
| Query SQL | `execute_query` (read-only) | Run spatial SQL against BQ |
| Schema info | `get_columns`, `get_table_stats` | Feed agent metadata for tool input schemas |

### Connector Tools (CARTO Cloud)
| Tool | Function | CapeWise Use |
|---|---|---|
| `create_connection` | Register BQ/Snowflake/etc. | Connect CapeWise BQ datasets |
| `list_connections` | Show active connectors | Audit connections |

### Builder Map Tools (write)
| Tool | Function | CapeWise Use |
|---|---|---|
| `create_map` | Create CARTO Builder map | Spatial analysis visualization |
| `update_map` | Modify layers/style/popups | Dynamic layer updates from agent |
| `publish_map` | Share map URL | Deliver analysis results as shareable link |

### Workflow Tools (write + publish as MCP tools)
| Tool | Function | CapeWise Use |
|---|---|---|
| `create_workflow` | DAG-based no-code pipeline | Composable spatial analysis recipes |
| `publish_as_mcp_tool` | Expose workflow as MCP tool | Agent can invoke CARTO workflows as native tools |

## 3. CARTO BQ Spatial Tables (potential)

These BQ datasets could be exposed via CARTO to the agent:

| Dataset | BQ Table | Geometry | Agent Use |
|---|---|---|---|
| CoCT Parcels | `{project}.{dataset}.cct_parcels` | Polygon | Parcel lookup, spatial joins |
| CoCT Valuations | `{project}.{dataset}.cct_valuations` | Point/Erf | Valuation queries |
| CoCT Zoning | `{project}.{dataset}.cct_zoning` | Polygon | Zoning classification |
| Service Requests | `{project}.{dataset}.cct_service_requests` | Point | Complaint clustering |
| Properties (CapeWise) | `{project}.{dataset}.properties` | Point | App's property data |

## 4. CARTO Spatial Analysis Capabilities (via SQL)

CARTO BQ functions available for agent tool invocation:

```sql
-- Buffer analysis
SELECT STBuffer(geom, 500, 'meters') FROM parcels WHERE ...;

-- Nearest neighbor
SELECT * FROM parcels
ORDER BY STDistance(geom, ST_GeomPoint(-33.92, 18.42)) LIMIT 10;

-- Spatial joins
SELECT p.*, z.ZONE_DESC
FROM parcels p JOIN zoning z ON ST_Intersects(p.geom, z.geom);

-- Aggregation within area
SELECT COUNT(*), AVG(MARKET_VALUE_ZAR)
FROM parcels
WHERE ST_Within(geom, STBuffer(ST_GeomPoint(-33.92, 18.42), 1000, 'meters'));
```

## 5. Integration Architecture

```
CapeWise Agent Loop
    │
    ├── Native tools (agent-core)
    │   ├── cct_parcels (via /api/proxy → CoCT ODP)
    │   ├── spatial_buffer (via Turf.js)
    │   └── evidence_compile (in-memory)
    │
    └── CARTO MCP tools (via MCP client)
        ├── execute_query → BQ spatial SQL
        ├── create_workflow → composable analysis
        └── publish_as_mcp_tool → expose CARTO workflows
```

## 6. Cost Considerations

- **CARTO Queries:** Metered per BQ slot usage; conservative SQL = lower cost
- **CARTO Workflows:** Published as agent tools = zero additional cost to invoke
- **Agent queries:** Must enforce budget guardrails (D10: per-tenant estimator)
- **STAC/COG (GEE replacement):** Free from public catalogs; no CARTO cost

## 7. Blockers / Prerequisites

1. **CARTO AI toggle** — must be enabled at org level before MCP tools work
2. **M2M OAuth credentials** — need CLIENT_ID, CLIENT_SECRET, WORKSPACE_ID in `.env.local`
3. **BQ connector** — must be configured in CARTO to access CapeWise BQ datasets
4. **No current CARTO integration exists** — Phase 1 scaffold must add `@modelcontextprotocol/sdk` and MCP client
