import { z } from 'zod';
import type { ReturnedTranslation, TranslationSegment } from './translationServices';

/** The JSON a `translate` function of a sandboxed bundle returns. */
export const translateResultSchema = z.object({
  translations: z.array(
    z.object({
      key: z.string(),
      value: z.unknown(),
      details: z.record(z.string(), z.unknown()).optional()
    })
  )
});

/** What the guest was sent of a segment: no ids of records or attributes leave the host. */
export const guestSegmentOf = (segment: TranslationSegment) => ({
  key: segment.key,
  type: segment.type,
  max_length: segment.max_length,
  source: segment.source,
  context: segment.context,
  ...(segment.glossary ? { glossary: segment.glossary } : {}),
  ...(segment.memory ? { memory: segment.memory } : {})
});

export type CheckedTranslations = {
  /** Set when the result does not answer for the segments sent; none of it can be used */
  problem: string | null;
  translations: ReturnedTranslation[];
  /** Segments with no translation, or one that cannot be used, and why */
  errors: Map<string, string>;
};

/**
 * Checks a result against the segments sent: a key that was not sent or is answered twice
 * makes the whole result invalid; a missing or unusable translation only fails its segment.
 */
export const checkTranslations = (
  segments: readonly TranslationSegment[],
  result: z.infer<typeof translateResultSchema>
): CheckedTranslations => {
  const sent = new Map(segments.map(segment => [segment.key, segment]));
  const seen = new Set<string>();
  for (const { key } of result.translations) {
    if (!sent.has(key))
      return {
        problem: `a translation for '${key}', which was not sent`,
        translations: [],
        errors: new Map()
      };
    if (seen.has(key))
      return {
        problem: `more than one translation for '${key}'`,
        translations: [],
        errors: new Map()
      };
    seen.add(key);
  }
  const errors = new Map<string, string>();
  const translations: ReturnedTranslation[] = [];
  for (const returned of result.translations) {
    const segment = sent.get(returned.key)!;
    if (typeof returned.value !== 'string' || returned.value.trim() === '') {
      errors.set(returned.key, 'The service returned no text for the value');
    } else if (segment.max_length !== null && returned.value.length > segment.max_length) {
      errors.set(returned.key, `The translation has more than ${segment.max_length} characters`);
    } else {
      translations.push({
        key: returned.key,
        value: returned.value,
        ...(returned.details ? { details: returned.details } : {})
      });
    }
  }
  for (const segment of segments) {
    if (!seen.has(segment.key)) errors.set(segment.key, 'The service did not translate the value');
  }
  return { problem: null, translations, errors };
};
