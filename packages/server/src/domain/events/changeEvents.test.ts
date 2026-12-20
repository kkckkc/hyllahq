import { describe, expect, it } from 'vitest';
import type { AuditEventDb } from '../audit/db/auditDatabase';
import type { EntityChangeDb } from '../history/db/historyDatabase';
import { buildEvents } from './changeEvents';
import type { ChangeSetEventsDb } from './db/eventsDatabase';

const set = (
  sequence: number,
  entity_changes: Partial<EntityChangeDb>[],
  audit_events: Partial<AuditEventDb>[] = []
): ChangeSetEventsDb => ({
  id: `cs${sequence}`,
  sequence,
  actor: 'u1',
  token: null,
  job: null,
  source: 'ui',
  message: null,
  created_at: new Date('2026-01-01T00:00:00.000Z'),
  entity_changes: entity_changes.map((change, ordinal) => ({
    change_set_id: `cs${sequence}`,
    ordinal,
    workspace_id: 'default',
    entity_id: 'e1',
    kind: 'field',
    target_key: 'status',
    old_value: null,
    new_value: null,
    ...change
  })),
  audit_events: audit_events.map((event, n) => ({
    change_set_id: `cs${sequence}`,
    ordinal: entity_changes.length + n,
    workspace_id: 'default',
    target_kind: 'entity',
    target_id: 'e1',
    target_label: 'e1',
    action: 'update',
    schema_version: null,
    entity_id: null,
    old_value: null,
    new_value: null,
    ...event
  }))
});

describe('buildEvents', () => {
  it('makes a created record and its values two events, numbered within the change set', () => {
    const events = buildEvents([
      set(
        7,
        [
          { kind: 'field', target_key: 'status', new_value: 'draft' },
          {
            kind: 'value',
            target_key: 'a1|en|||ui',
            new_value: { state: 'set', value: 'Red' }
          },
          {
            kind: 'value',
            target_key: 'a2||||ui',
            new_value: { state: 'set', value: 3 }
          }
        ],
        [
          {
            action: 'create',
            new_value: { status: 'draft', catalog_codes: ['web'] }
          }
        ]
      )
    ]).map(built => built.event);

    expect(events.map(event => [event.id, event.type, event.topic])).toEqual([
      ['7.0', 'record.created', 'records'],
      ['7.1', 'record.values_changed', 'values']
    ]);
    expect(events[0]).toMatchObject({
      sequence: 7,
      actor: 'u1',
      occurred_at: '2026-01-01T00:00:00.000Z',
      subject: { kind: 'record', id: 'e1', label: 'e1' },
      changes: [
        {
          kind: 'field',
          target_key: 'status',
          old_value: null,
          new_value: 'draft'
        }
      ]
    });
    expect(events[1]!.changes).toEqual([
      expect.objectContaining({
        attribute: 'a1',
        locale: 'en',
        channel: '*',
        value_source: 'ui'
      }),
      expect.objectContaining({ attribute: 'a2', locale: '*', channel: '*' })
    ]);
  });

  it('remembers the catalogs a deleted record was logged in', () => {
    const [built] = buildEvents([
      set(
        2,
        [{ kind: 'field', target_key: 'status', old_value: 'active' }],
        [{ action: 'delete', old_value: { catalog_codes: ['web'] } }]
      )
    ]);
    expect(built).toMatchObject({
      entityId: 'e1',
      loggedCatalogs: ['web'],
      event: { type: 'record.deleted' }
    });
  });

  it('nets changes within a change set and skips a record event that changed nothing', () => {
    const events = buildEvents([
      set(
        3,
        [
          { kind: 'value', target_key: 'a1||||ui', old_value: 1, new_value: 2 },
          { kind: 'value', target_key: 'a1||||ui', old_value: 2, new_value: 1 },
          { kind: 'value', target_key: 'a2||||ui', old_value: 1, new_value: 2 },
          { kind: 'value', target_key: 'a2||||ui', old_value: 2, new_value: 3 }
        ],
        [{ action: 'update' }]
      )
    ]).map(built => built.event);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: 'record.values_changed',
      changes: [{ target_key: 'a2||||ui', old_value: 1, new_value: 3 }]
    });
  });

  it('makes each changed definition an event, in order with the records', () => {
    const events = buildEvents([
      set(
        5,
        [
          {
            entity_id: 'e2',
            kind: 'catalog',
            target_key: 'web',
            new_value: true
          }
        ],
        [
          {
            target_kind: 'attribute',
            target_id: 'a1',
            target_label: 'title',
            action: 'update',
            old_value: { label: 'Title' },
            new_value: { label: 'Name' }
          },
          {
            target_kind: 'category',
            target_id: 'c1',
            target_label: 'Shoes',
            action: 'move'
          }
        ]
      ),
      set(6, [
        {
          entity_id: 'e3',
          kind: 'relation',
          target_key: 'r1',
          new_value: { to: 'e2' }
        }
      ])
    ]).map(built => built.event);

    expect(events.map(event => `${event.id} ${event.type}`)).toEqual([
      '5.0 record.updated',
      '5.1 attribute.updated',
      '5.2 category.moved',
      '6.0 record.updated'
    ]);
    expect(events[1]).toMatchObject({
      topic: 'configuration',
      subject: { kind: 'attribute', id: 'a1', label: 'title' },
      changes: [
        {
          kind: 'definition',
          target_key: 'a1',
          old_value: { label: 'Title' },
          new_value: { label: 'Name' }
        }
      ]
    });
  });
});
