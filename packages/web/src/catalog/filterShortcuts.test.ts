import type { Condition, RecordFilter } from '@hyllahq/api-types/recordFilter';
import { describe, expect, it } from 'vitest';
import { shortcutsOf, withShortcut } from './filterShortcuts';

const active: Condition = { field: 'status', op: 'any_of', values: ['active'] };
const text: Condition = { field: 'text', text: 'jacket' };
const all = (...conditions: Condition[]): RecordFilter => ({ match: 'all', conditions });

describe('the controls above the list', () => {
  it('show the one condition each is about', () => {
    expect(shortcutsOf(all(active, text))).toEqual({
      text: { value: 'jacket' },
      status: { value: 'active' },
      channel: { value: undefined }
    });
  });

  it('cannot show what they have no words for', () => {
    expect(shortcutsOf(all({ ...active, op: 'none_of' })).status).toBeNull();
    expect(shortcutsOf(all({ ...active, values: ['active', 'draft'] })).status).toBeNull();
    expect(shortcutsOf(all(text, text)).text).toBeNull();
    expect(shortcutsOf({ match: 'any', conditions: [] })).toEqual({
      text: null,
      status: null,
      channel: null
    });
  });

  it('replace, add and remove their condition, and leave the rest', () => {
    const draft: Condition = { ...active, values: ['draft'] };
    expect(withShortcut(all(active, text), 'status', draft)).toEqual(all(draft, text));
    expect(withShortcut(all(text), 'status', active)).toEqual(all(text, active));
    expect(withShortcut(all(active, text), 'status', undefined)).toEqual(all(text));
  });
});
