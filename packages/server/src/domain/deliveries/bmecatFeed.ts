import type {
  DeliveryRejection,
  DeliveryTemplateColumn
} from '@hyllahq/api-types/deliveriesContract';
import { BMECAT_FEED_ATTRIBUTES, ETIM_ATTRIBUTE_CODE } from '@hyllahq/api-types/bmecatFeed';
import { requiredNames, sometimesRequired } from '@hyllahq/api-types/formatAttributes';
import { uneceOfMeasurement } from '@hyllahq/api-types/etimUnits';
import type { ExportedEntity } from '../variants/flattenExport';
import { escapeXml } from './googleFeed';
import { applyTemplate } from './deliveryTemplate';
import { amountText, isEmpty, isObject, isWebAddress } from './feedValues';

/** The ETIM feature an attribute of the workspace fills, by the id of the attribute. */
export type EtimAttributes = ReadonlyMap<
  string,
  { feature: string; part: 'value' | 'from' | 'to' }
>;

export type BmecatContext = {
  title: string;
  publicAppUrl: string;
  locale?: string;
  etim?: EtimAttributes;
  /** When the file is made, which it states. */
  generated?: Date;
};

type Feature = { value?: unknown; from?: unknown; to?: unknown };

/** An article, as the file will write it. */
export type BmecatArticle = {
  fields: Record<string, unknown>;
  features: Map<string, Feature>;
  etimClass: string | null;
  etimVersion: string | null;
  images: string[];
};

const MAX_LENGTHS: Record<string, number> = { supplier_aid: 32, description_short: 80 };
const REQUIRED = requiredNames('bmecat_xml');
const ETIM_CLASS = /^EC\d{6}$/;

/** ISO 639-2 codes, which BMEcat names the language of a catalog by. */
const LANGUAGES: Record<string, string> = {
  en: 'eng',
  sv: 'swe',
  de: 'deu',
  fr: 'fra',
  da: 'dan',
  nb: 'nor',
  no: 'nor',
  fi: 'fin',
  nl: 'nld',
  es: 'spa',
  it: 'ita',
  pl: 'pol',
  cs: 'ces',
  pt: 'por'
};

const languageOf = (locale: string | undefined) => {
  const language = (locale ?? '').toLowerCase().split(/[-_]/)[0] ?? '';
  return LANGUAGES[language] ?? (language.length === 3 ? language : 'eng');
};

/** A price, from a field of an amount and a currency, a list of those, or "12.50 EUR". */
const priceOf = (value: unknown): { amount: string; currency: string } | null => {
  const first = Array.isArray(value) ? value[0] : value;
  if (isObject(first) && !isEmpty(first['amount'])) {
    return { amount: String(first['amount']), currency: String(first['currency'] ?? '') };
  }
  if (typeof first === 'string') {
    const [amount, currency = ''] = first.trim().split(/\s+/);
    if (amount) return { amount, currency };
  }
  return null;
};

/** The article a record makes: the fields of its values, its ETIM features and class, and its images. */
export const bmecatArticle = (
  entity: ExportedEntity,
  template: readonly DeliveryTemplateColumn[] | null,
  etim: EtimAttributes = new Map()
): BmecatArticle => {
  const source = template === null ? entity.values : applyTemplate(template, entity, 'json');
  const fields: Record<string, unknown> = {};
  const features = new Map<string, Feature>();
  // The features come from the values of the record whatever the layout holds, since a layout
  // cannot name every feature of every class
  const addFeature = (name: string, value: unknown) => {
    const known = etim.get(name);
    const coded = ETIM_ATTRIBUTE_CODE.exec(name);
    if (isEmpty(value) || !(known || coded)) return false;
    const feature = known?.feature ?? coded![1]!.toUpperCase();
    const part = known?.part ?? (coded![3] as 'from' | 'to' | undefined) ?? 'value';
    features.set(feature, { ...features.get(feature), [part]: value });
    return true;
  };
  for (const [name, value] of Object.entries(entity.values)) addFeature(name, value);
  for (const [name, value] of Object.entries(source)) {
    if (isEmpty(value) || addFeature(name, value)) continue;
    if (BMECAT_FEED_ATTRIBUTES.includes(name)) fields[name] = value;
  }
  const price = priceOf(fields['price']);
  if (price !== null) {
    fields['price_amount'] ??= price.amount;
    fields['price_currency'] ??= price.currency;
  }
  const category = entity.category;
  const classCode =
    category?.source === 'etim' && ETIM_CLASS.test(category.external_id)
      ? category.external_id
      : typeof fields['etim_class'] === 'string' && ETIM_CLASS.test(fields['etim_class'])
        ? fields['etim_class']
        : null;
  return {
    fields,
    features,
    etimClass: classCode,
    etimVersion: category?.source === 'etim' ? (category.version ?? null) : null,
    images: entity.images ?? []
  };
};

const texts = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(part => !isEmpty(part)).map(part => String(part));

/** What the article breaks of BMEcat's rules. */
const problemsOf = (article: BmecatArticle) => {
  const problems: Pick<DeliveryRejection, 'field' | 'reason'>[] = [];
  const reject = (field: string, reason: DeliveryRejection['reason']) =>
    problems.push({ field, reason });
  const { fields } = article;
  for (const field of REQUIRED) {
    if (isEmpty(fields[field])) reject(field, { code: 'required' });
  }
  for (const [field, limit] of Object.entries(MAX_LENGTHS)) {
    const value = fields[field];
    if (typeof value === 'string' && [...value].length > limit) {
      reject(field, { code: 'max_length', limit });
    }
  }
  const ean = fields['ean'];
  if (!isEmpty(ean) && !/^\d{8,14}$/.test(String(ean))) reject('ean', { code: 'format' });
  const unit = fields['order_unit'];
  if (!isEmpty(unit) && !/^[A-Z0-9]{2,3}$/.test(String(unit)))
    reject('order_unit', { code: 'format' });
  const amount = fields['price_amount'];
  if (!isEmpty(amount) && !/^\d+([.,]\d+)?$/.test(String(amount))) {
    reject('price_amount', { code: 'format' });
  }
  const currency = fields['price_currency'];
  if (!isEmpty(currency) && !/^[A-Z]{3}$/.test(String(currency))) {
    reject('price_currency', { code: 'format' });
  }
  if (article.features.size > 0) {
    for (const { name } of sometimesRequired('bmecat_xml')) {
      const value = name === 'etim_class' ? article.etimClass : fields[name];
      if (isEmpty(value)) reject(name, { code: 'required' });
    }
  }
  return problems;
};

/** What a BMEcat file would hold wrongly of the records; the others are written. */
export const validateBmecatFeed = (
  entities: readonly ExportedEntity[],
  template: readonly DeliveryTemplateColumn[] | null
) => {
  const ids = new Set<unknown>();
  return entities.flatMap(entity => {
    const article = bmecatArticle(entity, template);
    const problems = problemsOf(article);
    const id = article.fields['supplier_aid'];
    if (ids.has(id)) problems.push({ field: 'supplier_aid', reason: { code: 'duplicate' } });
    ids.add(id);
    return problems.map(problem => ({ entity_id: entity.entity_id, ...problem }));
  });
};

const tag = (name: string, value: unknown) =>
  isEmpty(value) ? '' : `<${name}>${escapeXml(String(value))}</${name}>`;

const MIME_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif'
};

const mimeTypeOf = (url: string) =>
  MIME_TYPES[/\.([a-z0-9]+)(?:\?.*)?$/i.exec(url)?.[1]?.toLowerCase() ?? ''] ?? 'image/jpeg';

/** The text a value has in a feature: an ETIM value code in upper case, a flag as true or false. */
const featureText = (value: unknown): { text: string; unit: string | null }[] =>
  (Array.isArray(value) ? value : [value]).flatMap(part => {
    if (isEmpty(part)) return [];
    if (typeof part === 'boolean') return [{ text: String(part), unit: null }];
    if (isObject(part) && typeof part['amount'] === 'number') {
      const unit = typeof part['unit'] === 'string' ? uneceOfMeasurement(part['unit']) : null;
      return [{ text: String(part['amount']), unit }];
    }
    const text = String(part);
    return [{ text: /^ev\d{6}$/i.test(text) ? text.toUpperCase() : text, unit: null }];
  });

const featureXml = (name: string, feature: Feature) => {
  const parts =
    feature.value !== undefined
      ? featureText(feature.value)
      : [...featureText(feature.from), ...featureText(feature.to)];
  if (parts.length === 0) return '';
  const unit = parts.find(part => part.unit !== null)?.unit ?? null;
  return (
    `<FEATURE><FNAME>${name}</FNAME>` +
    parts.map(part => tag('FVALUE', part.text)).join('') +
    tag('FUNIT', unit) +
    '</FEATURE>'
  );
};

const articleXml = (article: BmecatArticle, publicAppUrl: string) => {
  const { fields } = article;
  const details =
    tag('DESCRIPTION_SHORT', fields['description_short']) +
    tag('DESCRIPTION_LONG', fields['description_long']) +
    tag('EAN', fields['ean']) +
    tag('SUPPLIER_ALT_AID', fields['supplier_alt_aid']) +
    tag('BUYER_AID', fields['buyer_aid']) +
    tag('MANUFACTURER_AID', fields['manufacturer_aid']) +
    tag('MANUFACTURER_NAME', fields['manufacturer_name']) +
    tag('MANUFACTURER_TYPE_DESCR', fields['manufacturer_type_descr']) +
    texts(fields['keyword'])
      .map(keyword => tag('KEYWORD', keyword))
      .join('');
  const features =
    article.etimClass === null || article.features.size === 0
      ? ''
      : `<ARTICLE_FEATURES>${tag(
          'REFERENCE_FEATURE_SYSTEM_NAME',
          article.etimVersion === null ? 'ETIM' : `ETIM-${article.etimVersion}`
        )}${tag('REFERENCE_FEATURE_GROUP_ID', article.etimClass)}${[...article.features]
          .map(([name, feature]) => featureXml(name, feature))
          .join('')}</ARTICLE_FEATURES>`;
  const orderUnit = fields['order_unit'];
  const order =
    tag('ORDER_UNIT', orderUnit) +
    tag('CONTENT_UNIT', fields['content_unit'] ?? orderUnit) +
    tag('NO_CU_PER_OU', fields['no_cu_per_ou'] ?? 1) +
    tag('PRICE_QUANTITY', fields['price_quantity'] ?? 1) +
    tag('QUANTITY_MIN', fields['quantity_min'] ?? 1) +
    tag('QUANTITY_INTERVAL', fields['quantity_interval'] ?? 1);
  const price = `<ARTICLE_PRICE price_type="net_customer">${tag(
    'PRICE_AMOUNT',
    amountText(String(fields['price_amount']).replace(',', '.'))
  )}${tag('PRICE_CURRENCY', fields['price_currency'])}</ARTICLE_PRICE>`;
  const mimes = article.images
    .map(image => (isWebAddress(image) ? image : `${publicAppUrl}${image}`))
    .map(
      (url, index) =>
        `<MIME>${tag('MIME_TYPE', mimeTypeOf(url))}${tag('MIME_SOURCE', url)}${tag(
          'MIME_PURPOSE',
          index === 0 ? 'normal' : 'detail'
        )}</MIME>`
    )
    .join('');
  return (
    `<ARTICLE mode="new">${tag('SUPPLIER_AID', fields['supplier_aid'])}` +
    `<ARTICLE_DETAILS>${details}</ARTICLE_DETAILS>${features}` +
    `<ARTICLE_ORDER_DETAILS>${order}</ARTICLE_ORDER_DETAILS>` +
    `<ARTICLE_PRICE_DETAILS>${price}</ARTICLE_PRICE_DETAILS>` +
    `${mimes === '' ? '' : `<MIME_INFO>${mimes}</MIME_INFO>`}</ARTICLE>\n`
  );
};

/** The BMEcat 2005 catalog of the records, with image links made absolute with the app's URL. */
export const toBmecatXml = (
  entities: readonly ExportedEntity[],
  template: readonly DeliveryTemplateColumn[] | null,
  { title, publicAppUrl, locale, etim, generated = new Date() }: BmecatContext
) => {
  const date = generated.toISOString().slice(0, 10);
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<BMECAT version="2005" xmlns="http://www.bmecat.org/bmecat/2005">\n' +
    '<HEADER><GENERATOR_INFO>HyllaHQ</GENERATOR_INFO><CATALOG>' +
    `${tag('LANGUAGE', languageOf(locale))}${tag('CATALOG_ID', title)}<CATALOG_VERSION>1.0</CATALOG_VERSION>` +
    `${tag('CATALOG_NAME', title)}<DATETIME type="generation_date"><DATE>${date}</DATE></DATETIME>` +
    `</CATALOG><SUPPLIER>${tag('SUPPLIER_NAME', title)}</SUPPLIER></HEADER>\n` +
    '<T_NEW_CATALOG>\n' +
    entities
      .map(entity => articleXml(bmecatArticle(entity, template, etim), publicAppUrl))
      .join('') +
    '</T_NEW_CATALOG>\n</BMECAT>\n'
  );
};
