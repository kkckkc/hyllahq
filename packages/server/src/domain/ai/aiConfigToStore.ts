import {
  type AiConfigInput,
  AI_ANOMALY_CHECK_DEFAULT_RECORDS
} from '@hyllahq/api-types/aiContract';
import type { AiConfig } from '../../config';
import { encryptSecret } from './aiEncryption';
import { baseUrlProblem } from './aiModel';
import type { AiConfigDb } from './db/aiDatabase';

/** The settings cannot be stored as given; the message says why. */
export class AiConfigError extends Error {}

/**
 * The settings to store. A stored key is kept only while what it is sent to stays the same, so
 * that changing the provider or the base URL cannot send it somewhere else.
 */
export const configToStore = (
  workspaceId: string,
  stored: AiConfigDb | null,
  input: AiConfigInput,
  config: AiConfig
): AiConfigDb => {
  const baseUrl = input.base_url?.trim() || null;
  if (baseUrl !== null) {
    if (input.provider !== 'openai') throw new AiConfigError('Only openai takes a base URL');
    const problem = baseUrlProblem(baseUrl, config);
    if (problem !== null) throw new AiConfigError(problem);
  }

  const sameTarget = stored?.provider === input.provider && stored.base_url === baseUrl;
  let apiKey = sameTarget ? stored.api_key_enc : null;
  if (input.api_key === null) apiKey = null;
  else if (input.api_key !== undefined) {
    if (!config.encryption) {
      throw new AiConfigError(
        'The installation cannot store API keys: AI_ENCRYPTION_KEY is not set'
      );
    }
    apiKey = encryptSecret(input.api_key.trim(), config.encryption);
  } else if (stored?.api_key_enc && !sameTarget) {
    throw new AiConfigError('Enter the API key again when changing the provider or the base URL');
  }
  if (baseUrl !== null && apiKey === null) throw new AiConfigError('A base URL needs an API key');

  return {
    workspace_id: workspaceId,
    enabled: input.enabled,
    provider: input.provider,
    api_key_enc: apiKey,
    base_url: baseUrl,
    model: input.model?.trim() || null,
    temperature: input.temperature,
    system_prompt: input.system_prompt?.trim() || null,
    anomaly_check: input.anomaly_check ?? stored?.anomaly_check ?? false,
    anomaly_check_max_records:
      input.anomaly_check_max_records ??
      stored?.anomaly_check_max_records ??
      AI_ANOMALY_CHECK_DEFAULT_RECORDS,
    updated_at: new Date()
  };
};
