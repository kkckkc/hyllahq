import type { StructuralChange } from '@hyllahq/api-types/structuralChangesContract';
import { describe, expect, it } from 'vitest';
import { replaceScope } from './replaceScope';

const own = { entity_id: 'record', inherited: false, effective: true };
const inherited = { entity_id: 'model', inherited: true, effective: true };
const usedOn = (...ids: string[]) => ({
  items: ids.map(entity_id => ({ entity_id })),
  record_count: new Set(ids).size
});
const scope = (changes: Partial<Parameters<typeof replaceScope>[0]>) =>
  replaceScope({ item: own, usage: usedOn('record'), changes: [], mustPropose: false, ...changes });

describe('replaceScope', () => {
  it('does not ask when only this record links the asset, in however many roles', () => {
    expect(scope({}).ask).toBe(false);
    expect(scope({ usage: usedOn('record', 'record') }).ask).toBe(false);
  });

  it('asks when other records link it, those out of sight included', () => {
    expect(scope({ usage: usedOn('record', 'other') })).toEqual({
      ask: true,
      records: 2,
      refusal: null
    });
    expect(scope({ usage: { ...usedOn('record'), record_count: 14 } })).toMatchObject({
      ask: true,
      records: 14
    });
  });

  it('counts a link that is not saved yet', () => {
    expect(scope({ usage: usedOn('other') })).toMatchObject({ ask: true, records: 2 });
    expect(scope({ usage: usedOn() })).toMatchObject({ ask: false, records: 1 });
  });

  it('always asks for an inherited asset', () => {
    expect(scope({ item: inherited, usage: usedOn('model') })).toEqual({
      ask: true,
      records: 1,
      refusal: null
    });
  });

  it('says why the file cannot be replaced on this record only', () => {
    const unlink: StructuralChange = { kind: 'asset.unlink', entity_id: 'record', link_id: 'l' };
    const category: StructuralChange = {
      kind: 'category.add',
      entity_id: 'record',
      category_id: 'c'
    };
    expect(scope({ changes: [unlink] }).refusal).toBe('unsaved');
    expect(scope({ changes: [category] }).refusal).toBeNull();
    expect(scope({ mustPropose: true }).refusal).toBe('propose');
    expect(scope({ item: { ...inherited, effective: false } }).refusal).toBe('not-used');
  });
});
