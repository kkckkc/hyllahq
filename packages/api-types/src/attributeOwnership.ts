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

/** Values of the attribute can be edited by hand only when the UI owns it. */
export const isUiEditable = (sources: readonly string[]) => ownerOf(sources) === UI_SOURCE;
