import {
  checkId,
  type ParsedCategory,
  type ParsedTaxonomy,
  parentsFirst,
  TaxonomyFileError
} from './parsedTaxonomy';

const VERSION = /^#\s*Google_Product_Taxonomy_Version:\s*(\S+)/;
const LINE = /^(\S+)\s+-\s+(.+)$/;
const SEPARATOR = ' > ';

/** Reads Google's "taxonomy with ids" text file, in any language: `id - A > B > C` per line. */
export const parseGoogleTaxonomy = (text: string): ParsedTaxonomy => {
  let version: string | null = null;
  let duplicates = 0;
  const rows: { id: string; segments: string[] }[] = [];
  const idOfPath = new Map<string, string>();
  const seen = new Set<string>();
  for (const [index, raw] of text.split('\n').entries()) {
    const line = raw.replace(/^﻿/, '').trim();
    if (line === '') continue;
    if (line.startsWith('#')) {
      version ??= VERSION.exec(line)?.[1] ?? null;
      continue;
    }
    const match = LINE.exec(line);
    if (!match) {
      throw new TaxonomyFileError(
        `Line ${index + 1} is not 'id - category > subcategory'. Use Google's taxonomy-with-ids file.`
      );
    }
    const id = checkId(match[1]!);
    if (seen.has(id)) {
      duplicates++;
      continue;
    }
    seen.add(id);
    const segments = match[2]!.split(SEPARATOR).map(segment => segment.trim());
    idOfPath.set(segments.join(SEPARATOR), id);
    rows.push({ id, segments });
  }
  if (rows.length === 0) throw new TaxonomyFileError('The file holds no categories');
  const categories: ParsedCategory[] = rows.map(({ id, segments }) => ({
    externalId: id,
    parentId: idOfPath.get(segments.slice(0, -1).join(SEPARATOR)) ?? null,
    label: segments.at(-1)!.slice(0, 200)
  }));
  return { version, categories: parentsFirst(categories), duplicates };
};
