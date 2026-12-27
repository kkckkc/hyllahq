import {
  parseTemplate,
  referencesOf,
  TemplateError,
  type TemplateProblem,
  type TemplateReference
} from '@hyllahq/api-types/channelTemplate';
import { NON_TEMPLATE_TYPES } from '@hyllahq/api-types/channelMappings';
import { type ReferenceProblem, referenceProblem } from '@hyllahq/api-types/templateInputs';
import { t } from '../i18n/i18n';

export type TemplateAttribute = { code: string; type: string; config?: unknown };

const PROBLEMS: Record<TemplateProblem, () => string> = {
  unclosed_brace: () => t('templates.unclosedBrace'),
  stray_brace: () => t('templates.strayBrace'),
  bad_placeholder: () => t('templates.badPlaceholder'),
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

/** Explains what is wrong with a template text, and where it cannot be read, or null. */
export const templateProblem = (text: string, attributes: readonly TemplateAttribute[]) => {
  try {
    for (const { ref, joined } of referencesOf(parseTemplate(text))) {
      const attribute = attributes.find(candidate => candidate.code === ref.code);
      if (attribute === undefined) return t('templates.unknown', { code: ref.code });
      const problem = referenceProblem(ref, attribute, joined);
      if (problem !== null) return referenceText(problem, ref, attribute);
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

/** How a template reads the attribute, or null when it cannot. */
export const placeholderOf = (attribute: TemplateAttribute) => {
  if (attribute.type === 'table') return `{${attribute.code}[0].${firstColumnOf(attribute)}}`;
  return NON_TEMPLATE_TYPES.includes(attribute.type) ? null : `{${attribute.code}}`;
};

/** What a template can do with lists, with examples. */
export const listsHint = () =>
  t('templates.listsHint', {
    item: '{materials[0]}',
    cell: '{features[0].name}',
    join: '{join(materials, features[*].name, ", ")}'
  });
