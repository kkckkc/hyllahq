import { z } from 'zod';

/** The source of values set by hand in the UI, or through the API by a person or token. */
export const UI_SOURCE = 'ui';

/**
 * The policy an attribute gets unless told otherwise: values set by hand win, then rules, then
 * any other source. Everyone may write.
 */
export const DEFAULT_SOURCES: readonly string[] = [UI_SOURCE, 'rule:*', '*'];

/**
 * One entry of an ownership policy: an exact source (`ui`, `import`, `import:erp`, `rule:<id>`),
 * every source with a prefix (`import:*`), or any source (`*`).
 */
export const sourcePatternSchema = z
  .string()
  .regex(
    /^(\*|[a-z][a-z0-9_-]*(:(\*|[a-z0-9_.-]{1,48}))?)$/,
    "Use a source such as 'ui' or 'import:erp', a prefix such as 'import:*', or '*'"
  );

/** Which sources may write an attribute, highest precedence first; the first is its owner. */
export const sourcesSchema = z
  .array(sourcePatternSchema)
  .min(1)
  .max(50)
  .refine(sources => new Set(sources).size === sources.length, 'List each source once')
  .describe(
    'The sources that may write the attribute, highest precedence first. The first owns it; ' +
      "when that is not 'ui' the attribute is read-only in the UI"
  );

const matches = (pattern: string, source: string) => {
  if (pattern === '*') return true;
  if (pattern.endsWith(':*')) return source.startsWith(pattern.slice(0, -1));
  return pattern === source;
};

/** The precedence of a source under a policy, lower wins; null when it may not write. */
export const sourceRank = (sources: readonly string[], source: string): number | null => {
  const index = sources.findIndex(pattern => matches(pattern, source));
  return index === -1 ? null : index;
};

export const mayWrite = (sources: readonly string[], source: string) =>
  sourceRank(sources, source) !== null;

/** The source that owns the attribute: the first of its policy. */
export const ownerOf = (sources: readonly string[]) => sources[0] ?? UI_SOURCE;

/** The source of values a rule derives. */
export const isRuleSource = (source: string) => source.startsWith('rule:');

/** The source of values an AI provider proposed and a person accepted. */
export const aiSource = (provider: string) => `ai:${provider}`;

export const isAiSource = (source: string) => source.startsWith('ai:');

/** The source of values a translation service returned for a job a person sent it. */
export const translationSource = (service: string) => `translation:${service}`;

export const isTranslationSource = (source: string) => source.startsWith('translation:');

/**
 * A source that writes on behalf of a person: by hand, an AI proposal they accepted, or a
 * translation they asked for. A value of one of these can be set aside by a newer one of another.
 */
export const isRequestedSource = (source: string) =>
  source === UI_SOURCE || isAiSource(source) || isTranslationSource(source);

/**
 * A source that brings data from outside, such as an import, as opposed to a hand edit, a rule,
 * an AI proposal a person accepted or a translation a person asked for. A change it makes to a
 * value set by hand is raised as a conflict to review.
 */
export const isUpstreamSource = (source: string) =>
  !isRequestedSource(source) && !isRuleSource(source);

/** Values of the attribute can be edited by hand only when the UI owns it. */
export const isUiEditable = (sources: readonly string[]) => ownerOf(sources) === UI_SOURCE;

/** The pattern of a policy a source matches, which gives it its rank; null when none does. */
export const matchedPattern = (sources: readonly string[], source: string): string | null =>
  sources.find(pattern => matches(pattern, source)) ?? null;

/** Where the policy that applies to an attribute is set. */
export const policyOriginSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('attribute') }),
    z.object({
      kind: z.literal('group'),
      group_id: z.string(),
      code: z.string()
    }),
    z.object({ kind: z.literal('default') })
  ])
  .describe(
    'Where the policy is set: on the attribute, on one of its groups, or the default when neither sets one'
  );

export type PolicyOrigin = z.infer<typeof policyOriginSchema>;

/** A group an attribute belongs to, with the policy it sets for its members, if any. */
export type PolicyGroup = {
  id: string;
  code: string;
  sources: readonly string[] | null;
};

export type EffectivePolicy = {
  sources: readonly string[];
  from: PolicyOrigin;
};

/**
 * The groups that would each give an attribute its policy. An attribute with its own policy
 * inherits nothing; one that inherits may get it from at most one group, so which applies is
 * never a matter of order.
 */
export const policyOverlap = (
  own: readonly string[] | null,
  groups: readonly PolicyGroup[]
): PolicyGroup[] => {
  if (own !== null) return [];
  const setting = groups.filter(group => group.sources !== null);
  return setting.length > 1 ? setting : [];
};

/**
 * The policy that applies to an attribute: its own, otherwise the one its group sets, otherwise
 * `DEFAULT_SOURCES`. Callers refuse an overlap before it is stored; should one exist anyway, the
 * first group wins so resolution stays deterministic.
 */
export const effectivePolicy = (
  own: readonly string[] | null,
  groups: readonly PolicyGroup[]
): EffectivePolicy => {
  if (own !== null) return { sources: own, from: { kind: 'attribute' } };
  const group = groups.find(candidate => candidate.sources !== null);
  if (group?.sources) {
    return {
      sources: group.sources,
      from: { kind: 'group', group_id: group.id, code: group.code }
    };
  }
  return { sources: DEFAULT_SOURCES, from: { kind: 'default' } };
};
