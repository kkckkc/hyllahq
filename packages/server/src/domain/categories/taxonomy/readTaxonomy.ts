import { createHash } from 'node:crypto';
import type { TaxonomySource } from '@hyllahq/api-types/taxonomiesContract';
import { unzipSync } from 'fflate';
import { parseAmazonTaxonomy } from './parseAmazon';
import { parseEtimRelease } from './parseEtim';
import { parseGoogleTaxonomy } from './parseGoogle';
import { parseGpcTaxonomy } from './parseGpc';
import { TaxonomyFileError } from './parsedTaxonomy';

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b;

/** The release file of a ZIP; ETIM and GS1 publish their releases zipped. */
const unzipRelease = (bytes: Uint8Array) => {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, { filter: file => /\.xml$/i.test(file.name) });
  } catch {
    throw new TaxonomyFileError('The file is not a valid ZIP archive');
  }
  const largest = Object.values(files).sort((a, b) => b.byteLength - a.byteLength)[0];
  if (!largest) throw new TaxonomyFileError('The ZIP archive holds no XML file');
  return largest;
};

/** Parses a taxonomy file of the source, with a hash of its content. */
export const readTaxonomy = (source: TaxonomySource, bytes: Uint8Array, language?: string) => {
  const content =
    (source === 'etim' || source === 'gpc') && isZip(bytes) ? unzipRelease(bytes) : bytes;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(content);
  } catch {
    throw new TaxonomyFileError('The file must be text in UTF-8');
  }
  const parsed =
    source === 'google'
      ? parseGoogleTaxonomy(text)
      : source === 'amazon'
        ? parseAmazonTaxonomy(text)
        : source === 'gpc'
          ? parseGpcTaxonomy(text)
          : parseEtimRelease(text, language);
  return {
    parsed,
    // The language is part of what was read, so the same file in another language is a new import
    hash: createHash('sha256')
      .update(bytes)
      .update(source === 'etim' ? (language ?? 'en') : '')
      .digest('hex')
  };
};
