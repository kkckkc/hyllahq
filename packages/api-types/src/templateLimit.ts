import { z } from 'zod';

export const TEMPLATE_LIMIT_MAX = 100_000;

export const templateLimitUnits = ['characters', 'bytes'] as const;
export type TemplateLimitUnit = (typeof templateLimitUnits)[number];

export const templateLimitSchema = z
  .object({
    max: z.number().int().min(1).max(TEMPLATE_LIMIT_MAX),
    unit: z.enum(templateLimitUnits).describe('`bytes` counts the text as UTF-8')
  })
  .describe('The most the finished text can hold. A longer one is cut after a whole word');

export type TemplateLimit = z.infer<typeof templateLimitSchema>;

const encoder = new TextEncoder();
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** Characters are counted as the length of a text attribute is. */
export const sizeOf = (text: string, unit: TemplateLimitUnit) =>
  unit === 'bytes' ? encoder.encode(text).byteLength : text.length;

/** The text within the limit, cut after a word, or inside one that does not fit on its own. */
export const limitText = (text: string, limit: TemplateLimit | undefined): string => {
  if (limit === undefined || sizeOf(text, limit.unit) <= limit.max) return text;
  let size = 0;
  let end = 0;
  for (const { segment } of graphemes.segment(text)) {
    size += sizeOf(segment, limit.unit);
    if (size > limit.max) break;
    end += segment.length;
  }
  const fitting = text.slice(0, end);
  const words = /\s/.test(text[end] ?? '') ? fitting : fitting.replace(/\S+$/, '');
  // What separated the words that are left from those that are gone
  const tidy = words.replace(/[\s,;:|-]+$/, '');
  return tidy === '' ? fitting.trim() : tidy;
};
