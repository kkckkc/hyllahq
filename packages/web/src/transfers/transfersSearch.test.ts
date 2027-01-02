import { describe, expect, it } from 'vitest';
import { importExportSearch, shownTab, transfersSearch } from './transfersSearch';

const filter = { match: 'all', conditions: [{ field: 'text', text: 'Backpack' }] };

describe('transfersSearch', () => {
  it('keeps the filters and the run, and leaves out what it does not know', () => {
    expect(transfersSearch({ status: 'failed', kind: 'bulk', run: 'r1', other: 1 })).toEqual({
      status: 'failed',
      kind: 'bulk',
      run: 'r1'
    });
    expect(transfersSearch({ status: 'done', kind: 'x', run: '' })).toEqual({});
  });
});

describe('importExportSearch', () => {
  it('keeps the filters and the run of the history only', () => {
    expect(importExportSearch({ tab: 'history', kind: 'export', run: 'r1' })).toEqual({
      tab: 'history',
      kind: 'export',
      run: 'r1'
    });
    expect(importExportSearch({ tab: 'sources', run: 'r1' })).toEqual({ tab: 'sources' });
  });

  it('has no bulk actions in the history', () => {
    expect(importExportSearch({ tab: 'history', kind: 'bulk' })).toEqual({ tab: 'history' });
  });

  it('keeps the criteria of an export with their type', () => {
    expect(importExportSearch({ tab: 'export', type: 'product', filter })).toEqual({
      tab: 'export',
      type: 'product',
      filter
    });
    expect(importExportSearch({ tab: 'export', filter })).toEqual({ tab: 'export' });
    expect(importExportSearch({ tab: 'export', type: 'product', filter: 'x' })).toEqual({
      tab: 'export'
    });
  });

  it('leaves out an unknown tab', () => {
    expect(importExportSearch({ tab: 'other' })).toEqual({});
  });
});

describe('shownTab', () => {
  it('is the one asked for, or the first the user may see', () => {
    expect(shownTab('sources', { canImport: true, canExport: true })).toBe('sources');
    expect(shownTab(undefined, { canImport: true, canExport: true })).toBe('import');
    expect(shownTab('import', { canImport: false, canExport: true })).toBe('export');
    expect(shownTab('import', { canImport: false, canExport: false })).toBe('sources');
  });
});
