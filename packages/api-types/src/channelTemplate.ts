/**
 * The templates of a channel's titles and texts. `{code}` inserts the value of an attribute,
 * `[ … ]` is left out when a placeholder inside it has no value, and `\` escapes `{ } [ ] \`.
 */

type TextPart = { kind: 'text'; text: string };
type ValuePart = { kind: 'value'; code: string };
export type TemplatePart = TextPart | ValuePart;
export type TemplateNode = TemplatePart | { kind: 'optional'; parts: TemplatePart[] };

const PROBLEMS = {
  unclosed_brace: 'A { is not closed',
  stray_brace: 'A } has no {',
  bad_placeholder: 'A placeholder must be an attribute code, such as {brand}',
  unclosed_bracket: 'A [ is not closed',
  stray_bracket: 'A ] has no [',
  nested_bracket: 'Optional [ ] parts cannot be nested'
} as const;

export type TemplateProblem = keyof typeof PROBLEMS;

export class TemplateError extends Error {
  constructor(readonly problem: TemplateProblem) {
    super(PROBLEMS[problem]);
  }
}

/** An attribute code, with the plugin's code in front for a plugin's attribute */
const CODE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;
const ESCAPABLE = new Set(['{', '}', '[', ']', '\\']);

export const parseTemplate = (template: string): TemplateNode[] => {
  const nodes: TemplateNode[] = [];
  let optional: TemplatePart[] | null = null;
  let text = '';
  const add = (part: TemplatePart) => (optional ?? nodes).push(part);
  const flush = () => {
    if (text !== '') add({ kind: 'text', text });
    text = '';
  };

  for (let index = 0; index < template.length; index++) {
    const char = template[index]!;
    const next = template[index + 1];
    if (char === '\\' && next !== undefined && ESCAPABLE.has(next)) {
      text += next;
      index++;
    } else if (char === '{') {
      const end = template.indexOf('}', index + 1);
      if (end === -1) throw new TemplateError('unclosed_brace');
      const code = template.slice(index + 1, end).trim();
      if (!CODE.test(code)) throw new TemplateError('bad_placeholder');
      flush();
      add({ kind: 'value', code });
      index = end;
    } else if (char === '}') {
      throw new TemplateError('stray_brace');
    } else if (char === '[') {
      if (optional !== null) throw new TemplateError('nested_bracket');
      flush();
      optional = [];
    } else if (char === ']') {
      if (optional === null) throw new TemplateError('stray_bracket');
      flush();
      nodes.push({ kind: 'optional', parts: optional });
      optional = null;
    } else {
      text += char;
    }
  }
  if (optional !== null) throw new TemplateError('unclosed_bracket');
  flush();
  return nodes;
};

/** The attribute codes a template inserts, each once. */
export const placeholdersOf = (nodes: readonly TemplateNode[]): string[] => [
  ...new Set(
    nodes.flatMap(node =>
      node.kind === 'optional'
        ? placeholdersOf(node.parts)
        : node.kind === 'value'
          ? [node.code]
          : []
    )
  )
];

/** The text of the template, trimmed. An empty result means there is nothing to send. */
export const renderTemplate = (
  nodes: readonly TemplateNode[],
  lookup: (code: string) => string | undefined
): string => {
  const partText = (part: TemplatePart) =>
    part.kind === 'text' ? part.text : (lookup(part.code) ?? '');
  return nodes
    .map(node => {
      if (node.kind !== 'optional') return partText(node);
      const missing = node.parts.some(part => part.kind === 'value' && partText(part) === '');
      return missing ? '' : node.parts.map(partText).join('');
    })
    .join('')
    .trim();
};
