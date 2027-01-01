/**
 * The templates of a channel's titles and texts, and of rules. `{code}` inserts the value of an
 * attribute, `{code[0]}` one item of a list, `{code[0].column}` one cell of a table and
 * `{join(a, b[*].column, " ")}` several values with a separator between them. `[ … ]` is left out
 * when a placeholder inside it has no value, and `\` escapes `{ } [ ] \`.
 *
 * The templates of a delivery target read the fields of the channel instead, see
 * `parseFieldTemplate`. There any name can be read in quotes: `{"Item name"}`.
 */

/** What a placeholder reads: an attribute or a field of the channel, or with an `index` (from 0) an item or row of it. */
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
  bad_field: 'A placeholder must be a field of the channel, such as {brand} or {"Item name"}',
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
/** The name of a field that can be read without quotes; a dot is a part of the name */
const FIELD = /^[\p{L}_][\p{L}\p{N}_-]*(\.[\p{L}\p{N}_-]+)*$/u;
const BARE = /^[^[\s]+/;
const ITEM = /^\s*\[\s*(\*|\d{1,6})\s*\](?:\s*\.\s*([a-z][a-z0-9_]*))?$/;
const JOIN = /^\s*join\s*\(/;
const ESCAPABLE = new Set(['{', '}', '[', ']', '\\']);

/** Where the name of a field is in a template, with its quotes. */
type NamePlace = { name: string; start: number; end: number };

/** How a template is read: of fields, any name can be quoted. */
type Reading = { template: string; fields: boolean; names: NamePlace[] };

/** Reads the text in quotes that opens at `open`; `end` is after the closing one. */
const readQuoted = (template: string, open: number): { text: string; end: number } => {
  let index = open + 1;
  let text = '';
  while (template[index] !== '"') {
    if (template[index] === '\\' && ['"', '\\'].includes(template[index + 1] ?? '')) index++;
    if (index >= template.length) throw new TemplateError('unclosed_quote', open);
    text += template[index++];
  }
  return { text, end: index + 1 };
};

/** The first of the characters from `start` on, or the end. Those in the quotes of a name are skipped. */
const findEnd = ({ template, fields }: Reading, start: number, characters: string) => {
  let index = start;
  while (index < template.length && !characters.includes(template[index]!)) {
    index = fields && template[index] === '"' ? readQuoted(template, index).end : index + 1;
  }
  return index;
};

/** Reads what is referred to between `start` and `end`; a problem is at `position`. */
const parseReference = (
  { template, fields, names }: Reading,
  start: number,
  end: number,
  position: number
): TemplateReference => {
  const text = template.slice(start, end);
  const at = start + text.length - text.trimStart().length;
  const trimmed = text.trim();
  const quoted = fields && trimmed.startsWith('"');
  const nameEnd = quoted
    ? readQuoted(template, at).end
    : at + (BARE.exec(trimmed)?.[0].length ?? 0);
  const code = quoted ? readQuoted(template, at).text : template.slice(at, nameEnd);
  const isName = quoted ? code.trim() !== '' : (fields ? FIELD : CODE).test(code);
  const rest = trimmed.slice(nameEnd - at);
  const [, index, column] = ITEM.exec(rest) ?? [];
  if (!isName || (rest !== '' && !rest.trimStart().startsWith('['))) {
    throw new TemplateError(fields ? 'bad_field' : 'bad_placeholder', position);
  }
  if (rest !== '' && index === undefined) throw new TemplateError('bad_index', position);
  names.push({ name: code, start: at, end: nameEnd });
  if (index === undefined) return { code };
  return {
    code,
    index: index === '*' ? '*' : Number(index),
    ...(column !== undefined && { column })
  };
};

/** Reads the `join( … )` of the placeholder that opens at `open`; `end` is where its `}` is. */
const parseJoin = (reading: Reading, open: number): { part: JoinPart; end: number } => {
  const { template, fields } = reading;
  let index = open + 1 + JOIN.exec(template.slice(open + 1))![0].length;
  const skipSpace = () => {
    while (/\s/.test(template[index] ?? '')) index++;
  };
  const expect = (char: string) => {
    skipSpace();
    if (template[index] !== char) throw new TemplateError('bad_join', index);
    index++;
  };
  /** Of the texts in quotes, only the separator is followed by the end of the join. */
  const isSeparator = () =>
    template[index] === '"' &&
    (!fields || !/^\s*[,[]/.test(template.slice(readQuoted(template, index).end)));

  const refs: TemplateReference[] = [];
  skipSpace();
  while (!isSeparator()) {
    const start = index;
    index = findEnd(reading, start, fields ? ',(){}' : ',(){}"');
    if (template[index] !== ',' || template.slice(start, index).trim() === '') {
      throw new TemplateError('bad_join', index);
    }
    refs.push(parseReference(reading, start, index, start));
    index++;
    skipSpace();
  }
  if (refs.length === 0) throw new TemplateError('bad_join', index);

  const { text: separator, end } = readQuoted(template, index);
  index = end;
  expect(')');
  expect('}');
  return { part: { kind: 'join', refs, separator }, end: index - 1 };
};

/** Reads the placeholder that opens at `open`; `end` is where its `}` is. */
const parsePlaceholder = (reading: Reading, open: number): { part: TemplatePart; end: number } => {
  const { template } = reading;
  if (JOIN.test(template.slice(open + 1))) return parseJoin(reading, open);
  const end = findEnd(reading, open + 1, '}');
  if (end === template.length) throw new TemplateError('unclosed_brace', open);
  const ref = parseReference(reading, open + 1, end, open);
  if (ref.index === '*') throw new TemplateError('all_outside_join', open);
  return { part: { kind: 'value', ref }, end };
};

const parse = (reading: Reading): TemplateNode[] => {
  const { template } = reading;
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
      const { part, end } = parsePlaceholder(reading, index);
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

/** Reads a template of attributes. */
export const parseTemplate = (template: string): TemplateNode[] =>
  parse({ template, fields: false, names: [] });

/** Reads a template of fields of the channel, whose `code` is the name of a field. */
export const parseFieldTemplate = (template: string): TemplateNode[] =>
  parse({ template, fields: true, names: [] });

/** The name of a field as a template reads it, in quotes when it needs them. */
export const fieldPlaceholder = (name: string) =>
  FIELD.test(name) ? name : `"${name.replace(/["\\]/g, '\\$&')}"`;

/** The template with other names for fields. One that cannot be read is left as it is. */
export const renameFields = (template: string, renamed: (name: string) => string): string => {
  const names: NamePlace[] = [];
  try {
    parse({ template, fields: true, names });
  } catch (error) {
    if (error instanceof TemplateError) return template;
    throw error;
  }
  return names.reduceRight((text, { name, start, end }) => {
    const now = renamed(name);
    return now === name ? text : text.slice(0, start) + fieldPlaceholder(now) + text.slice(end);
  }, template);
};

/** The names of the fields a template reads, each once; none for one that cannot be read. */
export const fieldsOfTemplate = (template: string): string[] => {
  try {
    return placeholdersOf(parseFieldTemplate(template));
  } catch (error) {
    if (error instanceof TemplateError) return [];
    throw error;
  }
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

/** The attribute codes, or names of fields, a template inserts, each once. */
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
