import { describe, expect, it } from 'vitest';
import { countChanges, parseModelFile } from './modelTransferFormat';

const change = (action: 'add' | 'change' | 'remove') => ({
  section: 'locales' as const,
  key: action,
  label: action,
  action,
  fields: []
});

describe('countChanges', () => {
  it('counts removals as work only when they are asked for', () => {
    const changes = [change('add'), change('remove')];
    expect(countChanges(changes, false)).toMatchObject({ added: 1, removed: 1, toApply: 1 });
    expect(countChanges(changes, true)).toMatchObject({ toApply: 2 });
  });
});

describe('parseModelFile', () => {
  it('refuses a file that is not a model', () => {
    expect(() => parseModelFile('nope')).toThrow('not JSON');
    expect(() => parseModelFile('{}')).toThrow('not a model');
  });
});
