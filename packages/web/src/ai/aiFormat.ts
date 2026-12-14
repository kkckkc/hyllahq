import { BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { displayValue } from '../catalog/levelAttributes';
import { t } from '../i18n/i18n';

export const providerLabel = (code: string, label?: string) =>
  code === BUILT_IN_AI_PROVIDER ? t('ai.builtInProvider') : (label ?? code);

export const shownValue = (value: unknown) => displayValue(value) || t('common.noValue');

/** The recorded input as text: the prompt sent to a model, otherwise the request to a provider. */
export const inputText = (input: unknown): string => {
  const { sent, request } = (input ?? {}) as { sent?: unknown; request?: unknown };
  const prompt = (sent as { system?: unknown; prompt?: unknown } | undefined) ?? {};
  if (typeof prompt.prompt === 'string') {
    return [prompt.system, prompt.prompt].filter(part => typeof part === 'string').join('\n\n');
  }
  return JSON.stringify(sent ?? request ?? input, null, 2);
};
