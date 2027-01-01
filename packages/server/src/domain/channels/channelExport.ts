import { type Access, localesAnywhere } from '@hyllahq/api-types/permissions';
import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { ChannelDb } from '../locales/db/localesDatabase';
import { flattenToLevel } from '../variants/flattenExport';
import { orVariantError } from '../variants/variantTree';
import { isViewable } from '../workspace/recordAccess';

/**
 * What a channel exports at its syndication level, for what the access can see. `locale` is `''`
 * for none. With `rootIds`, only of those products. Records
 * without a category the channel requires are included, marked with `missing_category`. Throws an API error when the access reaches no values of the locale.
 */
export const exportChannel = async (
  db: DatabaseAdapter,
  channel: ChannelDb,
  locale: string,
  access: Access,
  rootIds?: readonly string[],
  /** Whether to tell what the links in the values are to, and which assets each record has */
  options: { links?: boolean; assets?: boolean } = {}
) => {
  if (!isViewable(localesAnywhere(access, 'data.view'), locale)) {
    throw new ORPCError('FORBIDDEN', {
      message: 'You do not have access to this locale'
    });
  }
  return orVariantError(flattenToLevel(db, channel, locale, access, rootIds, options));
};
