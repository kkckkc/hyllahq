import { describe, expect, it } from 'vitest';
import { readBmecatArticles } from '../transfers/bmecatReader';
import type { ExportedEntity } from '../variants/flattenExport';
import { toBmecatXml, validateBmecatFeed } from './bmecatFeed';

const etim = new Map([
  ['a-length', { feature: 'EF000001', part: 'value' as const }],
  ['a-colour', { feature: 'EF000002', part: 'value' as const }],
  ['a-flag', { feature: 'EF000003', part: 'value' as const }],
  ['a-low', { feature: 'EF000004', part: 'from' as const }],
  ['a-high', { feature: 'EF000004', part: 'to' as const }]
]);

const cable: ExportedEntity = {
  entity_id: 'e1',
  level: 0,
  values: {
    supplier_aid: 'CAB-1',
    description_short: 'Cable & wire',
    ean: '7350000000017',
    keyword: ['cable', 'power'],
    order_unit: 'MTR',
    price: [{ amount: 12.5, currency: 'EUR' }],
    'a-length': { amount: 1.5, unit: 'mm' },
    'a-colour': 'ev000001',
    'a-flag': true,
    'a-low': { amount: 10, unit: 'C' },
    'a-high': { amount: 20, unit: 'C' },
    ignored: 'not a BMEcat field'
  },
  images: ['/api/public/images/a.jpg'],
  category: {
    tree_code: 'etim',
    source: 'etim',
    external_id: 'EC000001',
    path: ['Cables'],
    version: '9.0'
  }
};

const xml = (entities = [cable]) =>
  toBmecatXml(entities, null, {
    title: 'Acme',
    publicAppUrl: 'https://hylla.example',
    locale: 'sv-SE',
    etim,
    generated: new Date('2026-01-02T03:04:05Z')
  });

describe('toBmecatXml', () => {
  it('writes the header, the article, its features, its price and its images', () => {
    const text = xml();
    expect(text).toContain('<BMECAT version="2005"');
    expect(text).toContain('<LANGUAGE>swe</LANGUAGE>');
    expect(text).toContain('<DATE>2026-01-02</DATE>');
    expect(text).toContain('<DESCRIPTION_SHORT>Cable &amp; wire</DESCRIPTION_SHORT>');
    expect(text).toContain(
      '<REFERENCE_FEATURE_SYSTEM_NAME>ETIM-9.0</REFERENCE_FEATURE_SYSTEM_NAME>'
    );
    expect(text).toContain('<REFERENCE_FEATURE_GROUP_ID>EC000001</REFERENCE_FEATURE_GROUP_ID>');
    expect(text).toContain(
      '<FEATURE><FNAME>EF000001</FNAME><FVALUE>1.5</FVALUE><FUNIT>MMT</FUNIT></FEATURE>'
    );
    expect(text).toContain('<FVALUE>EV000001</FVALUE>');
    expect(text).toContain('<FEATURE><FNAME>EF000003</FNAME><FVALUE>true</FVALUE></FEATURE>');
    expect(text).toContain(
      '<FEATURE><FNAME>EF000004</FNAME><FVALUE>10</FVALUE><FVALUE>20</FVALUE><FUNIT>CEL</FUNIT></FEATURE>'
    );
    expect(text).toContain(
      '<PRICE_AMOUNT>12.50</PRICE_AMOUNT><PRICE_CURRENCY>EUR</PRICE_CURRENCY>'
    );
    expect(text).toContain('<CONTENT_UNIT>MTR</CONTENT_UNIT><NO_CU_PER_OU>1</NO_CU_PER_OU>');
    expect(text).toContain(
      '<MIME_SOURCE>https://hylla.example/api/public/images/a.jpg</MIME_SOURCE>'
    );
    expect(text).toContain('<MIME_TYPE>image/jpeg</MIME_TYPE>');
    expect(text).not.toContain('not a BMEcat field');
  });

  it('leaves out the features of a record without an ETIM class', () => {
    const { category: _category, ...plain } = cable;
    expect(xml([plain])).not.toContain('ARTICLE_FEATURES');
  });

  it('is read back by the importer as the same article', async () => {
    const bytes = new TextEncoder().encode(xml());
    const articles = [];
    for await (const article of readBmecatArticles(
      (async function* () {
        yield bytes;
      })()
    )) {
      articles.push(article);
    }
    expect(Object.fromEntries(articles[0]!.fields)).toMatchObject({
      supplier_aid: 'CAB-1',
      description_short: 'Cable & wire',
      ean: '7350000000017',
      keyword: ['cable', 'power'],
      price_amount: '12.50',
      price_currency: 'EUR',
      etim_class: 'EC000001',
      EF000001: '1.5 mm',
      EF000002: 'ev000001',
      EF000003: 'true',
      'EF000004:from': '10 C',
      'EF000004:to': '20 C'
    });
  });
});

describe('validateBmecatFeed', () => {
  const problems = (values: Record<string, unknown>, extra: Partial<ExportedEntity> = {}) =>
    validateBmecatFeed([{ ...cable, ...extra, values: { ...cable.values, ...values } }], null).map(
      problem => [problem.field, problem.reason.code]
    );

  it('accepts a complete article', () => {
    expect(problems({})).toEqual([]);
  });

  it('reports what BMEcat requires and limits', () => {
    expect(problems({ order_unit: undefined, supplier_aid: 'x'.repeat(33) })).toEqual([
      ['order_unit', 'required'],
      ['supplier_aid', 'max_length']
    ]);
    expect(problems({ price: undefined })).toEqual([
      ['price_amount', 'required'],
      ['price_currency', 'required']
    ]);
    expect(problems({ ean: '12' })).toEqual([['ean', 'format']]);
    expect(problems({ order_unit: 'meter' })).toEqual([['order_unit', 'format']]);
  });

  it('asks for the class of the features it was given', () => {
    const { category: _category, ...plain } = cable;
    expect(
      validateBmecatFeed(
        [{ ...plain, values: { ...plain.values, etim_ef000001_eu000001: 3 } }],
        null
      ).map(problem => problem.field)
    ).toEqual(['etim_class']);
  });

  it('finds a supplier_aid used twice', () => {
    const twice = validateBmecatFeed([cable, { ...cable, entity_id: 'e2' }], null);
    expect(twice.map(problem => [problem.entity_id, problem.field])).toEqual([
      ['e2', 'supplier_aid']
    ]);
  });
});
