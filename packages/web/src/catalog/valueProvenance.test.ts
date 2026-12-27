import type { ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { describe, expect, it } from 'vitest';
import { describeProvenance, sourceLabel, writerLabel } from './valueProvenance';

const now = new Date('2026-12-09T12:00:00Z');
const anna = { id: 'u1', name: 'Anna' };
const erpToken = { id: 't1', name: 'ERP sync' };

const provenance = (overrides: Partial<ValueProvenance> = {}): ValueProvenance => ({
  source: 'ui',
  actor: anna,
  token: null,
  job: null,
  raw_ref: null,
  updated_at: '2026-12-09T09:00:00Z',
  ...overrides
});

describe('sourceLabel', () => {
  it('calls the UI source a hand edit and leaves other sources as they are', () => {
    expect(sourceLabel('ui')).toBe('Hand edit');
    expect(sourceLabel('import:erp')).toBe('import:erp');
    expect(sourceLabel('upstream:hq')).toBe('Upstream (hq)');
    expect(sourceLabel('translation:acme.tms')).toBe('Translation service (acme.tms)');
  });
});

describe('writerLabel', () => {
  it('names the user of a session', () => {
    expect(writerLabel({ actor: anna, token: null })).toBe('Anna');
  });

  it('names the token a user wrote through', () => {
    expect(writerLabel({ actor: anna, token: erpToken })).toBe('Anna (API token ERP sync)');
  });

  it('says system when no one is recorded', () => {
    expect(writerLabel({ actor: null, token: null })).toBe('System');
  });
});

describe('describeProvenance', () => {
  it('says who approved what a rule proposed', () => {
    const written = { ...provenance(), source: 'rule:title', token: null };
    expect(describeProvenance({ ...written, actor: anna }, now).writer).toBe('Approved by Anna');
    expect(describeProvenance({ ...written, actor: null }, now).writer).toBe('System');
  });

  it('describes a hand edit', () => {
    expect(describeProvenance(provenance(), now)).toMatchObject({
      source: 'Hand edit',
      writer: 'Anna',
      when: '3 h ago',
      job: null,
      rawRef: null
    });
  });

  it('keeps the job and where in the file an imported value was read', () => {
    const imported = provenance({
      source: 'import:erp',
      job: 'run-1',
      raw_ref: "items.csv, row 3, column 'Name'"
    });
    expect(describeProvenance(imported, now)).toMatchObject({
      source: 'import:erp',
      job: 'run-1',
      rawRef: "items.csv, row 3, column 'Name'"
    });
  });
});
