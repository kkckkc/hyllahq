import {
  fieldPlaceholder,
  parseFieldTemplate,
  parseTemplate,
  referencesOf,
  TemplateError,
  type TemplateNode,
  type TemplateProblem,
  type TemplateReference
} from '@hyllahq/api-types/channelTemplate';
import { NON_TEMPLATE_TYPES } from '@hyllahq/api-types/channelMappings';
import {
  fieldProblem,
  type ReferenceProblem,
  referenceProblem
} from '@hyllahq/api-types/templateInputs';
import { t } from '../i18n/i18n';

/** What a template can read: an attribute by its code, or a field of a channel by its name. */
export type TemplateAttribute = { code: string; type: string; config?: unknown };

const PROBLEMS: Record<TemplateProblem, () => string> = {
  unclosed_brace: () => t('templates.unclosedBrace'),
  stray_brace: () => t('templates.strayBrace'),
  bad_placeholder: () => t('templates.badPlaceholder'),
  bad_field: () => t('templates.badField', { quoted: '{"Item name"}' }),
  bad_index: () => t('templates.badIndex'),
  bad_join: () => t('templates.badJoin'),
  all_outside_join: () => t('templates.allOutsideJoin'),
  unclosed_quote: () => t('templates.unclosedQuote'),
  unclosed_bracket: () => t('templates.unclosedBracket'),
  stray_bracket: () => t('templates.strayBracket'),
  nested_bracket: () => t('templates.nestedBracket')
};

const firstColumnOf = ({ config }: TemplateAttribute) =>
  (config as { columns?: { code: string }[] } | undefined)?.columns?.[0]?.code ?? 'column';

const referenceText = (
  problem: ReferenceProblem,
  { code, column = '' }: TemplateReference,
  attribute: TemplateAttribute
) => {
  const example = firstColumnOf(attribute);
  return {
    no_text: () => t('templates.noText', { code }),
    no_items: () => t('templates.noItems', { code }),
    no_columns: () => t('templates.noColumns', { code }),
    needs_cell: () => t('templates.needsCell', { code, example: `{${code}[0].${example}}` }),
    needs_column: () => t('templates.needsColumn', { code, example: `${code}[*].${example}` }),
    unknown_column: () => t('templates.unknownColumn', { code, column })
  }[problem]();
};

const fieldText = (
  problem: ReferenceProblem,
  { code, column = '' }: TemplateReference,
  field: TemplateAttribute
) => {
  const read = fieldPlaceholder(code);
  const example = firstColumnOf(field);
  return {
    no_text: () => t('templates.fieldNoText', { field: code }),
    no_items: () => t('templates.fieldNoItems', { field: code }),
    no_columns: () => t('templates.fieldNoColumns', { field: code }),
    needs_cell: () =>
      t('templates.fieldNeedsCell', { field: code, example: `{${read}[0].${example}}` }),
    needs_column: () =>
      t('templates.fieldNeedsColumn', { field: code, example: `${read}[*].${example}` }),
    unknown_column: () => t('templates.fieldUnknownColumn', { field: code, column })
  }[problem]();
};

/** Explains what is wrong with a text, by what it reads and how that is checked. */
const problemOf = (
  text: string,
  known: readonly TemplateAttribute[],
  {
    parse,
    check,
    explain,
    unknown
  }: {
    parse: (text: string) => TemplateNode[];
    check: typeof referenceProblem;
    explain: typeof referenceText;
    unknown: (code: string) => string;
  }
) => {
  try {
    for (const { ref, joined } of referencesOf(parse(text))) {
      const source = known.find(({ code }) => code === ref.code);
      if (source === undefined) return unknown(ref.code);
      const problem = check(ref, source, joined);
      if (problem !== null) return explain(problem, ref, source);
    }
    return null;
  } catch (error) {
    if (!(error instanceof TemplateError)) throw error;
    return t('templates.at', {
      problem: PROBLEMS[error.problem](),
      position: error.position + 1
    });
  }
};

/** Explains what is wrong with a template text, and where it cannot be read, or null. */
export const templateProblem = (text: string, attributes: readonly TemplateAttribute[]) =>
  problemOf(text, attributes, {
    parse: parseTemplate,
    check: referenceProblem,
    explain: referenceText,
    unknown: code => t('templates.unknown', { code })
  });

/** The same for a template that reads the fields of a channel. */
export const fieldTemplateProblem = (text: string, fields: readonly TemplateAttribute[]) =>
  problemOf(text, fields, {
    parse: parseFieldTemplate,
    check: fieldProblem,
    explain: fieldText,
    unknown: field => t('templates.fieldUnknown', { field })
  });

/** How a template reads the attribute, or null when it cannot. */
export const placeholderOf = (attribute: TemplateAttribute) => {
  if (attribute.type === 'table') return `{${attribute.code}[0].${firstColumnOf(attribute)}}`;
  return NON_TEMPLATE_TYPES.includes(attribute.type) ? null : `{${attribute.code}}`;
};

/** How a template reads the field of a channel, or null when it cannot. */
export const fieldPlaceholderOf = (field: TemplateAttribute) => {
  const name = fieldPlaceholder(field.code);
  const whole = field.type === 'table' ? `{${name}[0].${firstColumnOf(field)}}` : `{${name}}`;
  return fieldTemplateProblem(whole, [field]) === null ? whole : null;
};

/** What a template can do with lists, with examples. */
export const listsHint = () =>
  t('templates.listsHint', {
    item: '{materials[0]}',
    cell: '{features[0].name}',
    join: '{join(materials, features[*].name, ", ")}'
  });
