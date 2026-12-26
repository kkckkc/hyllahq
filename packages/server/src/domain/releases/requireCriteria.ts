import { ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, tokenIdOf } from '../../middleware/auth';
import { found } from '../../utils/orpcHelpers';
import type { ReleaseRequest } from './db/releasesDatabase';
import { currentCriteria, ReleaseCriteriaError } from './releaseCriteria';
import { releaseLocaleMatches } from './releaseJob';

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The criteria as they are now, or why a release cannot use them. */
export const requireCriteria = async (
  db: DatabaseAdapter,
  event: AuthenticatedEvent,
  {
    workspace,
    channel: code,
    locale,
    selection
  }: {
    workspace: string;
    channel: string;
    locale: string;
    selection: ReleaseRequest['selection'];
  }
) => {
  if (selection.view_id !== undefined && tokenIdOf(event) !== null) {
    throw badRequest('Saved views belong to people, so an API token cannot use them');
  }
  const channel = found(await db.locales.getChannel(workspace, code), 'Channel not found');
  if (!releaseLocaleMatches(channel.locale_codes, locale)) {
    throw badRequest('The locale is not one of the channel locales');
  }
  const asked = { workspace_id: workspace, created_by: event.context.user.id, locale, selection };
  const { record_filter } = await currentCriteria(db, asked, channel).catch(error => {
    throw error instanceof ReleaseCriteriaError ? badRequest(error.message) : error;
  });
  return { asked, record_filter };
};
