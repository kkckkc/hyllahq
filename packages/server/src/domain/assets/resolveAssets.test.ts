import { describe, expect, it } from 'vitest';
import { resolveAssets, type ResolvableLink } from './resolveAssets';

// Model > colour > size
const chain = ['size', 'colour', 'model'];
const singleRoles = new Set(['main']);

const link = (id: string, entity_id: string, role_code: string): ResolvableLink => ({
  id,
  entity_id,
  role_code
});

const effectiveIds = (
  links: ResolvableLink[],
  hidden: { entity_id: string; link_id: string }[] = [],
  at = chain
) =>
  resolveAssets({ chain: at, links, hidden, singleRoles })
    .filter(entry => entry.effective)
    .map(entry => entry.link.id);

describe('resolveAssets', () => {
  it('collects the links of every level, the nearest first', () => {
    const links = [
      link('m1', 'model', 'gallery'),
      link('c1', 'colour', 'gallery'),
      link('s1', 'size', 'gallery'),
      link('c2', 'colour', 'gallery')
    ];
    expect(effectiveIds(links)).toEqual(['s1', 'c1', 'c2', 'm1']);
  });

  it('ignores links on records outside the chain', () => {
    const links = [link('m1', 'model', 'gallery'), link('x1', 'other-colour', 'gallery')];
    expect(effectiveIds(links)).toEqual(['m1']);
  });

  it('lets a level without a main image use the nearest ancestor’s', () => {
    const links = [link('m1', 'model', 'main'), link('c1', 'colour', 'main')];
    expect(effectiveIds(links, [], ['size', 'colour', 'model'])).toEqual(['c1']);
    expect(effectiveIds(links, [], ['colour', 'model'])).toEqual(['c1']);
    // A sibling colour has no main image of its own, so it takes the model's
    expect(effectiveIds(links, [], ['other-colour', 'model'])).toEqual(['m1']);
  });

  it('marks the main images that lose, and keeps them listed', () => {
    const resolved = resolveAssets({
      chain,
      links: [link('m1', 'model', 'main'), link('c1', 'colour', 'main')],
      hidden: [],
      singleRoles
    });
    expect(resolved.map(entry => [entry.link.id, entry.depth, entry.effective])).toEqual([
      ['c1', 1, true],
      ['m1', 2, false]
    ]);
  });

  it('hides an inherited link for the record and what is below it, not for its siblings', () => {
    const links = [link('m1', 'model', 'gallery'), link('m2', 'model', 'gallery')];
    const hidden = [{ entity_id: 'colour', link_id: 'm1' }];
    expect(effectiveIds(links, hidden, ['colour', 'model'])).toEqual(['m2']);
    expect(effectiveIds(links, hidden, ['size', 'colour', 'model'])).toEqual(['m2']);
    expect(effectiveIds(links, hidden, ['other-colour', 'model'])).toEqual(['m1', 'm2']);
  });

  it('tells a link hidden here from one hidden above', () => {
    const links = [link('m1', 'model', 'gallery')];
    const hidden = [{ entity_id: 'colour', link_id: 'm1' }];
    const [here] = resolveAssets({
      chain: ['colour', 'model'],
      links,
      hidden,
      singleRoles
    });
    expect([here!.hidden_here, here!.hidden_above]).toEqual([true, false]);
    const [above] = resolveAssets({ chain, links, hidden, singleRoles });
    expect([above!.hidden_here, above!.hidden_above]).toEqual([false, true]);
  });

  it('shows a hidden link again when the hide is gone', () => {
    const links = [link('m1', 'model', 'gallery')];
    expect(effectiveIds(links, [{ entity_id: 'colour', link_id: 'm1' }])).toEqual([]);
    expect(effectiveIds(links, [])).toEqual(['m1']);
  });

  it('does not let a record hide its own link, or one of a level below it', () => {
    const links = [link('c1', 'colour', 'gallery')];
    expect(effectiveIds(links, [{ entity_id: 'colour', link_id: 'c1' }])).toEqual(['c1']);
    expect(
      effectiveIds(links, [{ entity_id: 'size', link_id: 'c1' }], ['colour', 'model'])
    ).toEqual(['c1']);
  });

  it('falls through to the next ancestor’s main image when the nearest is hidden', () => {
    const links = [link('m1', 'model', 'main'), link('c1', 'colour', 'main')];
    expect(effectiveIds(links, [{ entity_id: 'size', link_id: 'c1' }])).toEqual(['m1']);
  });

  it('gives each record that links a shared asset its own link', () => {
    const links = [link('a', 'family-a', 'size_chart'), link('b', 'family-b', 'size_chart')];
    expect(effectiveIds(links, [], ['family-a'])).toEqual(['a']);
    expect(effectiveIds(links, [], ['family-b'])).toEqual(['b']);
  });
});
