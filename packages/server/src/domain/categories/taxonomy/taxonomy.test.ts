import { describe, expect, it } from 'vitest';
import { diffTaxonomy } from './diffTaxonomy';
import { parseAmazonTaxonomy } from './parseAmazon';
import { parseGoogleTaxonomy } from './parseGoogle';
import { AI_CANDIDATE_LIMIT, replacementCandidates, suggester } from './suggestReplacements';

const google = `# Google_Product_Taxonomy_Version: 2021-09-21
1 - Apparel
3 - Apparel > Outerwear > Coats & Jackets
2 - Apparel > Outerwear
`;

/** `id:parent:label` rows as the categories of a version. */
const version = (...rows: string[]) =>
  rows.map(row => {
    const [id, parentId, label] = row.split(':');
    return { id: id!, externalId: id!, parentId: parentId || null, label: label! };
  });

const summary = (before: string[], after: string[]) =>
  diffTaxonomy(version(...before), version(...after)).map(change => [
    change.kind,
    change.before.map(ref => ref.external_id),
    change.after.map(ref => ref.external_id)
  ]);

describe('parseGoogleTaxonomy', () => {
  it('reads the version and the hierarchy, parents first', () => {
    const parsed = parseGoogleTaxonomy(google);
    expect(parsed.version).toBe('2021-09-21');
    expect(parsed.categories.map(c => [c.externalId, c.parentId, c.label])).toEqual([
      ['1', null, 'Apparel'],
      ['2', '1', 'Outerwear'],
      ['3', '2', 'Coats & Jackets']
    ]);
  });

  it('refuses another kind of file', () => {
    expect(() => parseGoogleTaxonomy('a,b\n1,2')).toThrow(/Line 1/);
    expect(() => parseGoogleTaxonomy('# only a comment')).toThrow(/no categories/);
  });
});

describe('parseAmazonTaxonomy', () => {
  const node = (id: string, name: string, path: string) =>
    `<Node><browseNodeId>${id}</browseNodeId><browseNodeName>${name}</browseNodeName>` +
    `<browsePathById>${path}</browsePathById>` +
    '<refinementsInformation><refinementName><browseNodeId>999</browseNodeId></refinementName></refinementsInformation></Node>';

  it('reads browse nodes and keeps the first of a repeated id', () => {
    const parsed = parseAmazonTaxonomy(
      `<Result>${node('20', 'Jackets &amp; Coats', '1,10,20')}${node('10', 'Clothing', '1,10')}${node('10', 'Again', '1,10')}</Result>`
    );
    expect(parsed.duplicates).toBe(1);
    expect(parsed.categories).toEqual([
      { externalId: '10', parentId: null, label: 'Clothing' },
      { externalId: '20', parentId: '10', label: 'Jackets & Coats' }
    ]);
  });

  it('refuses a file that is not the report', () => {
    expect(() => parseAmazonTaxonomy('<Result></Result>')).toThrow(/no browse nodes/);
    expect(() => parseAmazonTaxonomy('not xml <')).toThrow(/valid XML/);
  });
});

describe('diffTaxonomy', () => {
  it('finds added, removed, renamed and moved categories by id', () => {
    expect(
      summary(
        ['1::Camping', '2:1:Tents', '3:1:Gaiters', '4::Footwear', '5:1:Boots'],
        ['1::Camping', '2:1:Camping Tents', '4::Footwear', '5:4:Boots', '6:4:Sandals']
      )
    ).toEqual([
      ['removed', ['3'], []],
      ['renamed', ['2'], ['2']],
      ['moved', ['5'], ['5']],
      ['added', [], ['6']]
    ]);
  });

  it('infers a split from new categories that share the name', () => {
    expect(
      summary(
        ['1::Outerwear', '2:1:Coats & Jackets'],
        ['1::Outerwear', '2:1:Coats & Jackets', '3:1:Rain Jackets', '4:1:Insulated Jackets']
      )
    ).toEqual([['split', ['2'], ['2', '3', '4']]]);
  });

  it('infers a split of the only removed category into those beside it', () => {
    expect(
      summary(
        ['1::Activewear', '2:1:Base Layers'],
        ['1::Activewear', '3:1:Thermal Tops', '4:1:Thermal Bottoms']
      )
    ).toEqual([['split', ['2'], ['3', '4']]]);
  });

  it('infers a merge of removed categories closest to the same one', () => {
    expect(
      summary(
        ['1::Tools', '2:1:Headlamps', '3:1:Flashlight Headlamps'],
        ['1::Tools', '4:1:Flashlights & Headlamps']
      )
    ).toEqual([['merged', ['2', '3'], ['4']]]);
  });
});

describe('suggester', () => {
  it('ranks by name and place, with the categories of the change first', () => {
    const all = version('1::Camping', '2:1:Snow Gaiters', '3:1:Outdoor Gaiters', '4:1:Leg Warmers');
    const suggest = suggester(
      all,
      all.filter(c => c.id !== '2')
    );
    expect(suggest('2', []).map(s => s.id)).toEqual(['3', '4']);
    expect(suggest('2', ['4'])[0]?.id).toBe('3');
  });

  it('includes newly introduced and nearby categories with different names in a bounded shortlist', () => {
    const unrelated = Array.from({ length: 200 }, (_, index) => `u${index}::Unrelated ${index}`);
    const all = version(
      'root::Lighting',
      'old:root:Flashlights',
      'near:root:Torches',
      'new::Portable illumination',
      'retired::Flashlights',
      ...unrelated
    );
    const current = all.filter(item => !['old', 'retired'].includes(item.id));
    const candidates = replacementCandidates(all, current, 'old', [], new Set(['new']), [
      'Lighting',
      'Flashlights'
    ]);
    expect(candidates).toHaveLength(AI_CANDIDATE_LIMIT);
    expect(candidates.map(item => item.id)).toEqual(expect.arrayContaining(['near', 'new']));
    expect(candidates.find(item => item.id === 'new')?.score).toBeLessThan(0.2);
    expect(candidates.some(item => ['old', 'retired'].includes(item.id))).toBe(false);
    expect(new Set(candidates.map(item => item.id)).size).toBe(candidates.length);
  });
});
