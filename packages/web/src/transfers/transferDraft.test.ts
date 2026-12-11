import { describe, expect, it } from 'vitest';
import {
  type ColumnDraft,
  describeProgress,
  guessColumn,
  guessSystem,
  mappingProblem,
  progressRatio,
  resumePoint,
  statusLabel,
  withAttribute
} from './transferDraft';

const name = { id: 'a1', code: 'name', label: 'Name', localizable: true, scopable: false };
const weight = {
  id: 'a2',
  code: 'weight',
  label: 'Net weight',
  localizable: false,
  scopable: false
};
const title = { id: 'a3', code: 'title', label: 'Title', localizable: true, scopable: true };
const attributes = [name, weight, title];

describe('guessColumn', () => {
  it('reads the headers an export writes', () => {
    expect(guessColumn('name@en', attributes)).toEqual({
      column: 'name@en',
      attribute_id: 'a1',
      locale: 'en',
      channel: '*'
    });
    expect(guessColumn('title@sv-SE#web', attributes)).toMatchObject({
      attribute_id: 'a3',
      locale: 'sv-SE',
      channel: 'web'
    });
  });

  it('matches codes and labels in any case, and leaves a locale to pick', () => {
    expect(guessColumn('WEIGHT', attributes)).toMatchObject({ attribute_id: 'a2', locale: '*' });
    expect(guessColumn('Net weight', attributes)).toMatchObject({ attribute_id: 'a2' });
    expect(guessColumn('Name', attributes)).toMatchObject({ attribute_id: 'a1', locale: '' });
    expect(guessColumn('Season', attributes)).toMatchObject({ attribute_id: null });
  });
});

describe('withAttribute', () => {
  it('keeps the locale only when the attribute is localizable', () => {
    const draft: ColumnDraft = { column: 'x', attribute_id: 'a1', locale: 'en', channel: '*' };
    expect(withAttribute(draft, weight)).toMatchObject({ locale: '*', channel: '*' });
    expect(withAttribute(draft, title)).toMatchObject({ locale: 'en', channel: '' });
    expect(withAttribute(draft, null)).toMatchObject({ attribute_id: null });
  });
});

describe('guessSystem', () => {
  it('takes a system code from the column name', () => {
    expect(guessSystem('ERP')).toBe('erp');
    expect(guessSystem('Supplier SKU')).toBe('');
  });
});

describe('mappingProblem', () => {
  const mapped: ColumnDraft = { column: 'Name', attribute_id: 'a1', locale: 'en', channel: '*' };
  const match = { column: 'ERP', system: 'erp' };

  it('asks for an identifier column, a system and a complete mapping', () => {
    expect(mappingProblem([mapped], { column: '', system: 'erp' })).toMatch(/identifies/);
    expect(mappingProblem([mapped], { column: 'ERP', system: 'E R P' })).toMatch(/system/);
    expect(mappingProblem([{ ...mapped, attribute_id: null }], match)).toMatch(/at least one/);
    expect(mappingProblem([{ ...mapped, locale: '' }], match)).toMatch(/locale/);
    expect(mappingProblem([mapped], match)).toBeNull();
  });
});

describe('progress', () => {
  const run = {
    kind: 'import' as const,
    progress: { total: 4000, done: 1640, changed: 0, failed: 0 }
  };

  it('describes how far a run has come', () => {
    expect(progressRatio(run.progress)).toBe(0.41);
    expect(progressRatio({ ...run.progress, total: null })).toBeNull();
    expect(progressRatio({ ...run.progress, total: 0, done: 0 })).toBe(1);
    expect(describeProgress(run)).toBe('1,640 / 4,000 rows');
    expect(describeProgress({ kind: 'export', progress: { ...run.progress, total: null } })).toBe(
      '1,640 records'
    );
    // The header is row 1
    expect(resumePoint(run)).toBe('row 1,642');
  });

  it('shows a running run asked to stop as stopping', () => {
    expect(statusLabel({ status: 'running', cancel_requested: true })).toBe('Stopping');
    expect(statusLabel({ status: 'succeeded', cancel_requested: false })).toBe('Completed');
  });
});
