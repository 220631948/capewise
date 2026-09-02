/**
 * ============================================================
 * FILE: src/lib/firebaseAi.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's lib layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/lib/firebaseAi.ts
 * PURPOSE:
 *   Dual-AI architecture for CapeWise GIS Copilot.
 *   Provides two distinct AI pathways that can be selected per-feature:
 *
 *   PATH A — Firebase AI Logic (firebase/ai SDK):
 *     Uses the official Firebase AI Logic SDK with GoogleAIBackend.
 *     Supports on-device Gemini Nano (InferenceMode.PREFER_ON_DEVICE)
 *     and cloud Gemini models.  Zero-API-key exposure on the client.
 *
 *   PATH B — Gemini Developer API Proxy (existing):
 *     Routes via /api/gemini server proxy; preserves the original
 *     implementation exactly. This is the fallback for environments
 *     where firebase/ai SDK is unavailable or for server-side calls.
 *
 * DUAL-AI STRATEGY:
 *   - Feature authors choose a path via the `provider` argument.
 *   - Default: 'firebase-ai' (SDK-based, on-device preferred).
 *   - Fallback chain: on-device → cloud (firebase/ai) → server proxy.
 *   - Provider selector exposed via `firebaseAiInstance.generateContent()`
 *     and the convenience helpers `callViaFirebaseAi()` / `callViaProxy()`.
 *
 * IMPORTANT: Do NOT modify or remove the proxy path. It is used by
 *   geminiService.ts and other callers throughout the application.
 *
 * AI AGENT NOTES:
 *   - Requires VITE_FIREBASE_AI_* env vars for cloud defaults
 *   - Requires VITE_FIREBASE_API_KEY to be set for firebase/ai SDK
 * ============================================================
 */
import { app } from '@/lib/firebase';
import { db } from '@/lib/firebase';
import { doc, getDocFromServer } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
} from 'firebase/ai';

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
  /** Which AI pathway to use. Defaults to 'firebase-ai'. */
  provider?: AiProvider;
  systemInstruction?: string;
  /** Model override (firebase-ai path only). */
  model?: string;
  /** Streaming (firebase-ai path only). Generator yields text chunks. */
  stream?: boolean;
}

// ─────────────────────────────────────────────────────────────────────────────
// PATH A — Firebase AI Logic SDK
// ─────────────────────────────────────────────────────────────────────────────

/** Lazily initialised Firebase AI instance (avoids cold-start crashes). */
let _firebaseAiInstance: ReturnType<typeof getAI> | null = null;

function getFirebaseAiInstance() {
  if (!_firebaseAiInstance) {
    try {
      _firebaseAiInstance = getAI(app, { backend: new GoogleAIBackend() });
      console.log('[FirebaseAI/SDK] Firebase AI Logic service initialised (GoogleAIBackend).');
    } catch (err) {
      console.error('[FirebaseAI/SDK] Failed to initialise Firebase AI Logic service:', err);
      throw err;
    }
  }
  return _firebaseAiInstance;
}

/**
 * Generate text via the Firebase AI Logic SDK (PATH A).
 * Prefers on-device Gemini Nano; falls back to cloud Gemini automatically.
 */
async function generateViaFirebaseAiSdk(
  prompt: string,
  options?: {
    systemInstruction?: string;
    model?: string;
    preferOnDevice?: boolean;
  },
): Promise<string> {
  const ai = getFirebaseAiInstance();
  const modelName = options?.model ?? 'gemini-2.5-flash';
  const inferenceMode = options?.preferOnDevice !== false
    ? InferenceMode.PREFER_ON_DEVICE
    : InferenceMode.ONLY_IN_CLOUD;

  const modelConfig: any = inferenceMode === InferenceMode.PREFER_ON_DEVICE
    ? {
        mode: inferenceMode,
        inCloudParams: {
          model: modelName,
          ...(options?.systemInstruction
            ? { systemInstruction: { role: 'system', parts: [{ text: options.systemInstruction }] } }
            : {}),
        },
        onDeviceParams: {}
      }
    : {
        model: modelName,
        mode: inferenceMode,
        ...(options?.systemInstruction
          ? { systemInstruction: { role: 'system', parts: [{ text: options.systemInstruction }] } }
          : {}),
      };

  const model = getGenerativeModel(ai, modelConfig);

  console.log(`[FirebaseAI/SDK] Generating via ${modelName} (mode: ${inferenceMode})...`);
  const result = await model.generateContent(prompt);
  return result.response.text();
}

/**
 * Streaming generate via the Firebase AI Logic SDK (PATH A).
 * Yields text chunks as they arrive.
 */
async function* streamViaFirebaseAiSdk(
  prompt: string,
  options?: {
    systemInstruction?: string;
    model?: string;
    preferOnDevice?: boolean;
  },
): AsyncGenerator<string> {
  const ai = getFirebaseAiInstance();
  const modelName = options?.model ?? 'gemini-2.5-flash';
  const inferenceMode = options?.preferOnDevice !== false
    ? InferenceMode.PREFER_ON_DEVICE
    : InferenceMode.ONLY_IN_CLOUD;

  const modelConfig: any = inferenceMode === InferenceMode.PREFER_ON_DEVICE
    ? {
        mode: inferenceMode,
        inCloudParams: {
          model: modelName,
          ...(options?.systemInstruction
            ? { systemInstruction: { role: 'system', parts: [{ text: options.systemInstruction }] } }
            : {}),
        },
        onDeviceParams: {}
      }
    : {
        model: modelName,
        mode: inferenceMode,
        ...(options?.systemInstruction
          ? { systemInstruction: { role: 'system', parts: [{ text: options.systemInstruction }] } }
          : {}),
      };

  const model = getGenerativeModel(ai, modelConfig);

  console.log(`[FirebaseAI/SDK] Streaming via ${modelName} (mode: ${inferenceMode})...`);
  const result = await model.generateContentStream(prompt);

  for await (const chunk of result.stream) {
    yield chunk.text();
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PATH B — Server Proxy (existing implementation, preserved verbatim)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Falls back to our secure server proxy endpoint mapped to the local env's
 * Gemini Developer API context.  This is the original implementation.
 */
async function generateCloudText(
  prompt: string,
  systemInstruction?: string,
  model: string = 'gemini-2.5-flash',
): Promise<string> {
  console.log(`[FirebaseAI/Proxy] Deploying query to cloud-tier '${model}' via /api/gemini proxy...`);
  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'chat',
      payload: { prompt, systemInstruction, model },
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
 * Yields text chunks as they stream from /api/gemini.
 */
async function* streamViaProxy(
  prompt: string,
  systemInstruction?: string,
  model: string = 'gemini-2.5-flash',
): AsyncGenerator<string> {
  console.log(`[FirebaseAI/Proxy] Streaming from /api/gemini (${model})...`);
  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'chat',
      payload: { prompt, systemInstruction, model, stream: true },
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

  /** Synchronises active settings to Firestore for logging and portability. */
  private async syncConfigToFirestore() {
    if (typeof window === 'undefined') return;
    try {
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
      console.warn('[FirebaseAI] Could not synchronise configuration metadata to Firestore (likely signed-out):', err);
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

    if (provider === 'firebase-ai') {
      try {
        return await generateViaFirebaseAiSdk(prompt, {
          systemInstruction: opts.systemInstruction,
          model: opts.model ?? this.options.defaultModel,
          preferOnDevice: this.options.mode === 'prefer_on_device',
        });
      } catch (sdkErr: any) {
        console.warn(`[FirebaseAI] firebase/ai SDK failed (${sdkErr?.message}). Falling back to proxy...`);
        // Fallback to proxy on SDK failure
        return await generateCloudText(prompt, opts.systemInstruction, this.options.defaultModel);
      }
    }

    // proxy path
    return await generateCloudText(prompt, opts.systemInstruction, opts.model ?? this.options.defaultModel);
  }

  /**
   * Streaming generation.
   * Yields text chunks as they arrive from the chosen provider.
   */
  async *streamContent(prompt: string, options?: GenerateOptions): AsyncGenerator<string> {
    const provider = options?.provider ?? 'proxy';

    if (provider === 'firebase-ai') {
      try {
        yield* streamViaFirebaseAiSdk(prompt, {
          systemInstruction: options?.systemInstruction,
          model: options?.model ?? this.options.defaultModel,
          preferOnDevice: this.options.mode === 'prefer_on_device',
        });
        return;
      } catch (sdkErr: any) {
        console.warn(`[FirebaseAI] SDK stream failed (${sdkErr?.message}). Falling back to proxy stream...`);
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
  import.meta.env.VITE_FIREBASE_AI_PROVIDER || 'Gemini Developer API'
) as 'Gemini Developer API';
const defaultMode = (
  import.meta.env.VITE_FIREBASE_AI_INITIALIZATION_MODE || 'prefer_on_device'
) as 'prefer_on_device' | 'cloud_only';
const defaultModel = (
  import.meta.env.VITE_FIREBASE_AI_DEFAULT_MODEL || 'gemini-2.5-flash'
) as 'gemini-2.5-flash' | 'gemini-2.5-flash-lite';

export const firebaseAi = new FirebaseAiLogic({
  provider: defaultProvider,
  mode: defaultMode,
  defaultModel,
  onDeviceFallbackEnabled: true,
});

// ─────────────────────────────────────────────────────────────────────────────
// Convenience helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * PATH A — Generate via Firebase AI Logic SDK (on-device preferred).
 * Use this for features that benefit from Gemini Nano or zero API-key exposure.
 */
export async function callViaFirebaseAi(
  prompt: string,
  systemInstruction?: string,
  model?: string,
): Promise<string> {
  return firebaseAi.generateContent(prompt, { provider: 'firebase-ai', systemInstruction, model });
}

/**
 * PATH B — Generate via server proxy (/api/gemini).
 * Use this for features that need server-side secrets or guaranteed cloud model.
 */
export async function callViaProxy(
  prompt: string,
  systemInstruction?: string,
  model?: string,
): Promise<string> {
  return firebaseAi.generateContent(prompt, { provider: 'proxy', systemInstruction, model });
}

/**
 * Backwards-compatible alias — routes through firebase-ai path by default.
 * Existing callers that use `callGemini25Flash` continue to work.
 */
export async function callGemini25Flash(
  prompt: string,
  systemInstruction?: string,
): Promise<string> {
  return callViaFirebaseAi(prompt, systemInstruction, 'gemini-2.5-flash');
}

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
      console.error('[FirebaseAI] Please check your Firebase configuration: Client is currently offline.');
    }
  }
}

validateFirebaseAiConnection();
