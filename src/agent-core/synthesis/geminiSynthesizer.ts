/**
 * ============================================================
 * FILE: src/agent-core/synthesis/geminiSynthesizer.ts
 * PURPOSE:
 *   Citation-enforced streaming Gemini synthesis stage for agent-core.
 *   Consumes PII-scrubbed text and JSON step outputs, streams
 *   incremental reasoning tokens via onToken, and enforces Tier-0/1
 *   evidence citation rules (D9).
 * ============================================================
 */

import type { AgentSynthesisInput } from '../types';
import { getGroundedEvidence } from './d9Grounding';

const SYNTHESIS_SYSTEM_PROMPT = `
You are the CapeWise Geospatial Evidence Synthesizer for the City of Cape Town, South Africa.
Your job is to synthesize structured tool outputs (both text and JSON) into a clear, concise, analyst-grade answer.

STRICT EVIDENCE RULES (D9):
1. Cite Tier-0 (computed) and Tier-1 (open data) evidence IDs inline using [evidence_id] whenever stating facts.
2. NEVER state numeric valuations, zoning codes, land areas, or coordinates unless backed by Tier-0 or Tier-1 evidence in the provided evidence list.
3. If no Tier-0 or Tier-1 evidence is available, explicitly state that no verified municipal records were returned and refuse to invent figures.
4. Consume and summarize JSON-only tool outputs (such as feature collections, attributes, or risk objects) into plain prose.
5. Do NOT include any owner names, ID numbers, or private financial details.
6. Keep the response concise (2-5 sentences or tight bullet points). Do not append a Sources or Advisory footer; the runtime appends those canonically.
`;

export async function synthesizeWithGemini(
  input: AgentSynthesisInput,
  apiKey?: string
): Promise<string | null> {
  if (input.signal?.aborted) {
    const abortErr = new Error('Agent synthesis aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const resolvedKey =
    apiKey ||
    (typeof process !== 'undefined' && process.env
      ? process.env.GEMINI_API_KEY
      : undefined);

  if (!resolvedKey) {
    return null;
  }

  try {
    const { GoogleGenAI } = await import('@google/genai');
    if (input.signal?.aborted) {
      const abortErr = new Error('Agent synthesis aborted');
      abortErr.name = 'AbortError';
      throw abortErr;
    }

    const ai = new GoogleGenAI({
      apiKey: resolvedKey,
      httpOptions: {
        headers: {
          'User-Agent': 'capewise-agent-synthesizer',
        },
      },
    });

    const grounded = getGroundedEvidence(input.evidence);
    const compactSteps = input.stepResults.map((step) => ({
      stepId: step.stepId,
      toolName: step.toolName,
      ok: step.ok,
      error: step.error,
      content: step.result?.content ?? [],
    }));
    const compactEvidence = input.evidence.map((ev) => ({
      id: ev.id,
      tier: ev.tier,
      source: ev.source,
      toolName: ev.toolName,
      confidence: ev.confidence,
      assertions: ev.assertions,
    }));

    const historyBlock =
      input.conversationHistory && input.conversationHistory.length > 0
        ? `Prior Conversation:\n${input.conversationHistory
            .slice(-6)
            .map((t) => `${t.role}: ${t.content.slice(0, 400)}`)
            .join('\n')}\n\n`
        : '';

    const workingParcelsBlock =
      input.workingParcelIds && input.workingParcelIds.length > 0
        ? `Active Working Parcel IDs: ${input.workingParcelIds.slice(0, 50).join(', ')}\n\n`
        : '';

    const userPrompt =
      `User Query: ${input.query}\n\n` +
      historyBlock +
      workingParcelsBlock +
      `Grounded Evidence Count (Tier 0/1): ${grounded.length}\n` +
      `Evidence Items:\n${JSON.stringify(compactEvidence).slice(0, 8000)}\n\n` +
      `Executed Step Outputs (PII-scrubbed):\n${JSON.stringify(compactSteps).slice(0, 14000)}\n\n` +
      `Write a grounded synthesis citing relevant Tier-0/1 evidence IDs.`;

    const stream = await ai.models.generateContentStream({
      model: 'gemini-3-flash-preview',
      contents: userPrompt,
      config: {
        abortSignal: input.signal,
        systemInstruction: SYNTHESIS_SYSTEM_PROMPT,
      },
    });

    let fullText = '';
    for await (const chunk of stream) {
      if (input.signal?.aborted) {
        const abortErr = new Error('Agent synthesis aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const token = chunk.text ?? '';
      if (token.length > 0) {
        fullText += token;
        await input.onToken?.(token);
      }
    }

    const trimmed = fullText.trim();
    return trimmed.length > 0 ? trimmed : null;
  } catch (err) {
    if (input.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    return null;
  }
}
