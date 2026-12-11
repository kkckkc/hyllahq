import type { ChangeEvent } from '@hyllahq/api-types/eventsContract';
import {
  type Access,
  attributeGroupsOf,
  authorize,
  authorizeSomewhere,
  isAttributeReached,
  localesOf
} from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { groupsByAttribute, isViewable, recordCatalogs } from '../workspace/recordAccess';
import type { BuiltEvent } from './changeEvents';

/** What a reader may see of one record's values; null when it may not see the record. */
type RecordReach = {
  locales: 'all' | string[];
  attributeGroups: 'all' | string[];
} | null;

/**
 * Leaves out the events the access may not see, and narrows value events to the locales and
 * attributes it may read. Configuration needs `workspace.view`; records and values need `data.view`
 * for the record, judged by the catalogs it is in now, or for a record that is gone, by those it
 * was logged in.
 */
export const filterForAccess = async (
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  events: readonly BuiltEvent[]
): Promise<ChangeEvent[]> => {
  if (!authorize(access, 'workspace.view')) return [];
  const anyRecords = authorizeSomewhere(access, 'data.view');
  const allRecords = authorize(access, 'data.view');

  const reaches = new Map<string, RecordReach>();
  const reachOf = async (built: BuiltEvent): Promise<RecordReach> => {
    const id = built.entityId!;
    const known = reaches.get(id);
    if (known !== undefined) return known;
    const catalogs = (await recordCatalogs(db, workspace, id)) ?? built.loggedCatalogs;
    const reach =
      catalogs !== null && authorize(access, 'data.view', { catalogs })
        ? {
            locales: localesOf(access, 'data.view', { catalogs }),
            attributeGroups: attributeGroupsOf(access, 'data.view', {
              catalogs
            })
          }
        : null;
    reaches.set(id, reach);
    return reach;
  };

  let groups: Map<string, string[]> | undefined;
  const attributeReached = async (reach: 'all' | string[], attributeId: string) => {
    if (reach === 'all') return true;
    groups ??= await groupsByAttribute(db, workspace);
    // An attribute in no group can be read by anyone who can read the record
    const held = groups.get(attributeId) ?? [];
    return held.length === 0 || isAttributeReached(reach, held);
  };

  const visible: ChangeEvent[] = [];
  for (const built of events) {
    const { event } = built;
    if (event.topic === 'configuration') {
      visible.push(event);
      continue;
    }
    if (!anyRecords) continue;
    if (allRecords) {
      visible.push(event);
      continue;
    }
    const reach = await reachOf(built);
    if (reach === null) continue;
    if (event.topic === 'records') {
      visible.push(event);
      continue;
    }
    const changes = [];
    for (const change of event.changes) {
      const locale = change.locale === '*' ? '' : (change.locale ?? '');
      if (!isViewable(reach.locales, locale)) continue;
      if (!(await attributeReached(reach.attributeGroups, change.attribute ?? ''))) continue;
      changes.push(change);
    }
    if (changes.length > 0) visible.push({ ...event, changes });
  }
  return visible;
};
