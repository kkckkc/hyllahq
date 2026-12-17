import { type AiClassification, BUILT_IN_AI_PROVIDER } from '@hyllahq/api-types/aiContract';
import { plainText } from '@hyllahq/api-types/quality';
import { displayValue } from '../catalog/levelAttributes';
import { t } from '../i18n/i18n';

export const providerLabel = (code: string, label?: string) =>
  code === BUILT_IN_AI_PROVIDER ? t('ai.builtInProvider') : (label ?? code);

export const shownValue = (value: unknown, type?: string) => {
  const text =
    type === 'rich_text' && typeof value === 'string'
      ? plainText(value.replace(/<li\b[^>]*>/gi, '• ')).trim()
      : displayValue(value);
  return text === '' ? t('common.noValue') : text;
};

/** The recorded input as text: the prompt sent to a model, otherwise the request to a provider. */
export const inputText = (input: unknown): string => {
  const { sent, request } = (input ?? {}) as { sent?: unknown; request?: unknown };
  const prompt = (sent as { system?: unknown; prompt?: unknown } | undefined) ?? {};
  if (typeof prompt.prompt === 'string') {
    return [prompt.system, prompt.prompt].filter(part => typeof part === 'string').join('\n\n');
  }
  return JSON.stringify(sent ?? request ?? input, null, 2);
};
export const kindLabel = (kind: AiClassification['kind']) =>
  kind === 'category' ? t('ai.kindCategory') : t('ai.kindFamily');

/** What is proposed, as the user reads it: the category with its tree and path, or the family. */
export const targetText = (classification: AiClassification) =>
  classification.tree
    ? `${classification.tree.label} › ${classification.target.path.join(' › ')}`
    : classification.target.label;
