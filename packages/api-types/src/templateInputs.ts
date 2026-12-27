import { NON_TEMPLATE_TYPES } from './channelMappings';
import type { TemplateReference } from './channelTemplate';

type TemplateAttribute = { type: string; config?: unknown };

const PROBLEMS = {
  no_text: (code: string) => `Attribute '${code}' cannot be used in a template`,
  no_items: (code: string) => `Attribute '${code}' does not hold several values to choose from`,
  no_columns: (code: string) => `Attribute '${code}' is not a table and has no columns`,
  needs_cell: (code: string) =>
    `Attribute '${code}' is a table; name a row and a column, such as {${code}[0].column}`,
  needs_column: (code: string) =>
    `Attribute '${code}' is a table; name a column, such as ${code}[*].column`,
  unknown_column: (code: string, column = '') => `Attribute '${code}' has no column '${column}'`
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

/** The problem in words, for the messages of the API. */
export const referenceMessage = (problem: ReferenceProblem, { code, column }: TemplateReference) =>
  PROBLEMS[problem](code, column);
