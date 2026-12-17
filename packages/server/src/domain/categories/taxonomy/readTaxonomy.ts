import { createHash } from 'node:crypto';
import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import { parseAmazonTaxonomy } from './parseAmazon';
import { parseGoogleTaxonomy } from './parseGoogle';
import { TaxonomyFileError } from './parsedTaxonomy';

/** Parses a taxonomy file of the source, with a hash of its content. */
export const readTaxonomy = (source: TaxonomySource, bytes: Uint8Array) => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new TaxonomyFileError('The file must be text in UTF-8');
  }
  return {
    parsed: source === 'google' ? parseGoogleTaxonomy(text) : parseAmazonTaxonomy(text),
    hash: createHash('sha256').update(bytes).digest('hex')
  };
};
