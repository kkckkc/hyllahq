import { describe, expect, it } from 'vitest';
import { parseGpcTaxonomy } from './parseGpc';
import { readTaxonomy } from './readTaxonomy';

const RELEASE = `<?xml version="1.0" encoding="UTF-8"?>
<schema dateUtc="2026-06-01">
  <segment code="50000000" text="Food/Beverage">
    <family code="50200000" text="Beverages">
      <class code="50202200" text="Alcoholic Beverages">
        <brick code="10000159" text="Beer">
          <attType code="20000001" text="Type"><attValue code="30000001" text="Ale"/></attType>
        </brick>
      </class>
    </family>
  </segment>
</schema>`;

describe('parseGpcTaxonomy', () => {
  it('reads the four levels as a tree, without brick attributes', () => {
    const { version, categories } = parseGpcTaxonomy(RELEASE);
    expect(version).toBe('2026-06-01');
    expect(categories.map(item => [item.externalId, item.parentId, item.label])).toEqual([
      ['50000000', null, 'Food/Beverage'],
      ['50200000', '50000000', 'Beverages'],
      ['50202200', '50200000', 'Alcoholic Beverages'],
      ['10000159', '50202200', 'Beer']
    ]);
  });

  it('is what a gpc file is read as', () => {
    const { parsed } = readTaxonomy('gpc', new TextEncoder().encode(RELEASE));
    expect(parsed.categories).toHaveLength(4);
  });

  it('refuses a file without bricks', () => {
    expect(() => parseGpcTaxonomy('<schema/>')).toThrow('no GPC bricks');
  });
});
