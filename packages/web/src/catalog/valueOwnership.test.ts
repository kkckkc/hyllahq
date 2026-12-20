import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ResolvedValue, ValueProvenance } from '@hyllahq/api-types/valuesContract';
import { describe, expect, it } from 'vitest';
import { ownershipLock, precedenceNotes, sourceNotes } from './valueOwnership';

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
  from: { entity_id: 'e', locale: '*', catalog: '*', channel: '*', source },
  conflicts
});

describe('ownershipLock', () => {
  it('locks an attribute another source owns', () => {
    expect(ownershipLock(attribute(['import:erp', 'ui']))).toMatchObject({
      label: 'import:erp'
    });
  });

  it('leaves an attribute the UI owns editable', () => {
    expect(ownershipLock(attribute(['ui', 'rule:*', '*']))).toBeUndefined();
  });
});

describe('sourceNotes', () => {
  it('says nothing about a value set by hand that no one disagrees with', () => {
    expect(sourceNotes(resolved('ui'))).toEqual({
      from: null,
      conflict: null,
      review: false,
      conflicts: []
    });
  });

  it('names the source of an upstream value', () => {
    expect(sourceNotes(resolved('import:erp')).from).toBe('import:erp');
  });

  it('shows a hand edit over an upstream value as an override', () => {
    const notes = sourceNotes(
      resolved('ui', [
        {
          source: 'import:erp',
          value: 'E-1',
          provenance: provenance('import:erp'),
          conflict_id: null,
          conflict_revision: null
        }
      ])
    );
    expect(notes.conflict).toBe('overrides import:erp');
    expect(notes.conflicts).toEqual(['import:erp: E-1']);
  });

  it('shows a hand edit that lost to the owner as a conflict', () => {
    const notes = sourceNotes(
      resolved('import:erp', [
        {
          source: 'ui',
          value: 'by hand',
          provenance: provenance('ui'),
          conflict_id: null,
          conflict_revision: null
        }
      ])
    );
    expect(notes).toMatchObject({ from: 'import:erp', conflict: 'conflict' });
    expect(notes.conflicts).toEqual(['Set by hand: by hand']);
  });
});

describe('sourceNotes for conflicts to review', () => {
  it('flags an upstream change to a value set by hand that is not reviewed yet', () => {
    const notes = sourceNotes(
      resolved('ui', [
        {
          source: 'import:erp',
          value: 'E-2',
          provenance: provenance('import:erp'),
          conflict_id: 'c1',
          conflict_revision: 'r1'
        }
      ])
    );
    expect(notes).toMatchObject({ conflict: 'needs review', review: true });
  });
});

describe('precedenceNotes', () => {
  it('says where the precedence is set and what happened to each candidate', () => {
    const notes = precedenceNotes(
      {
        policy: ['import:*', 'ui'],
        policy_from: { kind: 'group', group_id: 'g', code: 'logistics' },
        candidates: [
          {
            entity_id: 'self',
            locale: 'sv-SE',
            catalog: '*',
            channel: '*',
            source: 'supplier',
            value: 'S',
            rank: null,
            pattern: null,
            outcome: 'not_allowed',
            provenance: provenance('supplier')
          },
          {
            entity_id: 'parent',
            locale: '*',
            catalog: '*',
            channel: '*',
            source: 'import:erp',
            value: 'E-1',
            rank: 0,
            pattern: 'import:*',
            outcome: 'won',
            provenance: provenance('import:erp')
          },
          {
            entity_id: 'parent',
            locale: '*',
            catalog: '*',
            channel: '*',
            source: 'ui',
            value: 'by hand',
            rank: 1,
            pattern: 'ui',
            outcome: 'lower_precedence',
            provenance: provenance('ui')
          }
        ]
      },
      'self'
    );
    expect(notes.origin).toBe('Inherited from the group logistics');
    expect(notes.policy).toEqual(['import:*', 'Hand edit']);
    expect(notes.rows).toMatchObject([
      {
        source: 'supplier',
        where: 'sv-SE',
        rank: null,
        outcome: 'Not allowed to write it'
      },
      {
        source: 'import:erp',
        value: 'E-1',
        where: 'on a parent',
        rank: 1,
        won: true
      },
      { source: 'Hand edit', rank: 2, outcome: 'Lower precedence', won: false }
    ]);
  });
});
