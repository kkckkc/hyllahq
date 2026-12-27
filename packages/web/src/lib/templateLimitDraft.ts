import {
  TEMPLATE_LIMIT_MAX,
  type TemplateLimit,
  type TemplateLimitUnit
} from '@hyllahq/api-types/templateLimit';

/** A limit as it is typed; blank for none */
export type LimitDraft = { max: string; unit: TemplateLimitUnit };

export const NO_LIMIT: LimitDraft = { max: '', unit: 'characters' };

export const limitDraft = (limit: TemplateLimit | undefined): LimitDraft =>
  limit === undefined ? NO_LIMIT : { max: String(limit.max), unit: limit.unit };

/** The limit to save as a field to spread, empty without one; null when it is not a length. */
export const limitOf = ({ max, unit }: LimitDraft): { limit?: TemplateLimit } | null => {
  const text = max.trim();
  if (text === '') return {};
  const length = /^\d+$/.test(text) ? Number(text) : 0;
  return length >= 1 && length <= TEMPLATE_LIMIT_MAX ? { limit: { max: length, unit } } : null;
};
