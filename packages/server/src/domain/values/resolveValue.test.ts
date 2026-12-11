import { describe, expect, it } from 'vitest';
import { type ResolvableCandidate, resolveValue } from './resolveValue';

const candidate = (overrides: Partial<ResolvableCandidate>): ResolvableCandidate => ({
  entity_id: 'self',
  locale: '',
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
    const request = { chain: ['self'], locale: '', channel: '' };

    expect(resolveValue({ ...request, candidates: [erp, ui] })?.value).toBe('by hand');
    // The ERP changes its value; the override stays
    expect(
      resolveValue({ ...request, candidates: [{ ...erp, value: 'newer' }, ui] })?.from.source
    ).toBe('ui');
    expect(resolveValue({ ...request, candidates: [erp] })?.value).toBe('from erp');
  });

  it('prefers rules over other systems and breaks ties by source name', () => {
    const request = { chain: ['self'], locale: '', channel: '' };
    const candidates = [
      candidate({ source: 'supplier:acme', value: 'supplier' }),
      candidate({ source: 'rule:7', value: 'rule' }),
      candidate({ source: 'erp', value: 'erp' })
    ];
    expect(resolveValue({ ...request, candidates })?.value).toBe('rule');
    expect(
      resolveValue({ ...request, candidates: candidates.filter(c => c.source !== 'rule:7') })?.value
    ).toBe('erp');
  });

  it('follows the chain of the configured locales and reports the fallback', () => {
    const locales = [
      { code: 'en', fallback_code: null },
      { code: 'sv-SE', fallback_code: 'en' },
      { code: 'sv-FI', fallback_code: 'sv-SE' }
    ];
    const request = { chain: ['self'], locales, channel: '' };
    const english = [candidate({ locale: 'en', value: 'en' })];

    const viaChain = resolveValue({ ...request, candidates: english, locale: 'sv-FI' });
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
      candidate({ locale: 'sv-SE', channel: 'web', value: 'sv-SE web' }),
      candidate({ locale: 'en', channel: 'web', value: 'en web' })
    ];
    const request = { chain: ['self'], candidates, fallbacks: ['sv-SE', 'en'] };

    // The channel override of the fallback locale wins over the plain value of the fallback
    expect(resolveValue({ ...request, locale: 'sv-FI', channel: 'web' })?.value).toBe('sv-SE web');
    // No channel override for print, so the plain fallback value is used
    expect(resolveValue({ ...request, locale: 'sv-FI', channel: 'print' })?.value).toBe('sv-SE');
    // The requested locale comes before its fallbacks
    expect(
      resolveValue({
        ...request,
        candidates: [...candidates, candidate({ locale: 'sv-FI', value: 'sv-FI' })],
        locale: 'sv-FI',
        channel: 'web'
      })?.value
    ).toBe('sv-FI');
    // Only English exists for German, via no fallback
    expect(resolveValue({ ...request, locale: 'de', channel: '', fallbacks: ['en'] })?.value).toBe(
      'en'
    );
  });

  it('tries (L, C), (L, *), (*, C), (*, *) in that order', () => {
    const all = [
      candidate({ locale: 'en', channel: 'web', value: 'L,C' }),
      candidate({ locale: 'en', channel: '', value: 'L,*' }),
      candidate({ locale: '', channel: 'web', value: '*,C' }),
      candidate({ locale: '', channel: '', value: '*,*' })
    ];
    const request = { chain: ['self'], locale: 'en', channel: 'web' };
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
      channel: 'web',
      fallbacks: ['sv-SE', 'en']
    };
    const unlocalised = candidate({ value: '*,*' });
    const unlocalisedWeb = candidate({ channel: 'web', value: '*,C' });
    const english = candidate({ locale: 'en', value: 'en' });

    expect(
      resolveValue({ ...request, candidates: [unlocalised, unlocalisedWeb, english] })?.value
    ).toBe('en');
    // Nothing localised is left, so the unlocalised values apply, channel specific first
    expect(resolveValue({ ...request, candidates: [unlocalised, unlocalisedWeb] })?.value).toBe(
      '*,C'
    );
    expect(resolveValue({ ...request, candidates: [unlocalised] })?.value).toBe('*,*');
  });

  it('keeps unscoped values apart from scoped ones', () => {
    const candidates = [candidate({ locale: 'en', channel: 'web', value: 'en web' })];
    // A value for one scope is never returned for another, and nothing is stored as null
    expect(resolveValue({ chain: ['self'], candidates, locale: '', channel: '' })).toBeNull();
    expect(resolveValue({ chain: ['self'], candidates, locale: 'en', channel: '' })).toBeNull();
    expect(resolveValue({ chain: ['self'], candidates, locale: '', channel: 'web' })).toBeNull();
  });

  it('lets a size inherit from its colour parent and model grandparent', () => {
    const candidates = [
      candidate({ entity_id: 'model', value: 'model description' }),
      candidate({ entity_id: 'colour', value: 'colour description' })
    ];
    const request = { locale: '', channel: '', candidates };

    expect(resolveValue({ ...request, chain: ['size', 'colour', 'model'] })?.from).toEqual({
      entity_id: 'colour',
      locale: '',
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
    const request = { chain: ['size', 'model'], candidates, channel: '', fallbacks: ['en'] };
    expect(resolveValue({ ...request, locale: 'sv' })?.value).toBe('size en');
  });

  it('ignores proposed and rejected candidates', () => {
    const request = { chain: ['self'], locale: '', channel: '' };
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
    const request = { chain: ['self'], locale: '', channel: '' };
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
      const parent = candidate({ entity_id: 'parent', source: 'ui', value: 'inherited' });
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
