import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { loadAiConfig } from '../../config';
import { decryptSecret, encryptSecret } from './aiEncryption';
import {
  askModel,
  type ModelSettings,
  PdfInputUnsupportedError,
  resolveModelSettings
} from './aiModel';
import type { AiConfigDb } from './db/aiDatabase';
import { buildPrompt, parseAnswer } from './llmProvider';
import { testScannedPdf } from './testPdf';

const secret = { key: 'k'.repeat(32), salt: 'salt' };

const stored = (overrides: Partial<AiConfigDb> = {}): AiConfigDb => ({
  workspace_id: 'default',
  enabled: true,
  provider: 'openai',
  api_key_enc: null,
  base_url: null,
  model: null,
  temperature: null,
  system_prompt: null,
  anomaly_check: false,
  anomaly_check_max_records: 200,
  updated_at: new Date(),
  ...overrides
});

describe('stored API keys', () => {
  it('are read back only with the key they were stored with', () => {
    const encrypted = encryptSecret('sk-secret', secret);
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain('sk-secret');
    expect(decryptSecret(encrypted, secret)).toBe('sk-secret');
    expect(() => decryptSecret(encrypted, { ...secret, key: 'o'.repeat(32) })).toThrow();
    expect(() => decryptSecret('sk-secret', secret)).toThrow();
  });
});

describe('the model a workspace uses', () => {
  const config = loadAiConfig({
    AI_ENCRYPTION_KEY: secret.key,
    AI_ENCRYPTION_SALT: secret.salt,
    OPENROUTER_API_KEY: 'installation-key',
    OPENROUTER_MODEL: 'some/model'
  });

  it('is that of the installation unless the workspace says otherwise', () => {
    expect(resolveModelSettings(null, config)).toMatchObject({
      provider: 'openrouter',
      apiKey: 'installation-key',
      model: 'some/model',
      guarded: false
    });
    expect(
      resolveModelSettings(stored({ provider: 'openrouter', model: 'a/b' }), config)
    ).toMatchObject({ apiKey: 'installation-key', model: 'a/b' });
  });

  it('is none without a key, or when switched off', () => {
    expect(resolveModelSettings(stored(), config)).toBeNull();
    expect(
      resolveModelSettings(stored({ enabled: false, provider: 'openrouter' }), config)
    ).toBeNull();
    expect(resolveModelSettings(null, loadAiConfig({}))).toBeNull();
  });

  it('never sends the installation key to a base URL of the workspace', () => {
    const elsewhere = stored({ base_url: 'https://elsewhere.example.com/v1' });
    const openai = loadAiConfig({ OPENAI_API_KEY: 'installation-key' });
    expect(resolveModelSettings(elsewhere, openai)).toBeNull();
  });

  it('keeps off private networks in production', () => {
    const production = loadAiConfig({
      NODE_ENV: 'production',
      AI_ENCRYPTION_KEY: secret.key,
      AI_ENCRYPTION_SALT: secret.salt
    });
    const local = stored({
      base_url: 'https://127.0.0.1/v1',
      api_key_enc: encryptSecret('sk', secret)
    });
    expect(resolveModelSettings(local, production)).toBeNull();
  });
});

describe('a call of a model', () => {
  let server: Server;
  let sent = '';
  let url: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      sent = '';
      request.on('data', part => {
        sent += String(part);
      });
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta: object, finish: string | null) =>
        `data: ${JSON.stringify({
          id: 'x',
          object: 'chat.completion.chunk',
          created: 0,
          model: 'm',
          choices: [{ index: 0, delta, finish_reason: finish }]
        })}\n\n`;
      response.end(
        `${chunk({ role: 'assistant', content: 'Hello' }, null)}${chunk({}, 'stop')}data: [DONE]\n\n`
      );
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://localhost:${(server.address() as AddressInfo).port}/v1`;
  });

  afterAll(() => {
    server.close();
  });

  const ask = () => {
    const settings: ModelSettings = {
      provider: 'openai',
      apiKey: 'sk',
      baseUrl: url,
      guarded: false,
      model: 'm',
      temperature: null,
      systemPrompt: null
    };
    return askModel({ settings, system: 's', prompt: 'p', signal: AbortSignal.timeout(20_000) });
  };

  it('shows the model images after the prompt', async () => {
    const settings: ModelSettings = {
      provider: 'openai',
      apiKey: 'sk',
      baseUrl: url,
      guarded: false,
      model: 'm',
      temperature: null,
      systemPrompt: null
    };
    await askModel({
      settings,
      system: 's',
      prompt: 'p',
      images: [{ mimeType: 'image/jpeg', data: 'aGVsbG8=' }],
      signal: AbortSignal.timeout(20_000)
    });
    expect(JSON.parse(sent).messages.at(-1).content).toMatchObject([
      { type: 'text', text: 'p' },
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,aGVsbG8=' } }
    ]);
  });

  it('gives the text of the answer', async () => {
    expect(await ask()).toBe('Hello');
  });
});

describe('PDF input', () => {
  const settings: ModelSettings = {
    provider: 'openai',
    apiKey: 'sk-test',
    baseUrl: null,
    guarded: false,
    model: 'gpt-4o',
    temperature: 0.3,
    systemPrompt: null
  };

  const request = async () => ({
    settings,
    system: 's',
    prompt: 'p',
    document: {
      filename: 'scan.pdf',
      data: Buffer.from(await testScannedPdf()).toString('base64')
    },
    signal: AbortSignal.timeout(20_000)
  });

  it.each(['openai', 'openrouter'] as const)('sends an inline PDF to %s', async provider => {
    const req = await request();
    const model = provider === 'openai' ? 'gpt-4o' : '~deepseek/deepseek-pro-latest';
    const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const received = new Request(input, init);
      expect(received.url).toBe(
        provider === 'openai'
          ? 'https://api.openai.com/v1/responses'
          : 'https://openrouter.ai/api/v1/responses'
      );
      const body = await received.json();
      expect(body).toMatchObject({ model, instructions: 's', temperature: 0.3, store: false });
      expect(
        body.input.find((item: { role: string }) => item.role === 'user').content
      ).toMatchObject([
        { type: 'input_text', text: 'p' },
        { type: 'input_file', file_data: `data:application/pdf;base64,${req.document.data}` }
      ]);
      if (provider === 'openrouter')
        expect(body.plugins).toEqual([{ id: 'file-parser', enabled: true }]);
      const event = {
        type: 'response.completed',
        sequence_number: 1,
        response: {
          id: 'resp_test',
          model,
          status: 'completed',
          object: 'response',
          output: [
            {
              id: 'msg_test',
              type: 'message',
              role: 'assistant',
              status: 'completed',
              content: [{ type: 'output_text', text: 'Hello PDF', annotations: [] }]
            }
          ]
        }
      };
      return new Response(`event: response.completed\ndata: ${JSON.stringify(event)}\n\n`, {
        headers: { 'content-type': 'text/event-stream' }
      });
    });
    vi.stubGlobal('fetch', fetch);
    try {
      expect(await askModel({ ...req, settings: { ...settings, provider, model } })).toBe(
        'Hello PDF'
      );
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('refuses unsupported endpoints and known text-only models before making requests', async () => {
    const req = await request();
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(
        askModel({ ...req, settings: { ...settings, baseUrl: 'https://models.example.com/v1' } })
      ).rejects.toBeInstanceOf(PdfInputUnsupportedError);
      await expect(
        askModel({ ...req, settings: { ...settings, model: 'gpt-3.5-turbo' } })
      ).rejects.toBeInstanceOf(PdfInputUnsupportedError);
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('propagates a provider rejection without logging its request contents', async () => {
    const req = await request();
    const fetch = vi.fn(async () =>
      Response.json({ error: { message: `Rejected ${req.document.data}` } }, { status: 400 })
    );
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const dir = vi.spyOn(console, 'dir').mockImplementation(() => {});
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(askModel(req)).rejects.toThrow('Rejected');
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(log).not.toHaveBeenCalled();
      expect(dir).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      log.mockRestore();
      dir.mockRestore();
    }
  });

  it('honors an already aborted request', async () => {
    await expect(
      askModel({ ...(await request()), signal: AbortSignal.abort() })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('aborts the PDF request while the provider is reading it', async () => {
    const controller = new AbortController();
    const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const { signal } = new Request(input, init);
      return new Promise<Response>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
        controller.abort();
      });
    });
    vi.stubGlobal('fetch', fetch);
    try {
      await expect(
        askModel({ ...(await request()), signal: controller.signal })
      ).rejects.toMatchObject({ name: 'AbortError' });
      expect(fetch).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the prompt', () => {
  const request = {
    attribute: { code: 'name', label: 'Name', description: '', type: 'text', config: {} },
    locale: 'sv-SE',
    catalog: '*',
    channel: '*',
    values: { brand: 'Nordkap' },
    instructions: 'Short'
  };

  it('says what to write and from what', () => {
    const { system, prompt } = buildPrompt(request, 'Be plain');
    expect(system).toContain('Be plain');
    expect(prompt).toContain('sv-SE');
    expect(prompt).toContain('"brand":"Nordkap"');
    expect(prompt).toContain('Short');
    expect(prompt).not.toContain('sales channel');
  });

  it('is refused for types a model cannot write', () => {
    const asset = { ...request, attribute: { ...request.attribute, type: 'asset_reference' } };
    expect(() => buildPrompt(asset, null)).toThrow();
  });

  it('reads the value out of an answer', () => {
    expect(parseAnswer('```json\n{"value": ["a"]}\n```')).toEqual(['a']);
    expect(parseAnswer('{"value": false}')).toBe(false);
    expect(() => parseAnswer('{"value": null}')).toThrow();
    expect(() => parseAnswer('no')).toThrow();
  });
});
