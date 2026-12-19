import { SaxesParser } from 'saxes';
import {
  checkId,
  type ParsedCategory,
  type ParsedTaxonomy,
  parentsFirst,
  TaxonomyFileError
} from './parsedTaxonomy';

const CHUNK = 64 * 1024;
/** The levels of GPC that become categories; brick attributes below them are not read. */
const LEVELS = new Set(['segment', 'family', 'class', 'brick']);

const attribute = (attributes: Record<string, unknown>, ...names: string[]) => {
  for (const name of names) {
    const value = attributes[name];
    if (typeof value === 'string' && value.trim() !== '') return value.trim();
  }
  return null;
};

/**
 * Reads a GS1 Global Product Classification release in XML: segments, families, classes and bricks,
 * each nested in the one above it and named by its `code` and `text`. A release holds one language.
 */
export const parseGpcTaxonomy = (text: string): ParsedTaxonomy => {
  const categories: ParsedCategory[] = [];
  const seen = new Set<string>();
  /** The codes of the open levels, the innermost last. */
  const open: string[] = [];
  let depth = 0;
  let duplicates = 0;
  let version: string | null = null;
  let bricks = 0;

  const parser = new SaxesParser({ xmlns: false });
  parser.on('error', error => {
    throw new TaxonomyFileError(`The file is not valid XML: ${error.message}`);
  });
  parser.on('opentag', tag => {
    const name = tag.name.toLowerCase();
    if (depth++ === 0) version = attribute(tag.attributes, 'version', 'dateUtc', 'date');
    if (!LEVELS.has(name)) return;
    const code = checkId(attribute(tag.attributes, 'code') ?? '');
    const label = attribute(tag.attributes, 'text', 'title') ?? code;
    if (seen.has(code)) duplicates++;
    else {
      seen.add(code);
      if (name === 'brick') bricks++;
      categories.push({
        externalId: code,
        parentId: open.at(-1) ?? null,
        label: label.slice(0, 200)
      });
    }
    open.push(code);
  });
  parser.on('closetag', tag => {
    depth--;
    if (LEVELS.has(tag.name.toLowerCase())) open.pop();
  });
  for (let start = 0; start < text.length; start += CHUNK) {
    parser.write(text.slice(start, start + CHUNK));
  }
  parser.close();

  if (bricks === 0) {
    throw new TaxonomyFileError('The file holds no GPC bricks. Use a GS1 GPC release (XML).');
  }
  return { version, categories: parentsFirst(categories), duplicates };
};
