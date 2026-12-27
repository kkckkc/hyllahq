/**
 * The templates of a channel's titles and texts, and of rules. `{code}` inserts the value of an
 * attribute, `{code[0]}` one item of a list, `{code[0].column}` one cell of a table and
 * `{join(a, b[*].column, " ")}` several values with a separator between them. `[ … ]` is left out
 * when a placeholder inside it has no value, and `\` escapes `{ } [ ] \`.
 */

/** What a placeholder reads: an attribute, or with an `index` (from 0) an item or row of it. */
export type TemplateReference = {
  code: string;
  /** `*` for every row, which only a join can take */
  index?: number | '*';
  /** The column of a table */
  column?: string;
};

type TextPart = { kind: 'text'; text: string };
type ValuePart = { kind: 'value'; ref: TemplateReference };
type JoinPart = { kind: 'join'; refs: TemplateReference[]; separator: string };
export type TemplatePart = TextPart | ValuePart | JoinPart;
export type TemplateNode = TemplatePart | { kind: 'optional'; parts: TemplatePart[] };

/** Where the values of a template come from. */
export type TemplateValues = {
  /** The text of a value; empty or undefined when it is missing */
  text: (ref: TemplateReference) => string | undefined;
  /** The texts of all a value holds, for a join */
  items: (ref: TemplateReference) => readonly string[];
};

const PROBLEMS = {
  unclosed_brace: 'A { is not closed',
  stray_brace: 'A } has no {',
  bad_placeholder: 'A placeholder must be an attribute code, such as {brand}',
  bad_index: 'An item is read as {materials[0]}, and a table as {features[0].name}',
  bad_join: 'Values are joined as {join(materials, features[*].name, ", ")}',
  all_outside_join: '[*] can only be used in a join',
  unclosed_quote: 'A " is not closed',
  unclosed_bracket: 'A [ is not closed',
  stray_bracket: 'A ] has no [',
  nested_bracket: 'Optional [ ] parts cannot be nested'
} as const;

export type TemplateProblem = keyof typeof PROBLEMS;

/** A template that cannot be read; `position` counts characters from 0. */
export class TemplateError extends Error {
  constructor(
    readonly problem: TemplateProblem,
    readonly position: number
  ) {
    super(`${PROBLEMS[problem]} (at character ${position + 1})`);
  }
}

/** An attribute code, with the plugin's code in front for a plugin's attribute */
const CODE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/;
const INDEXED = /^([^[\s]+)\s*\[\s*(\*|\d{1,6})\s*\](?:\s*\.\s*([a-z][a-z0-9_]*))?$/;
const JOIN = /^\s*join\s*\(/;
const ESCAPABLE = new Set(['{', '}', '[', ']', '\\']);

const parseReference = (text: string, position: number): TemplateReference => {
  const trimmed = text.trim();
  if (CODE.test(trimmed)) return { code: trimmed };
  const [, code, index, column] = INDEXED.exec(trimmed) ?? [];
  if (code !== undefined && CODE.test(code)) {
    return {
      code,
      index: index === '*' ? '*' : Number(index),
      ...(column !== undefined && { column })
    };
  }
  const indexed = CODE.test(trimmed.split('[')[0]!.trim());
  throw new TemplateError(indexed ? 'bad_index' : 'bad_placeholder', position);
};

/** Reads the `join( … )` of the placeholder that opens at `open`; `end` is where its `}` is. */
const parseJoin = (template: string, open: number): { part: JoinPart; end: number } => {
  let index = open + 1 + JOIN.exec(template.slice(open + 1))![0].length;
  const skipSpace = () => {
    while (/\s/.test(template[index] ?? '')) index++;
  };
  const expect = (char: string) => {
    skipSpace();
    if (template[index] !== char) throw new TemplateError('bad_join', index);
    index++;
  };

  const refs: TemplateReference[] = [];
  skipSpace();
  while (template[index] !== '"') {
    const start = index;
    while (index < template.length && !',(){}"'.includes(template[index]!)) index++;
    if (template[index] !== ',' || template.slice(start, index).trim() === '') {
      throw new TemplateError('bad_join', index);
    }
    refs.push(parseReference(template.slice(start, index), start));
    index++;
    skipSpace();
  }
  if (refs.length === 0) throw new TemplateError('bad_join', index);

  const quote = index++;
  let separator = '';
  while (template[index] !== '"') {
    if (template[index] === '\\' && ['"', '\\'].includes(template[index + 1] ?? '')) index++;
    if (index >= template.length) throw new TemplateError('unclosed_quote', quote);
    separator += template[index++];
  }
  index++;
  expect(')');
  expect('}');
  return { part: { kind: 'join', refs, separator }, end: index - 1 };
};

/** Reads the placeholder that opens at `open`; `end` is where its `}` is. */
const parsePlaceholder = (template: string, open: number): { part: TemplatePart; end: number } => {
  if (JOIN.test(template.slice(open + 1))) return parseJoin(template, open);
  const end = template.indexOf('}', open + 1);
  if (end === -1) throw new TemplateError('unclosed_brace', open);
  const ref = parseReference(template.slice(open + 1, end), open);
  if (ref.index === '*') throw new TemplateError('all_outside_join', open);
  return { part: { kind: 'value', ref }, end };
};

export const parseTemplate = (template: string): TemplateNode[] => {
  const nodes: TemplateNode[] = [];
  let optional: TemplatePart[] | null = null;
  let opened = 0;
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
      const { part, end } = parsePlaceholder(template, index);
      flush();
      add(part);
      index = end;
    } else if (char === '}') {
      throw new TemplateError('stray_brace', index);
    } else if (char === '[') {
      if (optional !== null) throw new TemplateError('nested_bracket', index);
      flush();
      optional = [];
      opened = index;
    } else if (char === ']') {
      if (optional === null) throw new TemplateError('stray_bracket', index);
      flush();
      nodes.push({ kind: 'optional', parts: optional });
      optional = null;
    } else {
      text += char;
    }
  }
  if (optional !== null) throw new TemplateError('unclosed_bracket', opened);
  flush();
  return nodes;
};

/** Everything a template reads, and whether it is read by a join. */
export const referencesOf = (
  nodes: readonly TemplateNode[]
): { ref: TemplateReference; joined: boolean }[] =>
  nodes.flatMap(node => {
    if (node.kind === 'optional') return referencesOf(node.parts);
    if (node.kind === 'value') return [{ ref: node.ref, joined: false }];
    return node.kind === 'join' ? node.refs.map(ref => ({ ref, joined: true })) : [];
  });

/** The attribute codes a template inserts, each once. */
export const placeholdersOf = (nodes: readonly TemplateNode[]): string[] => [
  ...new Set(referencesOf(nodes).map(({ ref }) => ref.code))
];

/** The items with the separator between them, without empty ones or repeats in another case. */
const joined = (items: readonly string[], separator: string) => {
  const kept = new Map<string, string>();
  for (const item of items.map(text => text.trim())) {
    const key = item.toLowerCase();
    if (item !== '' && !kept.has(key)) kept.set(key, item);
  }
  return [...kept.values()].join(separator);
};

const partText = (part: TemplatePart, values: TemplateValues): string => {
  if (part.kind === 'text') return part.text;
  if (part.kind === 'value') return values.text(part.ref) ?? '';
  return joined(
    part.refs.flatMap(ref => values.items(ref)),
    part.separator
  );
};

const isMissing = (part: TemplatePart, values: TemplateValues) =>
  part.kind !== 'text' && partText(part, values) === '';

/** Whether a placeholder outside the optional parts has no value. */
export const missesRequired = (nodes: readonly TemplateNode[], values: TemplateValues) =>
  nodes.some(node => node.kind !== 'optional' && isMissing(node, values));

/** The text of the template, trimmed. An empty result means there is nothing to send. */
export const renderTemplate = (nodes: readonly TemplateNode[], values: TemplateValues): string =>
  nodes
    .map(node => {
      if (node.kind !== 'optional') return partText(node, values);
      return node.parts.some(part => isMissing(part, values))
        ? ''
        : node.parts.map(part => partText(part, values)).join('');
    })
    .join('')
    .trim();
