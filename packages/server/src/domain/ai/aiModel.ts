import { randomUUID } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import type { AiModelProvider } from '@hyllahq/api-types/aiContract';
import { chat, type AnyTextAdapter } from '@tanstack/ai';
import { createOpenaiChat, createOpenaiChatCompletions } from '@tanstack/ai-openai';
import { createOpenRouterResponsesText, createOpenRouterText } from '@tanstack/ai-openrouter';
import type { AiConfig } from '../../config';
import { createLogger } from '../../utils/logger';
import { guardedLookup } from '../../utils/safeFetch';
import { webhookUrlProblem } from '../webhooks/webhookSender';
import { AiEncryptionError, decryptSecret } from './aiEncryption';
import type { AiConfigDb } from './db/aiDatabase';

const logger = createLogger('ai');

const DEFAULT_MODELS: Record<AiModelProvider, string> = {
  openai: 'gpt-4o',
  openrouter: 'openrouter/auto'
};

/** What one call of a model is made with. */
export type ModelSettings = {
  provider: AiModelProvider;
  apiKey: string;
  /** Null for the provider's own endpoint */
  baseUrl: string | null;
  /** Whether the base URL was given by a workspace, and must not reach private networks */
  guarded: boolean;
  model: string;
  temperature: number | null;
  systemPrompt: string | null;
};

/** An image as a model is given it, base64 encoded. */
export type ModelImage = { mimeType: string; data: string };

/** A PDF as a model is given it, base64 encoded. */
export type ModelDocument = { filename: string; data: string };

export class PdfInputUnsupportedError extends Error {
  constructor() {
    super(
      'The PDF has no text layer and the configured AI provider or model cannot read scanned PDFs'
    );
  }
}

/** Custom OpenAI-compatible endpoints may only implement chat completions. */
export const supportsPdfEndpoint = (settings: ModelSettings) =>
  settings.provider === 'openrouter' || settings.baseUrl === null;

export type ModelRequest = {
  settings: ModelSettings;
  system: string;
  prompt: string;
  /** Shown to the model after the prompt; it needs a model that reads images */
  images?: readonly ModelImage[];
  document?: ModelDocument;
  signal: AbortSignal;
};

/** Asks a model and returns its answer as text. Replaced in tests. */
export type AiModel = (request: ModelRequest) => Promise<string>;

/** Why a workspace's base URL cannot be used, or null. */
export const baseUrlProblem = (url: string, config: AiConfig) =>
  webhookUrlProblem(url, {
    allowPrivateNetworks: config.allowPrivateNetworks,
    requireHttps: config.requireHttps
  });

export const defaultProvider = (config: AiConfig): AiModelProvider =>
  config.openrouter && !config.openai ? 'openrouter' : 'openai';

/**
 * The model a workspace uses: its own settings, completed by the installation's. The
 * installation's key is only ever sent to the installation's base URL. Null when there is no key,
 * or AI is switched off for the workspace.
 */
export const resolveModelSettings = (
  stored: AiConfigDb | null,
  config: AiConfig
): ModelSettings | null => {
  if (stored?.enabled === false) return null;
  const provider = stored?.provider ?? defaultProvider(config);
  const installation = config[provider];
  const shared = {
    provider,
    model: stored?.model ?? installation?.model ?? DEFAULT_MODELS[provider],
    temperature: stored?.temperature ?? null,
    systemPrompt: stored?.system_prompt ?? null
  };

  if (stored?.api_key_enc) {
    if (!config.encryption) {
      logger.warn('AI_ENCRYPTION_KEY is not set, so the stored API key cannot be read');
      return null;
    }
    try {
      const apiKey = decryptSecret(stored.api_key_enc, config.encryption);
      const baseUrl = provider === 'openai' ? stored.base_url : null;
      if (baseUrl !== null && baseUrlProblem(baseUrl, config) !== null) return null;
      return { ...shared, apiKey, baseUrl, guarded: baseUrl !== null };
    } catch (error) {
      if (!(error instanceof AiEncryptionError)) throw error;
      logger.warn(error.message);
      return null;
    }
  }

  // A base URL of the workspace goes with a key of its own, never with the installation's
  if (!installation || stored?.base_url) return null;
  return {
    ...shared,
    apiKey: installation.apiKey,
    baseUrl: provider === 'openai' ? (config.openai?.baseUrl ?? null) : null,
    guarded: false
  };
};

/**
 * `fetch` that refuses to connect to a private network. It resolves the host when it connects, so
 * a name cannot point elsewhere than when it was checked. Redirects are not followed.
 */
const guardedFetch = (input: string | URL | Request, init: RequestInit = {}) =>
  new Promise<Response>((resolve, reject) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const transport = url.protocol === 'https:' ? https : http;
    const outgoing = transport.request(
      url,
      {
        method: init.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init.headers)),
        lookup: guardedLookup,
        signal: init.signal ?? undefined
      },
      incoming => {
        const chunks: Buffer[] = [];
        incoming.on('data', chunk => chunks.push(chunk as Buffer));
        incoming.on('error', reject);
        incoming.on('end', () => {
          const headers = new Headers();
          for (const [name, value] of Object.entries(incoming.headers)) {
            if (value !== undefined) headers.set(name, String(value));
          }
          const status = incoming.statusCode ?? 502;
          const body = [204, 304].includes(status) ? null : Buffer.concat(chunks);
          resolve(new Response(body, { status, headers }));
        });
      }
    );
    outgoing.on('error', reject);
    outgoing.end(typeof init.body === 'string' ? init.body : undefined);
  });

type OpenAiModelName = Parameters<typeof createOpenaiChatCompletions>[0];
type OpenRouterModelName = Parameters<typeof createOpenRouterText>[0];

// The packages type their known models, while the endpoints take any model id
const adapterOf = ({ provider, model, apiKey, baseUrl, guarded }: ModelSettings) =>
  provider === 'openrouter'
    ? createOpenRouterText(model as OpenRouterModelName, apiKey)
    : createOpenaiChatCompletions(model as OpenAiModelName, apiKey, {
        ...(baseUrl === null ? {} : { baseURL: baseUrl }),
        ...(guarded ? { fetch: guardedFetch } : {})
      });

const pdfAdapterOf = (settings: ModelSettings) => {
  if (!supportsPdfEndpoint(settings)) throw new PdfInputUnsupportedError();
  if (settings.provider === 'openrouter') {
    return createOpenRouterResponsesText(settings.model as OpenRouterModelName, settings.apiKey, {
      // OpenRouter picks native PDF input or Mistral OCR according to the routed model.
      defaultModelOptions: { plugins: [{ id: 'file-parser', enabled: true }] }
    });
  }
  const adapter = createOpenaiChat(settings.model as OpenAiModelName, settings.apiKey, {
    baseURL: 'https://api.openai.com/v1',
    defaultModelOptions: { store: false }
  });
  if (adapter.inputModalities && !adapter.inputModalities.includes('document')) {
    throw new PdfInputUnsupportedError();
  }
  return adapter;
};

export const askModel: AiModel = async ({
  settings,
  system,
  prompt,
  images = [],
  document,
  signal
}) => {
  signal.throwIfAborted();
  const abortController = new AbortController();
  const abort = () => abortController.abort(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  try {
    const result = await chat<AnyTextAdapter, undefined, false>({
      adapter: document ? pdfAdapterOf(settings) : adapterOf(settings),
      systemPrompts: [system],
      messages: [
        {
          role: 'user',
          content:
            images.length === 0 && !document
              ? prompt
              : [
                  { type: 'text', content: prompt },
                  ...images.map(({ mimeType, data }) => ({
                    type: 'image' as const,
                    source: { type: 'data' as const, value: data, mimeType }
                  })),
                  ...(document
                    ? [
                        {
                          type: 'document' as const,
                          source: {
                            type: 'data' as const,
                            value: document.data,
                            mimeType: 'application/pdf'
                          },
                          metadata: { filename: document.filename }
                        }
                      ]
                    : [])
                ]
        }
      ],
      ...(settings.temperature === null
        ? {}
        : { modelOptions: { temperature: settings.temperature } }),
      // The SDK's error logger may receive request contents from provider errors.
      ...(document ? { debug: false } : {}),
      abortController,
      threadId: randomUUID(),
      stream: false
    });
    signal.throwIfAborted();
    return result.text;
  } finally {
    signal.removeEventListener('abort', abort);
  }
};
