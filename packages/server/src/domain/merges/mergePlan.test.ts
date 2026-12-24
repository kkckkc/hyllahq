import { describe, expect, it } from 'vitest';
import type { AssetLinkDb, AssetRoleDb } from '../assets/db/assetLinksDatabase';
import type { RelationDb, RelationTypeDb } from '../relations/db/relationsDatabase';
import type { ValueCandidateDb } from '../values/db/valuesDatabase';
import { pairTrees, planAddress, planAssets, planRelations, rewriteReference } from './mergePlan';

const now = new Date('2026-01-01T00:00:00.000Z');

const candidate = (
  entity_id: string,
  source: string,
  value: unknown,
  state: ValueCandidateDb['state'] = 'active'
): ValueCandidateDb => ({
  workspace_id: 'default',
  entity_id,
  attribute_id: 'a',
  locale: '',
  catalog: '',
  channel: '',
  source,
  state,
  value,
  number: null,
  actor: null,
  token: null,
  job: null,
  raw_ref: null,
  source_locale: null,
  source_sequence: null,
  updated_at: now,
  reviewed_by: null,
  reviewed_at: null,
  reviewed_over: null
});

const held = (candidates: ValueCandidateDb[]) =>
  candidates.map(one => `${one.entity_id}:${one.source}`);

describe('pairTrees', () => {
  const node = (id: string, parent_id: string | null, axis_key: string | null = null) => ({
    id,
    parent_id,
    axis_key
  });

  it('pairs equal axes level by level and moves the rest with what is below', () => {
    const plan = pairTrees(
      [node('s', null), node('s-black', 's', 'black'), node('s-black-m', 's-black', 'm')],
      [
        node('m', null),
        node('m-black', 'm', 'black'),
        node('m-green', 'm', 'green'),
        node('m-black-m', 'm-black', 'm'),
        node('m-black-l', 'm-black', 'l'),
        node('m-green-m', 'm-green', 'm')
      ]
    );
    expect(Object.fromEntries(plan.pairs)).toEqual({
      m: 's',
      'm-black': 's-black',
      'm-black-m': 's-black-m'
    });
    expect(plan.moved).toEqual([
      { id: 'm-green', parentId: 's' },
      { id: 'm-black-l', parentId: 's-black' }
    ]);
  });
});

describe('planAddress', () => {
  it('takes the picked side when the shown values differ', () => {
    const survivor = [candidate('s', 'ui', 'A'), candidate('s', 'import:erp', 'B')];
    const merged = [candidate('m', 'ui', 'C')];
    expect(planAddress(survivor, merged).differs).toBe(true);
    expect(held(planAddress(survivor, merged).candidates)).toEqual(['s:ui', 's:import:erp']);
    expect(held(planAddress(survivor, merged, undefined, 'merged').candidates)).toEqual(['m:ui']);
  });

  it('keeps every source when the shown values agree', () => {
    const plan = planAddress(
      [candidate('s', 'ui', 'A')],
      [candidate('m', 'ui', 'A'), candidate('m', 'import:erp', 'B')]
    );
    expect(plan.differs).toBe(false);
    expect(held(plan.candidates)).toEqual(['s:ui', 'm:import:erp']);
  });

  it('prefers the side that shows a value over one that only proposes', () => {
    const plan = planAddress([candidate('s', 'ui', 'A', 'proposed')], [candidate('m', 'ui', 'B')]);
    expect(plan.differs).toBe(false);
    expect(held(plan.candidates)).toEqual(['m:ui']);
  });
});

describe('rewriteReference', () => {
  const pairs = new Map([['m', 's']]);

  it('replaces merged ids, without repeats or references to itself', () => {
    expect(rewriteReference('m', pairs, 'x')).toBe('s');
    expect(rewriteReference(['m', 's', 'y'], pairs, 'x')).toEqual(['s', 'y']);
    expect(rewriteReference('m', pairs, 's')).toBeUndefined();
    expect(rewriteReference(['m'], pairs, 's')).toBeUndefined();
  });

  it('leaves a value that points at no merged record', () => {
    expect(rewriteReference(['x'], pairs, 'x')).toEqual(['x']);
  });
});

describe('planRelations', () => {
  const relation = (id: string, source: string, target: string): RelationDb => ({
    workspace_id: 'default',
    id,
    type_code: 'part',
    source_entity_id: source,
    target_entity_id: target,
    data: {},
    sort_order: 0,
    created_at: now
  });
  const type: RelationTypeDb = {
    workspace_id: 'default',
    code: 'part',
    label: 'Part of',
    source_label: 'Part of',
    target_label: 'Has part',
    source_entity_types: [],
    target_entity_types: [],
    fields: [],
    unique_endpoint_pair: true,
    acyclic: true,
    sort_order: 0,
    created_at: now
  };
  const pairs = new Map([['m', 's']]);

  it('drops relations between the two and repeats', () => {
    const relations = [relation('1', 'm', 's'), relation('2', 's', 'x'), relation('3', 'm', 'x')];
    const plan = planRelations(relations, pairs, [type], new Map([['part', relations]]));
    expect(plan.dropped.map(one => [one.relation.id, one.reason])).toEqual([
      ['1', 'between'],
      ['3', 'repeated']
    ]);
    expect(plan.cycle).toBeNull();
  });

  it('finds the cycle the merge would make', () => {
    const relations = [relation('1', 's', 'x'), relation('2', 'y', 'm')];
    const all = [...relations, relation('3', 'x', 'y')];
    expect(planRelations(relations, pairs, [type], new Map([['part', all]])).cycle).toBe('Part of');
  });
});

describe('planAssets', () => {
  const role = (code: string, single: boolean, demote_to: string | null = null): AssetRoleDb => ({
    workspace_id: 'default',
    code,
    label: code,
    kinds: ['image'],
    single,
    demote_to,
    alt_required: false,
    sort_order: 0,
    created_at: now
  });
  const roles = [role('main', true, 'gallery'), role('gallery', false), role('swatch', true)];
  const link = (entity_id: string, asset_id: string, role_code: string): AssetLinkDb => ({
    workspace_id: 'default',
    id: `${entity_id}-${asset_id}-${role_code}`,
    entity_id,
    asset_id,
    role_code,
    sort_order: 0,
    created_by: null,
    created_at: now
  });
  const ops = (plan: ReturnType<typeof planAssets>) =>
    plan.ops.map(op => `${op.op}:${op.link.id}${'role' in op ? `>${op.role}` : ''}`);
  const survivor = [link('s', 'a', 'main'), link('s', 'b', 'swatch'), link('s', 'e', 'gallery')];
  const merged = [link('m', 'c', 'main'), link('m', 'd', 'swatch'), link('m', 'e', 'gallery')];

  it('demotes or unlinks the loser of a single role', () => {
    const takes = () => true;
    expect(ops(planAssets(survivor, merged, roles, () => 'survivor', takes))).toEqual([
      'move:m-c-main>gallery',
      'drop:m-d-swatch',
      'drop:m-e-gallery'
    ]);
    expect(ops(planAssets(survivor, merged, roles, () => 'merged', takes))).toEqual([
      'demote:s-a-main>gallery',
      'move:m-c-main>main',
      'drop:s-b-swatch',
      'move:m-d-swatch>swatch',
      'drop:m-e-gallery'
    ]);
  });
});
