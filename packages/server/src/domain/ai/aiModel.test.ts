import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadAiConfig } from '../../config';
import { decryptSecret, encryptSecret } from './aiEncryption';
import { askModel, type ModelSettings, resolveModelSettings } from './aiModel';
import type { AiConfigDb } from './db/aiDatabase';
import { buildPrompt, parseAnswer } from './llmProvider';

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
  let requests = 0;
  let sent = '';
  let url: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests += 1;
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

  const ask = (guarded: boolean) => {
    const settings: ModelSettings = {
      provider: 'openai',
      apiKey: 'sk',
      baseUrl: url,
      guarded,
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
    expect(await ask(false)).toBe('Hello');
  });

  it('does not reach a private network when guarded', async () => {
    const before = requests;
    await expect(ask(true)).rejects.toThrow();
    expect(requests).toBe(before);
  }, 30_000);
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
