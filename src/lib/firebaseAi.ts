/**
 * ============================================================
 * FILE: src/lib/firebaseAi.ts
 * PURPOSE:
 *   Dual-AI architecture for CapeWise GIS Copilot.
 *   Provides two distinct AI pathways: Firebase AI Logic SDK (on-device
 *   Gemini Nano / cloud) and the /api/gemini server-side proxy fallback.
 *
 * RESPONSIBILITIES:
 *   - Initialize Firebase AI Logic SDK with GoogleAIBackend
 *   - Execute on-device Gemini Nano inference when supported by browser
 *   - Route cloud inference through proxy or Firebase AI backend
 *   - Provide connectivity validation without throwing unhandled errors
 *
 * ARCHITECTURE ROLE:
 *   Core AI client service consumed by GIS Agent, Market Chat, and
 *   Spatial Command Bar across the CapeWise application.
 *
 * KEY ELEMENTS:
 *   - firebaseAi
 *   - FirebaseAiOptions, FirebaseAiResponse, AIProvider
 *   - validateFirebaseAiConnection
 *
 * DEPENDENCIES:
 *   - firebase/ai (getAI, getGenerativeModel, GoogleAIBackend)
 *   - @/lib/firebase (app, db), firebase/firestore
 *
 * DATA FLOW:
 *   Input:
 *     Prompts, system instructions, generation config
 *   Output:
 *     Generated text responses, structured JSON spatial analytics
 *
 * CHANGE NOTES:
 *   - 2026-12-28 SECURITY: Restricted Firebase AI Logic SDK calls strictly to
 *     InferenceMode.ONLY_ON_DEVICE (local Gemini Nano only). Removed direct
 *     browser-to-cloud Gemini fallback so all cloud inference routes through
 *     the server-scrubbed /api/gemini Express proxy.
 *   - 2026-12-21 SECURITY: Guarded syncConfigToFirestore() behind verified
 *     super_admin custom claims so non-super-admin browsers never attempt to
 *     write global /ai_configurations/default.
 *   - Dual-AI path preserves backward compatibility with /api/gemini proxy
 *   - 2026-09-04: Updated boot connectivity validation to log offline state
 *     as info instead of error to satisfy zero-console-issue mandate.
 *
 * AI AGENT NOTES:
 *   - Never invoke cloud Gemini directly from the browser (ONLY_ON_DEVICE only).
 *   - All cloud inference must fall back to /api/gemini so server-side POPIA
 *     scrubbing runs before any prompt reaches Google Cloud.
 * ============================================================
 */
import { app, auth, db } from '@/lib/firebase';
import { doc, getDocFromServer } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
} from 'firebase/ai';
import type { HybridParams } from 'firebase/ai';

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type AiProvider = 'firebase-ai' | 'proxy';

export interface FirebaseAiOptions {
  provider: 'Gemini Developer API';
  mode: 'prefer_on_device' | 'cloud_only';
  defaultModel: 'gemini-2.5-flash' | 'gemini-2.5-flash-lite';
  onDeviceFallbackEnabled: boolean;
}

export interface GenerateOptions {
  /** Which AI pathway to use. Defaults to 'proxy'. */
  provider?: AiProvider;
  systemInstruction?: string;
  /** Model override (proxy path). */
  model?: string;
  /** Streaming flag. */
  stream?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// PATH A — Firebase AI Logic SDK (Strictly On-Device Gemini Nano Only)
// ─────────────────────────────────────────────────────────────────────────────

/** Lazily initialised Firebase AI instance (avoids cold-start crashes). */
let _firebaseAiInstance: ReturnType<typeof getAI> | null = null;

function getFirebaseAiInstance() {
  if (!_firebaseAiInstance) {
    try {
      _firebaseAiInstance = getAI(app, { backend: new GoogleAIBackend() });
      console.log('[FirebaseAI/SDK] Firebase AI Logic service initialised (on-device only).');
    } catch (err) {
      console.error('[FirebaseAI/SDK] Failed to initialise Firebase AI Logic service:', err);
      throw err;
    }
  }
  return _firebaseAiInstance;
}

/**
 * Build a strictly on-device model config for Firebase AI Logic SDK.
 * Never configures direct cloud inference so browser traffic cannot
 * bypass server-side POPIA scrubbing on /api/gemini.
 */
export function buildOnDeviceModelConfig(): HybridParams {
  return {
    mode: InferenceMode.ONLY_ON_DEVICE,
    onDeviceParams: {},
  };
}

/**
 * Generate text via the Firebase AI Logic SDK (PATH A).
 * Strictly runs on-device Gemini Nano (`InferenceMode.ONLY_ON_DEVICE`); throws
 * if unavailable so callers fall back to the scrubbed `/api/gemini` proxy.
 */
async function generateViaFirebaseAiSdk(
  prompt: string,
): Promise<string> {
  const ai = getFirebaseAiInstance();
  const modelConfig = buildOnDeviceModelConfig();
  const model = getGenerativeModel(ai, modelConfig);

  console.log(`[FirebaseAI/SDK] Generating on-device (mode: ${modelConfig.mode})...`);
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * Streaming generate via the Firebase AI Logic SDK (PATH A).
 * Strictly runs on-device Gemini Nano (`InferenceMode.ONLY_ON_DEVICE`); throws
 * if unavailable so callers fall back to the scrubbed `/api/gemini` proxy.
 */
async function* streamViaFirebaseAiSdk(
  prompt: string,
): AsyncGenerator<string> {
  const ai = getFirebaseAiInstance();
  const modelConfig = buildOnDeviceModelConfig();
  const model = getGenerativeModel(ai, modelConfig);

  console.log(`[FirebaseAI/SDK] Streaming on-device (mode: ${modelConfig.mode})...`);
  const result = await model.generateContentStream(prompt);

  for await (const chunk of result.stream) {
    yield chunk.text();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PATH B — Server Proxy (POPIA-scrubbed Express /api/gemini endpoint)
// ─────────────────────────────────────────────────────────────────────────────

async function buildProxyHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
  } catch {
    // Unauthenticated callers fall through; server handles 401 cleanly.
  }
  return headers;
}

/**
 * Routes cloud inference through the POPIA-scrubbed `/api/gemini` server proxy.
 */
async function generateCloudText(
  prompt: string,
  systemInstruction?: string,
  model: string = 'gemini-2.5-flash',
): Promise<string> {
  console.log(`[FirebaseAI/Proxy] Deploying query to cloud-tier '${model}' via /api/gemini proxy...`);
  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers: await buildProxyHeaders(),
    body: JSON.stringify({
      action: 'chat',
      payload: { message: prompt, prompt, systemInstruction, model },
    }),
  });

  if (!response.ok) {
    const errObj = await response.json().catch(() => ({}));
    throw new Error(errObj.error || `Upstream cloud model failed with status ${response.status}`);
  }

  const data = await response.json();
  if (!data?.text) {
    throw new Error('Invalid output received from cloud generation endpoint.');
  }
  return data.text;
}

/**
 * Streaming via server proxy (SSE / line-delimited JSON).
 * Yields text chunks as they stream from `/api/gemini`.
 */
async function* streamViaProxy(
  prompt: string,
  systemInstruction?: string,
  model: string = 'gemini-2.5-flash',
): AsyncGenerator<string> {
  console.log(`[FirebaseAI/Proxy] Streaming from /api/gemini (${model})...`);
  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers: await buildProxyHeaders(),
    body: JSON.stringify({
      action: 'chat',
      payload: { message: prompt, prompt, systemInstruction, model, stream: true },
    }),
  });

  if (!response.ok || !response.body) {
    const errObj = await response.json().catch(() => ({}));
    throw new Error(errObj.error || `Proxy stream failed with status ${response.status}`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed === '[DONE]') continue;
      // SSE: "data: {...}" or plain JSON line
      const jsonStr = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
      try {
        const parsed = JSON.parse(jsonStr);
        if (parsed.text) yield parsed.text;
        else if (parsed.chunk) yield parsed.chunk;
      } catch {
        // Plain text chunk
        yield trimmed;
      }
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// On-Device Chrome AI (window.ai) — original hybrid path preserved
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Checks for client-side Chrome built-in Gemini Nano model availability
 * and runs inference. This is the original window.ai path, preserved.
 */
async function generateOnDeviceText(
  prompt: string,
  systemInstruction?: string,
): Promise<string> {
  const isBrowser = typeof window !== 'undefined';
  if (!isBrowser) {
    throw new Error('Execution occurs in a non-browser environment; cannot fetch on-device AI.');
  }

  const ai = (window as any).ai;
  if (!ai || !ai.languageModel) {
    throw new Error('Built-in on-device Gemini Nano AI is not supported or enabled in this browser.');
  }

  const capabilities = await ai.languageModel.capabilities();
  if (capabilities.available === 'no') {
    throw new Error('Gemini Nano language model capabilities reported as unavailable.');
  }

  console.log('[FirebaseAI/OnDevice] Instantiating on-device Gemini Nano session...');
  const systemPromptOption = systemInstruction ? { systemPrompt: systemInstruction } : {};
  const session = await ai.languageModel.create(systemPromptOption);

  try {
    const response = await session.prompt(prompt);
    console.log('[FirebaseAI/OnDevice] Successful inference on-device (zero cloud latency/costs).');
    return response;
  } finally {
    await session.destroy();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Unified FirebaseAiLogic class
// ─────────────────────────────────────────────────────────────────────────────

export class FirebaseAiLogic {
  private options: FirebaseAiOptions;

  constructor(options: FirebaseAiOptions) {
    this.options = options;
    console.log(`[FirebaseAI] Initialised with config: ${JSON.stringify(this.options)}`);
  }

  /** Synchronises active settings to Firestore for platform super-admins only. */
  private async syncConfigToFirestore() {
    if (typeof window === 'undefined') return;
    if (!auth.currentUser) return;
    try {
      const tokenResult = await auth.currentUser.getIdTokenResult();
      const claims = tokenResult?.claims ?? {};
      const isSuperAdmin = claims.superadmin === true || claims.role === 'super_admin';
      if (!isSuperAdmin) return;

      const configRef = doc(db, 'ai_configurations', 'default');
      await setDoc(
        configRef,
        {
          provider: this.options.provider,
          mode: this.options.mode,
          defaultModel: this.options.defaultModel,
          onDeviceFallbackEnabled: this.options.onDeviceFallbackEnabled,
          sdkPath: 'firebase/ai',
          lastSyncedAt: new Date().toISOString(),
        },
        { merge: true },
      );
      console.log('[FirebaseAI] Active configuration synced to Firestore /ai_configurations/default');
    } catch (err) {
      console.warn('[FirebaseAI] Could not synchronise configuration metadata to Firestore:', err);
    }
  }

  /**
   * Unified generation entrypoint.
   *
   * @param prompt  User prompt text.
   * @param options.provider  'firebase-ai' (default) or 'proxy'.
   *   - 'firebase-ai': Uses the firebase/ai SDK (on-device → cloud cascade).
   *   - 'proxy':       Uses the /api/gemini server proxy (original path).
   * @param options.systemInstruction  Optional system instruction.
   * @param options.model  Model override (firebase-ai path only).
   */
  async generateContent(prompt: string, options?: string | GenerateOptions): Promise<string> {
    // Backwards-compatible: if `options` is a string it's the systemInstruction
    const opts: GenerateOptions = typeof options === 'string'
      ? { systemInstruction: options }
      : (options ?? {});

    const provider = opts.provider ?? 'proxy';

    if (provider === 'firebase-ai' && this.options.mode !== 'cloud_only') {
      try {
        return await generateViaFirebaseAiSdk(prompt);
      } catch (sdkErr: any) {
        console.warn(`[FirebaseAI] On-device Gemini Nano unavailable (${sdkErr?.message}). Falling back to /api/gemini proxy...`);
        return await generateCloudText(prompt, opts.systemInstruction, opts.model ?? this.options.defaultModel);
      }
    }

    // proxy path (POPIA-scrubbed server gateway)
    return await generateCloudText(prompt, opts.systemInstruction, opts.model ?? this.options.defaultModel);
  }

  /**
   * Streaming generation.
   * Yields text chunks from on-device Gemini Nano (when available and selected)
   * or falls back to the POPIA-scrubbed `/api/gemini` server proxy.
   */
  async *streamContent(prompt: string, options?: GenerateOptions): AsyncGenerator<string> {
    const provider = options?.provider ?? 'proxy';

    if (provider === 'firebase-ai' && this.options.mode !== 'cloud_only') {
      try {
        yield* streamViaFirebaseAiSdk(prompt);
        return;
      } catch (sdkErr: any) {
        console.warn(`[FirebaseAI] On-device SDK stream unavailable (${sdkErr?.message}). Falling back to /api/gemini proxy stream...`);
      }
    }

    yield* streamViaProxy(prompt, options?.systemInstruction, options?.model ?? this.options.defaultModel);
  }

  /** Returns active metadata for auditing / diagnostics. */
  getMetadata() {
    return {
      provider: this.options.provider,
      mode: this.options.mode,
      defaultModel: this.options.defaultModel,
      onDeviceFallbackEnabled: this.options.onDeviceFallbackEnabled,
      onDeviceCapable: typeof window !== 'undefined' && !!(window as any).ai?.languageModel,
      sdkAvailable: true,
      sdkPath: 'firebase/ai',
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton instance
// ─────────────────────────────────────────────────────────────────────────────

const defaultProvider = (
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_AI_PROVIDER) || 'Gemini Developer API'
) as 'Gemini Developer API';
const defaultMode = (
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_AI_INITIALIZATION_MODE) || 'prefer_on_device'
) as 'prefer_on_device' | 'cloud_only';
const defaultModel = (
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_AI_DEFAULT_MODEL) || 'gemini-2.5-flash'
) as 'gemini-2.5-flash' | 'gemini-2.5-flash-lite';

export const firebaseAi = new FirebaseAiLogic({
  provider: defaultProvider,
  mode: defaultMode,
  defaultModel,
  onDeviceFallbackEnabled: true,
});

// ─────────────────────────────────────────────────────────────────────────────
// Boot-time connectivity validation (unchanged from original)
// ─────────────────────────────────────────────────────────────────────────────

async function validateFirebaseAiConnection() {
  if (typeof window === 'undefined') return;
  try {
    await getDocFromServer(doc(db, 'system', 'connection_ping'));
    console.log('[FirebaseAI] Connection verified to active server backend.');
  } catch (error: any) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.info('[FirebaseAI] Operating in offline mode: server connection not established.');
    }
  }
}

validateFirebaseAiConnection();
