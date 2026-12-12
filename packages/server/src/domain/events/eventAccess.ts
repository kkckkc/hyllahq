import type { ChangeEvent } from '@hyllahq/api-types/eventsContract';
import { type Access, authorize, authorizeSomewhere } from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { assetAltLocale } from '../history/historyService';
import { groupsByAttribute, recordCatalogs } from '../workspace/recordAccess';
import type { BuiltEvent } from './changeEvents';

/**
 * Leaves out the events the access may not see, and narrows value and alt-text changes to what
 * it may read. Configuration needs `workspace.view`; records and values need `data.view`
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

  // The catalogs of each record the user may see; null for one it may not
  const reaches = new Map<string, readonly string[] | null>();
  const reachOf = async (built: BuiltEvent) => {
    const id = built.entityId!;
    const known = reaches.get(id);
    if (known !== undefined) return known;
    const catalogs = (await recordCatalogs(db, workspace, id)) ?? built.loggedCatalogs;
    const reach =
      catalogs !== null && authorize(access, 'data.view', { catalogs }) ? catalogs : null;
    reaches.set(id, reach);
    return reach;
  };

  let groups: Map<string, string[]> | undefined;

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
    const catalogs = await reachOf(built);
    if (catalogs === null) continue;
    if (event.topic === 'records') {
      const changes = event.changes.filter(change => {
        if (change.kind !== 'asset_alt') return true;
        const locale = assetAltLocale(change.target_key);
        return locale !== null && authorize(access, 'data.view', { catalogs, locale });
      });
      if (changes.length > 0 || event.type !== 'record.updated') {
        visible.push({ ...event, changes });
      }
      continue;
    }
    groups ??= await groupsByAttribute(db, workspace);
    const changes = [];
    for (const change of event.changes) {
      // One grant has to cover the record, the locale and the attribute together
      const covered = authorize(access, 'data.view', {
        catalogs,
        locale: change.locale === '*' ? '' : (change.locale ?? ''),
        attributeGroups: groups.get(change.attribute ?? '') ?? []
      });
      if (covered) changes.push(change);
    }
    if (changes.length > 0) visible.push({ ...event, changes });
  }
  return visible;
};
