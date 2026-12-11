import { describe, expect, it } from 'vitest';
import { pickWorkspace, workspaceIdFromName } from './pickWorkspace';

describe('pickWorkspace', () => {
  const both = [{ id: 'default' }, { id: 'hemma' }];

  it('opens the last workspace while the user can still use it', () => {
    expect(pickWorkspace(both, 'hemma')).toBe('hemma');
    expect(pickWorkspace([{ id: 'default' }], 'hemma')).toBe('default');
  });

  it('opens the first workspace when none is remembered or the last is gone', () => {
    expect(pickWorkspace([{ id: 'default' }], undefined)).toBe('default');
    expect(pickWorkspace(both, undefined)).toBe('default');
    expect(pickWorkspace(both, 'gone')).toBe('default');
    expect(pickWorkspace([], undefined)).toBeUndefined();
  });
});

describe('workspaceIdFromName', () => {
  it('makes an id that can go in a URL', () => {
    expect(workspaceIdFromName('Hemma Furniture')).toBe('hemma-furniture');
    expect(workspaceIdFromName('  Nordvik Outdoor (Staging) ')).toBe('nordvik-outdoor-staging');
    expect(workspaceIdFromName('Åhléns & Co')).toBe('ahlens-co');
    expect(workspaceIdFromName(`${'x'.repeat(39)} y`)).toBe('x'.repeat(39));
    expect(workspaceIdFromName('!!!')).toBe('');
  });
});
