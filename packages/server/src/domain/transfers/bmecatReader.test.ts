import { describe, expect, it } from 'vitest';
import { bmecatCatalog } from './bmecatFixture';
import { readBmecatArticles, scanBmecat } from './bmecatReader';

/** The catalog in pieces of the given size, which may split a tag or a character. */
async function* pieces(text: string, size = 40) {
  const bytes = new TextEncoder().encode(text);
  for (let start = 0; start < bytes.length; start += size)
    yield bytes.subarray(start, start + size);
}

const read = async (text = bmecatCatalog, size?: number) => {
  const articles = [];
  for await (const article of readBmecatArticles(pieces(text, size))) articles.push(article);
  return articles;
};

describe('readBmecatArticles', () => {
  it('reads the fields of each article, leaving out deleted ones', async () => {
    const articles = await read();
    expect(articles.map(article => [article.position, article.supplierAid])).toEqual([
      [1, 'CAB-1'],
      [3, 'CAB-2']
    ]);
    const fields = Object.fromEntries(articles[0]!.fields);
    expect(fields).toMatchObject({
      supplier_aid: 'CAB-1',
      description_short: 'Cable 3x1.5',
      description_long: 'A flexible & sturdy cable',
      ean: '7350000000017',
      manufacturer_name: 'Acme',
      keyword: ['cable', 'power'],
      order_unit: 'MTR',
      price_amount: '12.50',
      price_currency: 'EUR',
      price_amount_net_customer: '12.50',
      image_url: 'https://example.com/cab-1.jpg',
      document_url: 'https://example.com/cab-1.pdf'
    });
  });

  it('reads the ETIM classification and features, with units and value codes', async () => {
    const fields = Object.fromEntries((await read())[0]!.fields);
    expect(fields).toMatchObject({
      etim_class: 'EC000001',
      etim_category: 'cEC000001',
      EF000001: '1.5 mm',
      EF000002: 'ev000001',
      EF000003: 'true',
      EF000004: ['10 C', '20 C'],
      'EF000004:from': '10 C',
      'EF000004:to': '20 C'
    });
    expect(fields).not.toHaveProperty('Colour');
  });

  it('reads the same however the file is split', async () => {
    const whole = await read(bmecatCatalog, 1_000_000);
    expect(await read(bmecatCatalog, 7)).toEqual(whole);
  });

  it('refuses text that is not XML', async () => {
    await expect(read('<BMECAT><ARTICLE>')).rejects.toThrow(/not valid XML/);
  });
});

describe('scanBmecat', () => {
  it('lists the fields and classes', async () => {
    const scan = await scanBmecat(pieces(bmecatCatalog));
    expect(scan.articles).toBe(2);
    expect(scan.classes).toEqual(['EC000001']);
    expect(scan.fields).toContain('EF000001');
    expect(scan.fields).toContain('supplier_aid');
  });
});
