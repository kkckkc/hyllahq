import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ResolvedValue, ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { describe, expect, it } from 'vitest';
import { ownershipLock, sourceNotes } from './valueOwnership';

const provenance = (source: string): ValueProvenance => ({
  source,
  actor: null,
  token: null,
  job: null,
  raw_ref: null,
  updated_at: '2026-12-09T12:00:00Z'
});
const attribute = (sources: string[]) => ({ sources }) as Pick<Attribute, 'sources'>;
const resolved = (
  source: string,
  conflicts: ResolvedValue['conflicts'] = []
): Pick<ResolvedValue, 'from' | 'conflicts'> => ({
  from: { entity_id: 'e', locale: '*', channel: '*', source },
  conflicts
});

describe('ownershipLock', () => {
  it('locks an attribute another source owns', () => {
    expect(ownershipLock(attribute(['import:erp', 'ui']))).toMatchObject({ label: 'import:erp' });
  });

  it('leaves an attribute the UI owns editable', () => {
    expect(ownershipLock(attribute(['ui', 'rule:*', '*']))).toBeUndefined();
  });
});

describe('sourceNotes', () => {
  it('says nothing about a value set by hand that no one disagrees with', () => {
    expect(sourceNotes(resolved('ui'))).toEqual({ from: null, conflict: null, conflicts: [] });
  });

  it('names the source of an upstream value', () => {
    expect(sourceNotes(resolved('import:erp')).from).toBe('import:erp');
  });

  it('shows a hand edit over an upstream value as an override', () => {
    const notes = sourceNotes(
      resolved('ui', [{ source: 'import:erp', value: 'E-1', provenance: provenance('import:erp') }])
    );
    expect(notes.conflict).toBe('overrides import:erp');
    expect(notes.conflicts).toEqual(['import:erp: E-1']);
  });

  it('shows a hand edit that lost to the owner as a conflict', () => {
    const notes = sourceNotes(
      resolved('import:erp', [{ source: 'ui', value: 'by hand', provenance: provenance('ui') }])
    );
    expect(notes).toMatchObject({ from: 'import:erp', conflict: 'conflict' });
    expect(notes.conflicts).toEqual(['Set by hand: by hand']);
  });
});
