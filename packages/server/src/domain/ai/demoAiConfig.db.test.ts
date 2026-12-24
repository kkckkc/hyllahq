import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadAiConfig, loadDemoAiConfig } from '../../config';
import { createTestDatabase } from '../../db/contract-tests/createTestDatabase';
import type { DatabaseAdapter } from '../../db/database';
import { decryptSecret } from './aiEncryption';
import { resolveModelSettings } from './aiModel';
import { prepareDemoAiConfig } from './demoAiConfig';

const withKey = loadAiConfig({ AI_ENCRYPTION_KEY: 'k'.repeat(32) });
const withoutKey = loadAiConfig({});
const openai = { DEMO_AI_PROVIDER: 'openai', DEMO_AI_API_KEY: 'demo-secret' };

let db: DatabaseAdapter;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(() => db.core.close());

const store = async (env: Record<string, string>, config = withKey) => {
  const prepared = prepareDemoAiConfig(loadDemoAiConfig(env), config);
  if (prepared.config) await db.ai.saveConfig(prepared.config);
  return { messages: prepared.messages.join('\n'), stored: await db.ai.getConfig('default') };
};

describe('the AI settings of the demo workspace', () => {
  it('are stored with an encrypted key', async () => {
    const { messages, stored } = await store({
      ...openai,
      DEMO_AI_MODEL: 'llama3',
      DEMO_AI_BASE_URL: 'http://localhost:11434/v1',
      DEMO_AI_ENABLED: 'true'
    });
    expect(stored).toMatchObject({
      enabled: true,
      provider: 'openai',
      model: 'llama3',
      base_url: 'http://localhost:11434/v1'
    });
    expect(stored!.api_key_enc).not.toContain('demo-secret');
    expect(decryptSecret(stored!.api_key_enc!, withKey.encryption!)).toBe('demo-secret');
    expect(resolveModelSettings(stored, withKey)).toMatchObject({ apiKey: 'demo-secret' });
    expect(messages).toContain('with an API key');
    expect(messages).not.toContain('demo-secret');
  });

  it('can be switched off', async () => {
    const { stored } = await store({ ...openai, DEMO_AI_ENABLED: 'false' });
    expect(stored).toMatchObject({ enabled: false });
  });

  it('are left alone when none are given', async () => {
    expect(await store({})).toEqual({ messages: '', stored: null });
  });

  it('are stored without the key when it cannot be encrypted', async () => {
    const { messages, stored } = await store({ ...openai, DEMO_AI_MODEL: 'small' }, withoutKey);
    expect(stored).toMatchObject({ provider: 'openai', model: 'small', api_key_enc: null });
    expect(messages).toContain('AI_ENCRYPTION_KEY is not set');
    expect(messages).not.toContain('demo-secret');
  });

  it('are skipped when a base URL would be left without its key', async () => {
    const { messages, stored } = await store(
      { ...openai, DEMO_AI_BASE_URL: 'http://localhost:11434/v1' },
      withoutKey
    );
    expect(stored).toBeNull();
    expect(messages).toContain('Skipped the AI settings');
  });

  it.each([
    [{ DEMO_AI_PROVIDER: 'openrouter', DEMO_AI_API_KEY: 'k' }, 'Only openai takes a base URL'],
    [{ DEMO_AI_PROVIDER: 'openai' }, 'A base URL needs an API key']
  ])('follow the rules for base URLs: %o', (env, message) => {
    const input = loadDemoAiConfig({ ...env, DEMO_AI_BASE_URL: 'https://models.example.com/v1' });
    expect(() => prepareDemoAiConfig(input, withKey)).toThrow(message);
  });

  it('refuse a base URL that is not one', () => {
    const input = loadDemoAiConfig({ ...openai, DEMO_AI_BASE_URL: 'nonsense' });
    expect(() => prepareDemoAiConfig(input, withKey)).toThrow();
  });
});
