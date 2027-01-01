import { NON_TEMPLATE_TYPES } from './channelMappings';
import type { TemplateReference } from './channelTemplate';

type TemplateAttribute = { type: string; config?: unknown };

const PROBLEMS = {
  no_text: (subject: string, code: string) => `${subject} '${code}' cannot be used in a template`,
  no_items: (subject: string, code: string) =>
    `${subject} '${code}' does not hold several values to choose from`,
  no_columns: (subject: string, code: string) =>
    `${subject} '${code}' is not a table and has no columns`,
  needs_cell: (subject: string, code: string) =>
    `${subject} '${code}' is a table; name a row and a column, such as {${code}[0].column}`,
  needs_column: (subject: string, code: string) =>
    `${subject} '${code}' is a table; name a column, such as ${code}[*].column`,
  unknown_column: (subject: string, code: string, column = '') =>
    `${subject} '${code}' has no column '${column}'`
} as const;

export type ReferenceProblem = keyof typeof PROBLEMS;

/** Why a template cannot read this from the attribute, or null when it can. */
export const referenceProblem = (
  { index, column }: TemplateReference,
  { type, config }: TemplateAttribute,
  joined: boolean
): ReferenceProblem | null => {
  if (type === 'table') {
    if (index === undefined || column === undefined) return joined ? 'needs_column' : 'needs_cell';
    const { columns = [] } = (config ?? {}) as { columns?: { code: string }[] };
    return columns.some(({ code }) => code === column) ? null : 'unknown_column';
  }
  if (NON_TEMPLATE_TYPES.includes(type)) return 'no_text';
  if (index === undefined) return null;
  if (type !== 'multi_select') return 'no_items';
  return column === undefined ? null : 'no_columns';
};

/** The types that a template on a delivery target can read, unlike one of attributes */
const LINK_TYPES: readonly string[] = ['asset_reference', 'entity_reference'];

/**
 * Why a template on a delivery target cannot read this from a field of the channel, or null when it
 * can. The field has the type of its attribute, and that of a text when it is a templated one.
 */
export const fieldProblem = (
  ref: TemplateReference,
  field: TemplateAttribute,
  joined: boolean
): ReferenceProblem | null => {
  if (!LINK_TYPES.includes(field.type)) return referenceProblem(ref, field, joined);
  return ref.column === undefined ? null : 'no_columns';
};

/** The problem in words, for the messages of the API. */
export const referenceMessage = (
  problem: ReferenceProblem,
  { code, column }: TemplateReference,
  subject: 'Attribute' | 'Field' = 'Attribute'
) => PROBLEMS[problem](subject, code, column);
