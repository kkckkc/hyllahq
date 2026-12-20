import { describe, expect, it } from 'vitest';
import { type ResolvableCandidate, resolveValue } from './resolveValue';

const candidate = (overrides: Partial<ResolvableCandidate>): ResolvableCandidate => ({
  entity_id: 'self',
  locale: '',
  catalog: '',
  channel: '',
  source: 'ui',
  state: 'active',
  value: 'value',
  ...overrides
});

describe('resolveValue', () => {
  it('lets a value set by hand override the ERP value, until it is removed', () => {
    const erp = candidate({ source: 'erp', value: 'from erp' });
    const ui = candidate({ source: 'ui', value: 'by hand' });
    const request = { chain: ['self'], locale: '', catalog: '', channel: '' };

    expect(resolveValue({ ...request, candidates: [erp, ui] })?.value).toBe('by hand');
    // The ERP changes its value; the override stays
    expect(
      resolveValue({ ...request, candidates: [{ ...erp, value: 'newer' }, ui] })?.from.source
    ).toBe('ui');
    expect(resolveValue({ ...request, candidates: [erp] })?.value).toBe('from erp');
  });

  it('prefers rules over other systems and breaks ties by source name', () => {
    const request = { chain: ['self'], locale: '', catalog: '', channel: '' };
    const candidates = [
      candidate({ source: 'supplier:acme', value: 'supplier' }),
      candidate({ source: 'rule:7', value: 'rule' }),
      candidate({ source: 'erp', value: 'erp' })
    ];
    expect(resolveValue({ ...request, candidates })?.value).toBe('rule');
    expect(
      resolveValue({
        ...request,
        candidates: candidates.filter(c => c.source !== 'rule:7')
      })?.value
    ).toBe('erp');
  });

  it('follows the chain of the configured locales and reports the fallback', () => {
    const locales = [
      { code: 'en', fallback_code: null },
      { code: 'sv-SE', fallback_code: 'en' },
      { code: 'sv-FI', fallback_code: 'sv-SE' }
    ];
    const request = { chain: ['self'], locales, catalog: '', channel: '' };
    const english = [candidate({ locale: 'en', value: 'en' })];

    const viaChain = resolveValue({
      ...request,
      candidates: english,
      locale: 'sv-FI'
    });
    expect(viaChain?.value).toBe('en');
    expect(viaChain?.fallback).toEqual({ locale: 'en' });

    const own = [...english, candidate({ locale: 'sv-FI', value: 'sv-FI' })];
    expect(resolveValue({ ...request, candidates: own, locale: 'sv-FI' })?.fallback).toBeNull();

    // A value that is not localised is not a fallback
    const plain = [candidate({ value: 'plain' })];
    expect(resolveValue({ ...request, candidates: plain, locale: 'sv-FI' })?.fallback).toBeNull();
  });

  it('combines locale fallback with a channel override', () => {
    const candidates = [
      candidate({ locale: 'en', value: 'en' }),
      candidate({ locale: 'sv-SE', value: 'sv-SE' }),
      candidate({ locale: 'sv-SE', catalog: '', channel: 'web', value: 'sv-SE web' }),
      candidate({ locale: 'en', catalog: '', channel: 'web', value: 'en web' })
    ];
    const request = { chain: ['self'], candidates, fallbacks: ['sv-SE', 'en'] };

    // The channel override of the fallback locale wins over the plain value of the fallback
    expect(resolveValue({ ...request, locale: 'sv-FI', catalog: '', channel: 'web' })?.value).toBe(
      'sv-SE web'
    );
    // No channel override for print, so the plain fallback value is used
    expect(
      resolveValue({ ...request, locale: 'sv-FI', catalog: '', channel: 'print' })?.value
    ).toBe('sv-SE');
    // The requested locale comes before its fallbacks
    expect(
      resolveValue({
        ...request,
        candidates: [...candidates, candidate({ locale: 'sv-FI', value: 'sv-FI' })],
        locale: 'sv-FI',
        catalog: '',
        channel: 'web'
      })?.value
    ).toBe('sv-FI');
    // Only English exists for German, via no fallback
    expect(
      resolveValue({ ...request, locale: 'de', catalog: '', channel: '', fallbacks: ['en'] })?.value
    ).toBe('en');
  });

  it('tries (L, C), (L, *), (*, C), (*, *) in that order', () => {
    const all = [
      candidate({ locale: 'en', catalog: '', channel: 'web', value: 'L,C' }),
      candidate({ locale: 'en', catalog: '', channel: '', value: 'L,*' }),
      candidate({ locale: '', catalog: '', channel: 'web', value: '*,C' }),
      candidate({ locale: '', catalog: '', channel: '', value: '*,*' })
    ];
    const request = { chain: ['self'], locale: 'en', catalog: '', channel: 'web' };
    const values = [];
    for (let remaining = all; remaining.length > 0; remaining = remaining.slice(1)) {
      values.push(resolveValue({ ...request, candidates: remaining })?.value);
    }
    expect(values).toEqual(['L,C', 'L,*', '*,C', '*,*']);
  });

  it('prefers a fallback locale over a value that is not localised', () => {
    const request = {
      chain: ['self'],
      locale: 'sv-FI',
      catalog: '',
      channel: 'web',
      fallbacks: ['sv-SE', 'en']
    };
    const unlocalised = candidate({ value: '*,*' });
    const unlocalisedWeb = candidate({ channel: 'web', value: '*,C' });
    const english = candidate({ locale: 'en', value: 'en' });

    expect(
      resolveValue({
        ...request,
        candidates: [unlocalised, unlocalisedWeb, english]
      })?.value
    ).toBe('en');
    // Nothing localised is left, so the unlocalised values apply, channel specific first
    expect(resolveValue({ ...request, candidates: [unlocalised, unlocalisedWeb] })?.value).toBe(
      '*,C'
    );
    expect(resolveValue({ ...request, candidates: [unlocalised] })?.value).toBe('*,*');
  });

  it('keeps unscoped values apart from scoped ones', () => {
    const candidates = [candidate({ locale: 'en', catalog: '', channel: 'web', value: 'en web' })];
    // A value for one scope is never returned for another, and nothing is stored as null
    expect(
      resolveValue({ chain: ['self'], candidates, locale: '', catalog: '', channel: '' })
    ).toBeNull();
    expect(
      resolveValue({ chain: ['self'], candidates, locale: 'en', catalog: '', channel: '' })
    ).toBeNull();
    expect(
      resolveValue({ chain: ['self'], candidates, locale: '', catalog: '', channel: 'web' })
    ).toBeNull();
  });

  it('lets a size inherit from its colour parent and model grandparent', () => {
    const candidates = [
      candidate({ entity_id: 'model', value: 'model description' }),
      candidate({ entity_id: 'colour', value: 'colour description' })
    ];
    const request = { locale: '', catalog: '', channel: '', candidates };

    expect(resolveValue({ ...request, chain: ['size', 'colour', 'model'] })?.from).toEqual({
      entity_id: 'colour',
      locale: '',
      catalog: '',
      channel: '',
      source: 'ui'
    });
    expect(resolveValue({ ...request, chain: ['size2', 'model'] })?.value).toBe(
      'model description'
    );
    // The size's own value beats its parents
    expect(
      resolveValue({
        ...request,
        chain: ['size', 'colour', 'model'],
        candidates: [...candidates, candidate({ entity_id: 'size', value: 'own' })]
      })?.value
    ).toBe('own');
  });

  it('finds a value on the entity in any locale before looking at the parent', () => {
    const candidates = [
      candidate({ entity_id: 'size', locale: 'en', value: 'size en' }),
      candidate({ entity_id: 'model', locale: 'sv', value: 'model sv' })
    ];
    const request = {
      chain: ['size', 'model'],
      candidates,
      catalog: '',
      channel: '',
      fallbacks: ['en']
    };
    expect(resolveValue({ ...request, locale: 'sv' })?.value).toBe('size en');
  });

  it('ignores proposed and rejected candidates', () => {
    const request = { chain: ['self'], locale: '', catalog: '', channel: '' };
    expect(
      resolveValue({
        ...request,
        candidates: [
          candidate({ source: 'ai:enrich', state: 'proposed' }),
          candidate({ source: 'ui', state: 'rejected' })
        ]
      })
    ).toBeNull();
  });

  describe('with an ownership policy', () => {
    const request = { chain: ['self'], locale: '', catalog: '', channel: '' };
    const erp = candidate({ source: 'import:erp', value: 'from erp' });
    const ui = candidate({ source: 'ui', value: 'by hand' });

    it('lets the owner win over a value set by hand', () => {
      const result = resolveValue({
        ...request,
        candidates: [erp, ui],
        sources: ['import:erp', 'ui']
      });
      expect(result?.from.source).toBe('import:erp');
      expect(result?.conflicts).toEqual([{ source: 'ui', value: 'by hand' }]);
    });

    it('keeps an upstream value overridden by hand visible as a conflict', () => {
      const result = resolveValue({
        ...request,
        candidates: [erp, ui],
        sources: ['ui', 'import:*']
      });
      expect(result?.value).toBe('by hand');
      expect(result?.conflicts).toEqual([{ source: 'import:erp', value: 'from erp' }]);
    });

    it('reports no conflict when the sources agree', () => {
      const same = candidate({ source: 'import:erp', value: 'by hand' });
      expect(resolveValue({ ...request, candidates: [same, ui] })?.conflicts).toEqual([]);
    });

    it('ignores the values of a source the policy does not list', () => {
      expect(resolveValue({ ...request, candidates: [erp, ui], sources: ['ui'] })).toMatchObject({
        value: 'by hand',
        conflicts: []
      });
      expect(resolveValue({ ...request, candidates: [erp], sources: ['ui'] })).toBeNull();
    });

    it('falls through to the parent when the entity only has values the policy ignores', () => {
      const parent = candidate({
        entity_id: 'parent',
        source: 'ui',
        value: 'inherited'
      });
      const result = resolveValue({
        ...request,
        chain: ['self', 'parent'],
        candidates: [erp, parent],
        sources: ['ui']
      });
      expect(result?.from.entity_id).toBe('parent');
    });
  });
});

describe('resolveValue explanation', () => {
  const outcomes = (result: ReturnType<typeof resolveValue>) =>
    result?.explanation.map(({ candidate, outcome, rank, pattern }) => ({
      entity: candidate.entity_id,
      locale: candidate.locale,
      source: candidate.source,
      outcome,
      rank,
      pattern
    }));

  it('names the winner, then the losers in precedence order, ties by source name', () => {
    const result = resolveValue({
      chain: ['self'],
      locale: '',
      catalog: '',
      channel: '',
      sources: ['import:*', 'ui'],
      candidates: [
        candidate({ source: 'ui', value: 'by hand' }),
        candidate({ source: 'import:pim', value: 'pim' }),
        candidate({ source: 'import:erp', value: 'erp' })
      ]
    });
    expect(result?.value).toBe('erp');
    expect(outcomes(result)).toEqual([
      {
        entity: 'self',
        locale: '',
        source: 'import:erp',
        outcome: 'won',
        rank: 0,
        pattern: 'import:*'
      },
      {
        entity: 'self',
        locale: '',
        source: 'import:pim',
        outcome: 'same_rank_by_name',
        rank: 0,
        pattern: 'import:*'
      },
      {
        entity: 'self',
        locale: '',
        source: 'ui',
        outcome: 'lower_precedence',
        rank: 1,
        pattern: 'ui'
      }
    ]);
  });

  it('lists what was skipped at a better address, and on the entity before the holder', () => {
    const result = resolveValue({
      chain: ['self', 'parent'],
      locale: 'sv',
      catalog: '',
      channel: '',
      fallbacks: [],
      sources: ['ui'],
      candidates: [
        candidate({ source: 'import:erp', locale: 'sv', value: 'not listed' }),
        candidate({
          source: 'ui',
          locale: 'sv',
          state: 'proposed',
          value: 'proposal'
        }),
        candidate({
          entity_id: 'parent',
          source: 'ui',
          locale: 'sv',
          value: 'inherited'
        }),
        // Not at an address the read tries, so it is not part of the story
        candidate({
          entity_id: 'parent',
          source: 'ui',
          locale: 'en',
          value: 'english'
        })
      ]
    });
    expect(result?.value).toBe('inherited');
    expect(outcomes(result)).toEqual([
      {
        entity: 'self',
        locale: 'sv',
        source: 'import:erp',
        outcome: 'not_allowed',
        rank: null,
        pattern: null
      },
      {
        entity: 'self',
        locale: 'sv',
        source: 'ui',
        outcome: 'not_active',
        rank: 0,
        pattern: 'ui'
      },
      {
        entity: 'parent',
        locale: 'sv',
        source: 'ui',
        outcome: 'won',
        rank: 0,
        pattern: 'ui'
      }
    ]);
  });

  it('keeps every losing candidate it was given', () => {
    const candidates = [
      candidate({ source: 'ui', value: 'a' }),
      candidate({ source: 'import:erp', value: 'b' })
    ];
    const result = resolveValue({
      chain: ['self'],
      locale: '',
      catalog: '',
      channel: '',
      candidates
    });
    expect(result?.explanation.map(entry => entry.candidate)).toEqual(candidates);
    expect(candidates).toHaveLength(2);
  });

  describe('with a catalog', () => {
    const locales = [
      { code: 'en', fallback_code: null },
      { code: 'sv', fallback_code: 'en' }
    ];
    const request = { chain: ['self', 'parent'], locales, locale: 'sv', channel: 'web' };
    const shared = candidate({ locale: 'sv', value: 'shared' });
    const retail = candidate({ locale: 'sv', catalog: 'retail', value: 'retail' });
    const web = candidate({ locale: 'sv', channel: 'web', value: 'web' });
    const shows = (candidates: ResolvableCandidate[], catalog = 'retail') =>
      resolveValue({ ...request, catalog, candidates })?.value;

    it('goes from the channel to its catalog to the shared value', () => {
      expect(shows([shared, retail, web])).toBe('web');
      expect(shows([shared, retail])).toBe('retail');
      expect(shows([shared])).toBe('shared');
    });

    it('leaves out the values of other catalogs, and all of them without one', () => {
      expect(shows([shared, retail], 'trade')).toBe('shared');
      expect(shows([shared, retail], '')).toBe('shared');
      expect(shows([retail], '')).toBeUndefined();
    });

    it('tries each scope in a locale before the next locale', () => {
      const english = candidate({ locale: 'en', channel: 'web', value: 'english' });
      expect(shows([english, retail])).toBe('retail');
      expect(shows([english, shared])).toBe('shared');
    });

    it('reads a value without locale for the catalog', () => {
      const plain = candidate({ value: 'plain' });
      expect(shows([plain, candidate({ catalog: 'retail', value: 'plain retail' })])).toBe(
        'plain retail'
      );
    });

    it('tries every scope of a record before its parent', () => {
      expect(shows([{ ...web, entity_id: 'parent' }, shared])).toBe('shared');
    });
  });
});
