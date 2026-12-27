import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { AttributeValueError, CellError } from '@hyllahq/api-types/attributeTypes/definition';
import { findAttributeType } from '@hyllahq/api-types/attributeTypes/registry';
import { listFromCell } from '@hyllahq/api-types/attributeTypes/values';
import { lookedUp, pairKey, pairSourceOf } from '@hyllahq/api-types/ruleMap';
import { isEmptyValue } from '@hyllahq/api-types/recordFilter';
import { t } from '../i18n/i18n';
import type { Pair } from './pairDrafts';

/** A quoted cell ends at a quote with nothing after it; a quote inside it is written twice. */
const QUOTED = /"((?:[^"]|"")*)"(?=[\t\r\n]|$)/y;
const PLAIN = /[^\t\r\n]*/y;
const LINE_BREAK = /\r\n?|\n/y;

/**
 * The cells of text copied from a spreadsheet. Unlike in the record grid, cells can have line
 * breaks, which spreadsheets put quotes around.
 */
export const sheetCells = (text: string): string[][] => {
  const rows: string[][] = [[]];
  let at = 0;
  const take = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (match) at = pattern.lastIndex;
    return match;
  };
  while (at < text.length) {
    const quoted = take(QUOTED);
    rows.at(-1)!.push(quoted ? quoted[1]!.replaceAll('""', '"') : take(PLAIN)![0]);
    if (text[at] === '\t') {
      at++;
      if (at === text.length) rows.at(-1)!.push('');
    } else if (take(LINE_BREAK)) rows.push([]);
  }
  return rows;
};

const same = (a: string, b: string) => pairKey(a) === pairKey(b);

/** The code of an option given by its code or label. */
const optionOf = (options: readonly { code: string; label: string }[], cell: string) =>
  (options.find(({ code }) => same(code, cell)) ?? options.find(({ label }) => same(label, cell)))
    ?.code;

/** The value a cell stands for, or undefined when it is none of the attribute. */
const readCell = (attribute: Attribute, cell: string): unknown => {
  if (attribute.type === 'select') return optionOf(attribute.config.options, cell);
  if (attribute.type === 'multi_select') {
    const { options } = attribute.config;
    // A label can have the separator in it
    const whole = optionOf(options, cell);
    if (whole !== undefined) return [whole];
    const codes = listFromCell(cell).map(item => optionOf(options, item));
    return codes.includes(undefined) ? undefined : [...new Set(codes)];
  }
  if (attribute.type === 'boolean') {
    if (same(cell, t('common.yes'))) return true;
    if (same(cell, t('common.no'))) return false;
  }
  const type = findAttributeType(attribute.type);
  if (!type) return undefined;
  try {
    const { config } = attribute;
    // The server says which rules of the attribute a value breaks
    return type.normalise(
      type.validate(type.fromCell(cell, config), config, { rule: () => {} }),
      config
    );
  } catch (error) {
    if (error instanceof CellError || error instanceof AttributeValueError) return undefined;
    throw error;
  }
};

export type SheetPairs = {
  pairs: Pair[];
  /** The rows that are left out, by number from 1, and why */
  problems: { row: number; message: string }[];
};

const isNameOf = ({ code, label }: Attribute, cell: string) =>
  same(cell, code) || same(cell, label);

/** The pairs in the first two columns of text copied from a spreadsheet. */
export const pairsFromSheet = (text: string, source: Attribute, target: Attribute): SheetPairs => {
  const left = pairSourceOf(source);
  const pairs: Pair[] = [];
  const problems: SheetPairs['problems'] = [];
  const seen = new Map<string, number>();
  for (const [index, [first = '', second = '']] of sheetCells(text).entries()) {
    if (first.trim() === '' && second.trim() === '') continue;
    if (index === 0 && isNameOf(source, first) && isNameOf(target, second)) continue;
    const row = index + 1;
    const refuse = (message: string) => problems.push({ row, message });
    if (first.trim() === '' || second.trim() === '') {
      refuse(t('rules.pasteEmpty'));
      continue;
    }
    const from = readCell(left, first);
    const to = readCell(target, second);
    if (lookedUp(from).length === 0) {
      refuse(t('rules.pasteUnread', { cell: first, name: source.label }));
    } else if (isEmptyValue(to)) {
      refuse(t('rules.pasteUnread', { cell: second, name: target.label }));
    } else if (seen.has(pairKey(from))) {
      refuse(t('rules.pasteRepeated', { cell: first, row: seen.get(pairKey(from))! }));
    } else {
      seen.set(pairKey(from), row);
      pairs.push({ from, to });
    }
  }
  return { pairs, problems };
};
