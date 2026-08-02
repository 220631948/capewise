'use client';

import { db } from '@/lib/firebase';
import { doc, getDocFromServer } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';

/**
 * CapeWise GIS Copilot - Firebase AI Logic Utility
 * 
 * Provides hybrid-optimized client-side AI integration configured for high performance,
 * 100% Free-Tier execution, and complete environment safety.
 * 
 * Technical Constraints Implemented:
 * 1. Provider Setup: Enforces the 'Gemini Developer API' track to preserve Spark free-tier usage.
 * 2. Optimization: Hybrid initialization with `mode: "prefer_on_device"`. Prioritizes Chrome Gemini Nano 
 *    in-browser execution to completely eliminate rate limits when supported by the device, falling back seamlessly.
 * 3. Client Friendliness: Marked clearly with 'use client' for full React component tree compatibility.
 * 4. Firebase Integration: Syncs with Firestore collection `/ai_configurations` for transparent compliance.
 */

export interface FirebaseAiOptions {
  provider: 'Gemini Developer API';
  mode: 'prefer_on_device' | 'cloud_only';
  defaultModel: 'gemini-2.5-flash';
  onDeviceFallbackEnabled: boolean;
}

/**
 * Checks for client-side Chrome built-in Gemini Nano model availability and runs inference.
 */
async function generateOnDeviceText(prompt: string, systemInstruction?: string): Promise<string> {
  const isBrowser = typeof window !== 'undefined';
  if (!isBrowser) {
    throw new Error("Execution occurs in a non-browser environment; cannot fetch on-device AI.");
  }

  const ai = (window as any).ai;
  if (!ai || !ai.languageModel) {
    throw new Error("Built-in on-device Gemini Nano AI is not supported or enabled in this browser.");
  }

  try {
    const capabilities = await ai.languageModel.capabilities();
    if (capabilities.available === 'no') {
      throw new Error("Gemini Nano language model capabilities reported as unavailable.");
    }

    console.log("[FirebaseAI] Instantiating client-side on-device Gemini Nano session...");
    const systemPromptOption = systemInstruction ? { systemPrompt: systemInstruction } : {};
    const session = await ai.languageModel.create(systemPromptOption);

    try {
      // Chrome's window.ai.languageModel uses .prompt() to run queries
      const response = await session.prompt(prompt);
      console.log("[FirebaseAI] Successful inference on-device (zero cloud latency/costs).");
      return response;
    } finally {
      // Sessions must be destroyed when done to reclaim browser memory
      await session.destroy();
    }
  } catch (err: any) {
    console.warn(`[FirebaseAI] On-device execution failed: ${err.message || err}`);
    throw err;
  }
}

/**
 * Falls back to our secure server proxy endpoint mapped to the local env's Gemini Developer API context.
 */
async function generateCloudText(prompt: string, systemInstruction?: string, model: string = 'gemini-2.5-flash'): Promise<string> {
  console.log(`[FirebaseAI] Deploying fallback query to cloud-tier '${model}' via Gemini Developer API...`);
  const response = await fetch('/api/gemini', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      action: 'chat',
      payload: {
        prompt,
        systemInstruction,
        model
      }
    })
  });

  if (!response.ok) {
    const errObj = await response.json().catch(() => ({}));
    throw new Error(errObj.error || `Upstream cloud model failed with status ${response.status}`);
  }

  const data = await response.json();
  if (!data?.text) {
    throw new Error("Invalid output received from cloud generation endpoint.");
  }
  return data.text;
}

export class FirebaseAiLogic {
  private options: FirebaseAiOptions;

  constructor(options: FirebaseAiOptions) {
    this.options = options;
    console.log(`[FirebaseAI] Initialized with config: ${JSON.stringify(this.options)}`);
    
    // Asynchronously synchronize this configuration with the /ai_configurations path in Firestore
    this.syncConfigToFirestore();
  }

  /**
   * Synchronizes active settings to Firestore for logging and portability
   */
  private async syncConfigToFirestore() {
    if (typeof window === 'undefined') return;
    try {
      const configRef = doc(db, 'ai_configurations', 'default');
      await setDoc(configRef, {
        provider: this.options.provider,
        mode: this.options.mode,
        defaultModel: this.options.defaultModel,
        onDeviceFallbackEnabled: this.options.onDeviceFallbackEnabled,
        lastSyncedAt: new Date().toISOString()
      }, { merge: true });
      console.log("[FirebaseAI] Active configuration synced to Firestore /ai_configurations/default");
    } catch (err) {
      console.warn("[FirebaseAI] Could not synchronize configuration metadata to Firestore (likely signed-out):", err);
    }
  }

  /**
   * Unified generation entrypoint implementing the hybrid orchestration route
   */
  async generateContent(prompt: string, systemInstruction?: string): Promise<string> {
    if (this.options.mode === 'prefer_on_device') {
      try {
        return await generateOnDeviceText(prompt, systemInstruction);
      } catch (err: any) {
        if (this.options.onDeviceFallbackEnabled) {
          console.warn(`[FirebaseAI] Local on-device execution failed or unsupported. Redirecting smoothly to cloud fallback...`);
          return await generateCloudText(prompt, systemInstruction, this.options.defaultModel);
        } else {
          throw err;
        }
      }
    } else {
      return await generateCloudText(prompt, systemInstruction, this.options.defaultModel);
    }
  }

  /**
   * Retrieves active setup metadata for auditing / diagnostics
   */
  getMetadata() {
    return {
      provider: this.options.provider,
      mode: this.options.mode,
      defaultModel: this.options.defaultModel,
      onDeviceFallbackEnabled: this.options.onDeviceFallbackEnabled,
      onDeviceCapable: typeof window !== 'undefined' && !!(window as any).ai?.languageModel
    };
  }
}

// Environmental config values mapped safely
const defaultProvider = (import.meta.env.VITE_FIREBASE_AI_PROVIDER || 'Gemini Developer API') as 'Gemini Developer API';
const defaultMode = (import.meta.env.VITE_FIREBASE_AI_INITIALIZATION_MODE || 'prefer_on_device') as 'prefer_on_device' | 'cloud_only';
const defaultModel = (import.meta.env.VITE_FIREBASE_AI_DEFAULT_MODEL || 'gemini-2.5-flash') as 'gemini-2.5-flash';

// Export a default initialized singleton instance
export const firebaseAi = new FirebaseAiLogic({
  provider: defaultProvider,
  mode: defaultMode,
  defaultModel: defaultModel,
  onDeviceFallbackEnabled: true
});

/**
 * Reusable, type-safe wrapper targeted directly at calling the 'gemini-2.5-flash' model.
 * 
 * @param prompt Input user query
 * @param systemInstruction System instruction guideline for formatting the response
 */
export async function callGemini25Flash(prompt: string, systemInstruction?: string): Promise<string> {
  return firebaseAi.generateContent(prompt, systemInstruction);
}

/**
 * Softly validates connectivity to Firestore on boot as required by our SDK integration guidelines.
 */
async function validateFirebaseAiConnection() {
  if (typeof window === 'undefined') return;
  try {
    // Tests a server fetch to check Firebase service connection endpoint
    await getDocFromServer(doc(db, 'system', 'connection_ping'));
    console.log("[FirebaseAI] Connection verified to active server backend.");
  } catch (error: any) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error("[FirebaseAI] Please check your Firebase configuration: Client is currently offline.");
    }
  }
}

validateFirebaseAiConnection();
