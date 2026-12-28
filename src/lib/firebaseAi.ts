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
 *   - 2026-12-28 POPIA: Removed direct browser-to-cloud firebase/ai SDK calls
 *     so all cloud Gemini inference routes through the server-side /api/gemini
 *     proxy (where fail-closed POPIA scrubbing runs). Optional on-device
 *     Chrome Gemini Nano (window.ai.languageModel) inference remains local.
 *   - 2026-12-21 SECURITY: Guarded syncConfigToFirestore() behind verified
 *     super_admin custom claims so non-super-admin browsers never attempt to
 *     write global /ai_configurations/default.
 *   - Dual-AI path preserves backward compatibility with /api/gemini proxy
 *   - 2026-09-04: Updated boot connectivity validation to log offline state
 *     as info instead of error to satisfy zero-console-issue mandate.
 *
 * AI AGENT NOTES:
 *   - Cloud inference MUST NEVER bypass /api/gemini from the browser.
 *   - On-device Gemini Nano runs strictly locally via window.ai.languageModel.
 * ============================================================
 */
import { auth, db } from '@/lib/firebase';
import { doc, getDocFromServer } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';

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
// PATH B — Server Proxy (all cloud inference routes through /api/gemini)
// ─────────────────────────────────────────────────────────────────────────────

async function buildProxyHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const idToken = await auth.currentUser?.getIdToken();
    if (idToken) {
      headers['Authorization'] = `Bearer ${idToken}`;
    }
  } catch {
    // Unauthenticated or token lookup failed; server enforces auth gate.
  }
  return headers;
}

/**
 * Routes cloud inference through the server-side /api/gemini proxy so
 * fail-closed POPIA scrubbing always runs before any Gemini API call.
 */
async function generateCloudText(
  prompt: string,
  systemInstruction?: string,
  model: string = 'gemini-2.5-flash',
): Promise<string> {
  console.log(`[FirebaseAI/Proxy] Deploying query to cloud-tier '${model}' via /api/gemini proxy...`);
  const headers = await buildProxyHeaders();
  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'insights',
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
  const headers = await buildProxyHeaders();
  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      action: 'insights',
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

    if (provider === 'firebase-ai' && this.options.mode === 'prefer_on_device') {
      try {
        return await generateOnDeviceText(prompt, opts.systemInstruction);
      } catch (onDeviceErr: unknown) {
        const msg = onDeviceErr instanceof Error ? onDeviceErr.message : String(onDeviceErr);
        console.info(`[FirebaseAI] On-device Gemini Nano unavailable (${msg}). Routing cloud inference via /api/gemini proxy...`);
      }
    }

    // All cloud inference routes exclusively through the server-side /api/gemini proxy.
    return await generateCloudText(prompt, opts.systemInstruction, opts.model ?? this.options.defaultModel);
  }

  /**
   * Streaming generation.
   * Uses local on-device Gemini Nano when enabled and available; otherwise
   * routes all cloud inference through the server-side /api/gemini proxy.
   */
  async *streamContent(prompt: string, options?: GenerateOptions): AsyncGenerator<string> {
    const provider = options?.provider ?? 'proxy';

    if (provider === 'firebase-ai' && this.options.mode === 'prefer_on_device') {
      try {
        const localText = await generateOnDeviceText(prompt, options?.systemInstruction);
        if (localText) {
          yield localText;
          return;
        }
      } catch (onDeviceErr: unknown) {
        const msg = onDeviceErr instanceof Error ? onDeviceErr.message : String(onDeviceErr);
        console.info(`[FirebaseAI] On-device Gemini Nano stream unavailable (${msg}). Routing cloud stream via /api/gemini proxy...`);
      }
    }

    yield* streamViaProxy(prompt, options?.systemInstruction, options?.model ?? this.options.defaultModel);
  }

  /** Returns active metadata for auditing / diagnostics. */
  getMetadata() {
    const onDeviceCapable = typeof window !== 'undefined' && !!(window as any).ai?.languageModel;
    return {
      provider: this.options.provider,
      mode: this.options.mode,
      defaultModel: this.options.defaultModel,
      onDeviceFallbackEnabled: this.options.onDeviceFallbackEnabled,
      onDeviceCapable,
      sdkAvailable: onDeviceCapable,
      sdkPath: 'on-device-or-proxy',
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
