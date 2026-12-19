import { measurementOfUnece } from '@hyllahq/api-types/etimUnits';
import { SaxesParser } from 'saxes';
import type { DatabaseAdapter } from '../../db/database';
import { PermanentJobError } from '../jobs/jobRetry';
import type { Cell, InputRecord, RecordReader } from './importRecords';
import { readFileParts } from './transferSupport';

/** The fields of one article, by the names a mapping uses. Several values make a list. */
export type BmecatArticle = {
  position: number;
  supplierAid: string;
  fields: Map<string, string | string[]>;
};

const ETIM_FEATURE = /^EF\d{6}$/;
const ETIM_VALUE = /^EV\d{6}$/;
const NUMBER = /^-?\d+(?:[.,]\d+)?$/;

/** The text of the elements of an article that map to a field of the same name, in lower case. */
const TEXT_FIELDS = new Map([
  ['supplier_aid', 'supplier_aid'],
  ['supplier_alt_aid', 'supplier_alt_aid'],
  ['buyer_aid', 'buyer_aid'],
  ['manufacturer_aid', 'manufacturer_aid'],
  ['manufacturer_name', 'manufacturer_name'],
  ['manufacturer_type_descr', 'manufacturer_type_descr'],
  ['description_short', 'description_short'],
  ['description_long', 'description_long'],
  ['ean', 'ean'],
  ['order_unit', 'order_unit'],
  ['content_unit', 'content_unit'],
  ['no_cu_per_ou', 'no_cu_per_ou'],
  ['price_quantity', 'price_quantity'],
  ['quantity_min', 'quantity_min'],
  ['quantity_interval', 'quantity_interval'],
  ['keyword', 'keyword'],
  ['mime_source', 'mime_source']
]);

const IMAGE_PURPOSES = new Set(['normal', 'detail', 'thumbnail']);

/** A value of an ETIM feature as the attribute holds it: with its unit, and a value code in lower case. */
const etimValue = (text: string, unit: string) => {
  const value = text.trim();
  if (ETIM_VALUE.test(value)) return value.toLowerCase();
  if (!NUMBER.test(value)) return value;
  const amount = value.replace(',', '.');
  const measurement = unit === '' ? null : measurementOfUnece(unit);
  return measurement ? `${amount} ${measurement.unit}` : amount;
};

const add = (fields: Map<string, string | string[]>, name: string, value: string) => {
  const current = fields.get(name);
  if (current === undefined) fields.set(name, value);
  else fields.set(name, Array.isArray(current) ? [...current, value] : [current, value]);
};

/**
 * Reads the articles of a BMEcat 2005 catalog (`T_NEW_CATALOG` or `T_UPDATE_PRODUCTS`) one at a
 * time, however large the catalog. Fields are named as the elements are, in lower case. The class of
 * an ETIM classification is `etim_class` and `etim_category`, the code of its category in a tree
 * of the release; each ETIM feature is a field of its code, with `:from` and `:to` for two numbers.
 * An article marked `delete` is left out.
 */
export async function* readBmecatArticles(
  pieces: AsyncIterable<Uint8Array>
): AsyncGenerator<BmecatArticle> {
  const done: BmecatArticle[] = [];
  const open: string[] = [];
  let position = 0;
  let fields: Map<string, string | string[]> | null = null;
  let skip = false;
  let content = '';
  // The feature block of the article being read
  let system = '';
  let classCode = '';
  let feature: { name: string; unit: string; values: string[] } | null = null;
  let price: { type: string; amount: string; currency: string } | null = null;
  let mime: { source: string; purpose: string } | null = null;

  const parser = new SaxesParser();
  parser.on('error', error => {
    throw new PermanentJobError(`The file is not valid XML: ${error.message}`);
  });
  parser.on('opentag', tag => {
    const name = tag.name.replace(/^.*:/, '').toLowerCase();
    open.push(name);
    content = '';
    if (name === 'article') {
      position++;
      fields = new Map();
      skip = String(tag.attributes['mode'] ?? '').toLowerCase() === 'delete';
      system = '';
      classCode = '';
    } else if (fields === null) {
      return;
    } else if (name === 'article_features') {
      system = '';
      classCode = '';
    } else if (name === 'feature') {
      feature = { name: '', unit: '', values: [] };
    } else if (name === 'article_price') {
      price = { type: String(tag.attributes['price_type'] ?? ''), amount: '', currency: '' };
    } else if (name === 'mime') {
      mime = { source: '', purpose: '' };
    }
  });
  const collect = (value: string) => {
    content += value;
  };
  parser.on('text', collect);
  parser.on('cdata', collect);
  parser.on('closetag', () => {
    const name = open.pop()!;
    const text = content.trim();
    content = '';
    if (fields === null) return;
    const isEtim = /^etim/i.test(system) || ETIM_FEATURE.test(feature?.name ?? '');
    if (name === 'article') {
      const supplierAid = String(fields.get('supplier_aid') ?? '').trim();
      if (!skip) done.push({ position, supplierAid, fields });
      fields = null;
      return;
    }
    if (name === 'reference_feature_system_name') system = text;
    else if (name === 'reference_feature_group_id') classCode = text;
    else if (feature && name === 'fname') feature.name = text;
    else if (feature && name === 'funit') feature.unit = text;
    else if (feature && name === 'fvalue') feature.values.push(text);
    else if (name === 'feature' && feature) {
      if (isEtim && ETIM_FEATURE.test(feature.name)) {
        const values = feature.values
          .filter(value => value !== '')
          .map(value => etimValue(value, feature!.unit));
        if (values.length > 0) fields.set(feature.name, values.length === 1 ? values[0]! : values);
        const numbers = feature.values.filter(value => NUMBER.test(value.trim()));
        if (numbers.length === 2) {
          fields.set(`${feature.name}:from`, etimValue(numbers[0]!, feature.unit));
          fields.set(`${feature.name}:to`, etimValue(numbers[1]!, feature.unit));
        }
        if (/^EC\d{6}$/.test(classCode)) {
          fields.set('etim_class', classCode);
          fields.set('etim_category', `c${classCode}`);
        }
      }
      feature = null;
    } else if (price && name === 'price_amount') price.amount = text;
    else if (price && name === 'price_currency') price.currency = text;
    else if (name === 'article_price' && price) {
      if (price.amount !== '') {
        if (!fields.has('price_amount')) {
          fields.set('price_amount', price.amount);
          fields.set('price_currency', price.currency);
        }
        if (price.type !== '') fields.set(`price_amount_${price.type}`, price.amount);
      }
      price = null;
    } else if (mime && name === 'mime_source') mime.source = text;
    else if (mime && name === 'mime_purpose') mime.purpose = text;
    else if (name === 'mime' && mime) {
      if (mime.source !== '') {
        const images = IMAGE_PURPOSES.has(mime.purpose.toLowerCase()) || mime.purpose === '';
        add(fields, images ? 'image_url' : 'document_url', mime.source);
      }
      mime = null;
    } else if (text !== '' && feature === null && mime === null && price === null) {
      const field = TEXT_FIELDS.get(name);
      if (field !== undefined && field !== 'mime_source') add(fields, field, text);
    }
  });

  const decoder = new TextDecoder('utf-8');
  for await (const piece of pieces) {
    parser.write(decoder.decode(piece, { stream: true }));
    while (done.length > 0) yield done.shift()!;
  }
  parser.write(decoder.decode());
  parser.close();
  while (done.length > 0) yield done.shift()!;
}

const cellOf = (value: string | string[] | undefined): Cell =>
  value === undefined ? { kind: 'absent' } : { kind: 'json', value };

/** The reader of a BMEcat file for an import: an article is a record, its fields the columns. */
export const bmecatReader = (
  db: DatabaseAdapter,
  fileId: string,
  match: string,
  columns: readonly string[]
): RecordReader =>
  async function* () {
    for await (const article of readBmecatArticles(readFileParts(db, fileId))) {
      const key = article.fields.get(match);
      const record: InputRecord = {
        position: article.position,
        ref: `article ${article.position}`,
        key: typeof key === 'string' ? key.trim() : '',
        cells: columns.map(column => cellOf(article.fields.get(column))),
        blank: false
      };
      yield record;
    }
  };

/** What a catalog holds, to map it: the field names that occur, and the ETIM classes. */
export const scanBmecat = async (pieces: AsyncIterable<Uint8Array>) => {
  const fields = new Set<string>();
  const classes = new Set<string>();
  let articles = 0;
  for await (const article of readBmecatArticles(pieces)) {
    articles++;
    for (const name of article.fields.keys()) fields.add(name);
    const classCode = article.fields.get('etim_class');
    if (typeof classCode === 'string') classes.add(classCode);
  }
  return { articles, fields: [...fields], classes: [...classes] };
};
