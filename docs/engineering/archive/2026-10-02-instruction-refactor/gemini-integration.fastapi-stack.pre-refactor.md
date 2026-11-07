<!--
FILE: docs/engineering/archive/2026-10-02-instruction-refactor/gemini-integration.fastapi-stack.pre-refactor.md
PURPOSE: Engineering baseline, checklist, or governance document.
LAST-VERIFIED: 2026-11-06
CHANGE NOTES: Added slim documentation header per docs/AGENTS.md header requirement; no content changed.
-->

# AI Integrations & Intelligence Layer

## 1. Overview
The **AI Intelligence Layer** within the CapeWise platform augments traditional GIS data with deep generative reasoning. It translates complex municipal valuation data, zoning by-laws, and comparable sales matrices into actionable human-readable insights. 

As requested, the integration relies heavily on the **Gemini @google/genai SDK** via the Server-Side FastAPI proxy, utilizing advanced models tailored to distinct cognitive loads.

## 2. Core Model Architecture

### A. Gemini 3.1 Pro (High Thinking Mode)
*   **Model String:** `models/gemini-3.1-pro-preview`
*   **Use Case:** Highly complex zoning analyses, urban planning compliance reports, and intricate structural audits of multi-polygon spatial conflicts.
*   **Configuration:** `thinkingLevel` set to `ThinkingLevel.HIGH` to ensure maximum reasoning depth for regulatory and financial queries. *No `maxOutputTokens` restriction.*

### B. Gemini 3.5 Flash (Search Grounded)
*   **Model String:** `models/gemini-3.5-flash`
*   **Use Case:** Rapid extraction, live web data synthesis, up-to-date market trends, and real-time municipal policy verification.
*   **Configuration:** Enforced use of the `googleSearch` tool integration to guarantee temporal accuracy (preventing hallucinations on fluctuating interest rates or zoning law amendments).

## 3. Strict Backend Execution Policy
> **CRITICAL SECURITY MANDATE:** AI API interactions MUST occur purely on the server (FastAPI/Python or Laravel/PHP). The `GEMINI_API_KEY` must never be exposed to the Next.js browser bundle (`VITE_` or `NEXT_PUBLIC_` prefixes are strictly forbidden). 

The Next.js client passes a spatial payload (e.g., a GeoJSON intersection result) to the FastAPI backend, which constructs the prompt, injects the system instructions, queries Gemini, and returns structured JSON to the client.

## 4. Implementation Specifications (FastAPI/Python)

### A. High Reasoning Prompting (Gemini 3.1 Pro)

For deep regulatory compliance checks, we utilize the high thinking capability.

```python
# spatial_service/ai_engine.py
from google import genai
from google.genai import types
import os

client = genai.Client(api_key=os.environ.get("GEMINI_API_KEY"))

def generate_zoning_feasibility_report(parcel_data: dict, intersecting_zones: list):
    system_instruction = """
    You are CapeWise-GPT, a Principal GIS Architect and Urban Planner for the City of Cape Town.
    Analyze the provided ERF property data against the intersecting municipal zoning schemes.
    Identify compliance risks, maximum yield potential (Floor Factor), and statutory valuation impacts.
    """
    
    prompt = f"""
    Evaluate development feasibility for this parcel.
    Target Parcel: {parcel_data}
    Zoning Overlays: {intersecting_zones}
    """
    
    response = client.models.generate_content(
        model='gemini-3.1-pro-preview',
        contents=prompt,
        config=types.GenerateContentConfig(
            system_instruction=system_instruction,
            thinking_config=types.ThinkingConfig(thinking_budget_tokens=2048), # Enable reasoning
            response_mime_type="application/json",
            response_schema=types.Schema(
                type=types.Type.OBJECT,
                properties={
                    "feasibility_score": types.Schema(type=types.Type.INTEGER),
                    "regulatory_risks": types.Schema(type=types.Type.ARRAY, items=types.Schema(type=types.Type.STRING)),
                    "executive_summary": types.Schema(type=types.Type.STRING)
                },
                required=["feasibility_score", "regulatory_risks", "executive_summary"]
            )
        )
    )
    
    return response.text # Returns validated JSON string
```

### B. Search Grounding (Gemini 3.5 Flash)

For queries requiring up-to-the-minute external context (e.g., recent news affecting a suburb's property value).

```python
def fetch_live_market_context(suburb_name: str):
    prompt = f"What are the most recent real estate development news, infrastructure projects, or crime statistics reported in {suburb_name}, Cape Town over the last 6 months?"
    
    response = client.models.generate_content(
        model='gemini-3.5-flash',
        contents=prompt,
        config=types.GenerateContentConfig(
            tools=[{"google_search": {}}], # Enable Google Search Grounding
            temperature=0.2
        )
    )
    
    return {
        "summary": response.text,
        "search_sources": [chunk.web_uri for chunk in response.candidates[0].grounding_metadata.grounding_chunks]
    }
```

## 5. Local AI Fallback (Ollama)
In adherence to the **local-first** architecture, environments operating without internet access or strict data-privacy requirements (where municipal data cannot leave the private network) will utilize **Ollama**.
*   **Model Strategy:** `llama3` or `mistral` deployed locally within the docker-compose stack.
*   **Integration:** FastAPI routes use a conditional check: If `GEMINI_API_KEY` is present, route to Google GenAI. If absent, route the payload to the local `http://ollama:11434/api/generate` endpoint.

## 6. Next Actions
*   Create the `/api/ai/zoning-report` FastAPI route integrating the `gemini-3.1-pro-preview` model function.
*   Configure the local `.env.example` to define dummy API keys, explicitly documenting the server-only security constraint.
