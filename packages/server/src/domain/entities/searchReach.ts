import {
  type Access,
  authorize,
  isAttributeReached,
  localesAnywhere,
  scopeOf
} from '@hyllahq/api-types/permissions';
import type { DatabaseAdapter } from '../../db/database';
import { groupsByAttribute, isViewable } from '../workspace/recordAccess';
import type { EntityMatchFilter } from './db/entitiesDatabase';

/** The catalogs a user who may only see some of them is held to; nothing for the rest. */
export const catalogReach = (access: Access) => {
  const reach = scopeOf(access, 'data.view');
  return reach === 'all' ? {} : { in_catalogs: reach };
};

/** The locales signals may be read at, for a user who can read only some. */
const signalReach = (access: Access) => {
  const readable = localesAnywhere(access, 'data.view');
  return readable === 'all' ? {} : { signal_reach: readable };
};

/** What search may match and title with: each grant's values apart, so that grants never mix. */
const valueReach = async (db: DatabaseAdapter, access: Access, workspace: string) => {
  if (authorize(access, 'data.view')) return {};
  const groups = await groupsByAttribute(db, workspace);
  const attributes = await db.attributes.listAttributes(workspace, true);
  return {
    value_reach: access.grants
      .filter(grant => grant.capabilities.includes('data.view'))
      .map(({ scope }) => {
        const allowed = scope?.attributeGroups;
        return {
          ...(scope?.catalogs === undefined ? {} : { catalogs: scope.catalogs }),
          ...(scope?.locales === undefined ? {} : { locales: scope.locales }),
          ...(allowed === undefined
            ? {}
            : {
                // An attribute in no group can be read by anyone who can read the record
                attributes: attributes
                  .map(attribute => attribute.id)
                  .filter(id => {
                    const held = groups.get(id) ?? [];
                    return held.length === 0 || isAttributeReached(allowed, held);
                  })
              })
        };
      })
  };
};

/** Whether the search asks about a locale the user cannot read, so it may not be run for them. */
export const asksUnreadableLocale = (
  access: Access,
  {
    locale,
    outdated_locale,
    completeness_locale,
    readiness_locale,
    signal_locale
  }: Partial<EntityMatchFilter>
) => {
  const readable = localesAnywhere(access, 'data.view');
  return [locale, outdated_locale, completeness_locale, readiness_locale, signal_locale].some(
    asked => asked !== undefined && !isViewable(readable, asked)
  );
};

/** The search as this user may run it: held to the records and values they can read. */
export const reachedSearch = async <F extends object>(
  db: DatabaseAdapter,
  access: Access,
  workspace: string,
  filter: F
) => ({
  ...filter,
  ...catalogReach(access),
  ...signalReach(access),
  ...(await valueReach(db, access, workspace))
});
