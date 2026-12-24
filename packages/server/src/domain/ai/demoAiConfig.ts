import type { AiConfigInput } from '@hyllahq/api-types/aiContract';
import type { AiConfig } from '../../config';
import { configToStore } from './aiConfigToStore';
import type { AiConfigDb } from './db/aiDatabase';

const DEMO_WORKSPACE = 'default';
const NO_ENCRYPTION = 'AI_ENCRYPTION_KEY is not set, so the API key cannot be stored';

/**
 * Checks the AI settings for the demo workspace as when they are saved in the UI, without storing
 * them. `messages` tell what is stored, without secrets.
 */
export const prepareDemoAiConfig = (
  input: AiConfigInput | null,
  config: AiConfig
): { config: AiConfigDb | null; messages: string[] } => {
  if (input === null) return { config: null, messages: [] };

  const messages: string[] = [];
  let storable = input;
  if (input.api_key && !config.encryption) {
    // A base URL is never used without a key of the workspace, so nothing useful would be left
    if (input.base_url !== null) {
      return {
        config: null,
        messages: [`${NO_ENCRYPTION}. Skipped the AI settings: a base URL needs an API key.`]
      };
    }
    messages.push(`${NO_ENCRYPTION}. Continuing without it.`);
    storable = { ...input, api_key: undefined };
  }

  const row = configToStore(DEMO_WORKSPACE, null, storable, config);
  const key = row.api_key_enc === null ? 'without an API key' : 'with an API key';
  messages.push(
    `Stored the AI settings: ${row.provider}, ${key}, ${row.enabled ? 'enabled' : 'disabled'}.`
  );
  return { config: row, messages };
};
