import { ASSET_MAX_TAGS, assetTagSchema } from '@hyllahq/api-types/assetsContract';
import { z } from 'zod';
import type { Classification, ClassificationChoice, ClassificationRequest } from './aiProviders';

/** The most tokens one call may report; a guard against nonsense, not a quota. */
const MAX_TOKENS = 1_000_000_000;

/** What a guest reports about what a call used. */
export const usageSchema = z.object({
  input_tokens: z.number().int().min(0).max(MAX_TOKENS),
  output_tokens: z.number().int().min(0).max(MAX_TOKENS),
  cost: z
    .object({
      amount: z.number().min(0).max(1_000_000),
      currency: z.string().regex(/^[A-Z]{3}$/)
    })
    .optional()
});

export type ReportedUsage = z.infer<typeof usageSchema>;

const base = {
  model: z.string().trim().min(1).max(200),
  input: z.unknown().optional(),
  usage: usageSchema.optional()
};

export const suggestResultSchema = z.object({ value: z.unknown(), ...base });

export const classifyResultSchema = z.object({
  categories: z
    .array(
      z.object({
        id: z.string(),
        confidence: z.number(),
        reason: z.string().nullable().optional()
      })
    )
    .default([]),
  family: z
    .object({ id: z.string(), confidence: z.number(), reason: z.string().nullable().optional() })
    .nullable()
    .default(null),
  ...base
});

export const tagResultSchema = z.object({ tags: z.array(z.unknown()), ...base });

export const describeResultSchema = z.object({ text: z.string(), ...base });

/** The most categories a result may place a record in. */
const MAX_CATEGORIES = 20;

const choice = (
  raw: { id: string; confidence: number; reason?: string | null | undefined },
  known: ReadonlySet<string>
): ClassificationChoice | null =>
  known.has(raw.id)
    ? {
        id: raw.id,
        confidence: Math.min(1, Math.max(0, Number.isFinite(raw.confidence) ? raw.confidence : 0)),
        reason: raw.reason?.trim() ? raw.reason.trim().slice(0, 500) : null
      }
    : null;

/** The choices that are among those the request offered, each once; others are left out. */
export const checkClassification = (
  result: z.infer<typeof classifyResultSchema>,
  request: Pick<ClassificationRequest, 'categories' | 'families'>
): Pick<Classification, 'categories' | 'family'> => {
  const categoryIds = new Set(request.categories.map(category => category.id));
  const familyIds = new Set(request.families.map(family => family.id));
  const seen = new Set<string>();
  const categories = result.categories
    .map(raw => choice(raw, categoryIds))
    .filter((found): found is ClassificationChoice => {
      if (found === null || seen.has(found.id)) return false;
      seen.add(found.id);
      return true;
    })
    .slice(0, MAX_CATEGORIES);
  return { categories, family: result.family ? choice(result.family, familyIds) : null };
};

/** The valid tags of a result that the asset does not have, each once. */
export const checkTags = (
  tags: readonly unknown[],
  has: readonly string[],
  max: number
): string[] => {
  const valid = tags.flatMap(raw => {
    const parsed = assetTagSchema.safeParse(raw);
    return parsed.success && !has.includes(parsed.data) ? [parsed.data] : [];
  });
  return [...new Set(valid)].slice(0, Math.min(max, ASSET_MAX_TAGS));
};
