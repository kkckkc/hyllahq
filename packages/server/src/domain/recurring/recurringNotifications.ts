import { randomUUID } from 'node:crypto';
import type { NotificationKind } from '@hyllahq/api-types/notificationsContract';
import type { RecurringReason } from '@hyllahq/api-types/recurringContract';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import { type NotificationParams, notificationText } from '../notifications/notificationParams';
import { notify } from '../notifications/notify';
import type { PublicationData, ReleaseSummary } from '../releases/db/releasesDatabase';
import { canReadReleases, mayApproveRelease } from '../releases/releaseAccess';
import { toAccess } from '../workspace/access';
import type { RecurringDefinitionDb, RecurringRunDb } from './db/recurringDatabase';

const tell = (
  db: DatabaseAdapter,
  about: {
    workspace: string;
    user: string;
    kind: NotificationKind;
    params: NotificationParams;
    key: string;
    channel: string | null;
    release: string | null;
  }
) =>
  notify(db, {
    id: randomUUID(),
    workspace_id: about.workspace,
    user_id: about.user,
    kind: about.kind,
    asset_id: null,
    change_request_id: null,
    view_id: null,
    job_run_id: null,
    release_channel: about.channel,
    release_id: about.release,
    ...notificationText(about.params, english),
    params: about.params,
    dedupe_key: about.key,
    read_at: null,
    created_at: new Date()
  });

type Ended =
  { status: 'published' | 'partial' | 'skipped' } | { status: 'failed'; reason: RecurringReason };

/**
 * Tells the owner, and whoever watches the channel, how a run ended. When it was paused as its
 * owner lost access, the administrators of the workspace are told as well.
 */
export const notifyRun = async (
  db: DatabaseAdapter,
  definition: RecurringDefinitionDb,
  run: RecurringRunDb,
  ended: Ended
) => {
  const workspace = definition.workspace_id;
  const paused = run.reason === 'owner_access';
  const readers = new Set([
    definition.owner_id,
    ...(definition.channel_code === null
      ? []
      : await db.releases.watchers(workspace, definition.channel_code))
  ]);
  const recipients = new Set<string>();
  for (const id of readers) {
    const user = await db.auth.getUser(id);
    if (
      user?.is_active &&
      canReadReleases(toAccess(user, await db.workspaces.listUserGrants(id, workspace)))
    ) {
      recipients.add(id);
    }
  }
  if (paused) {
    for (const grant of await db.workspaces.listMemberGrants(workspace)) {
      if (grant.capabilities.includes('members.manage')) recipients.add(grant.user_id);
    }
  }
  const name =
    definition.publication_id === null
      ? definition.name
      : ((await db.workspacePublications.getPublication(definition.publication_id))?.name ?? '');
  const params: NotificationParams =
    ended.status === 'failed'
      ? { type: 'recurring.failed', name, reason: ended.reason, paused }
      : {
          type: 'recurring.finished',
          name,
          outcome: ended.status,
          reason: run.reason,
          sent: run.sent ?? 0,
          held_back: run.held_back ?? 0
        };
  for (const user of recipients) {
    await tell(db, {
      workspace,
      user,
      kind: params.type,
      params,
      key: `recurring:${run.job_run_id}`,
      channel: definition.channel_code,
      release: run.release_id
    });
  }
};

/** Tells how a release ended, if a recurring definition made it. */
export const notifyReleaseRun = async (
  db: DatabaseAdapter,
  release: ReleaseSummary,
  { state }: PublicationData
) => {
  const run = await db.recurring.getRunByRelease(release.id);
  const definition = run && (await db.recurring.getDefinition(run.definition_id));
  if (!run || !definition) return;
  await notifyRun(
    db,
    definition,
    run,
    state === 'published' || state === 'partial'
      ? { status: state }
      : { status: 'failed', reason: 'delivery' }
  );
};

/** Tells those who may sign off a release of a recurring definition that it waits for them. */
export const notifyApprovers = async (
  db: DatabaseAdapter,
  workspace: string,
  release: Pick<
    ReleaseSummary,
    'id' | 'name' | 'channel_code' | 'created_by' | 'publication_revision'
  >,
  plan: PublicationData
) => {
  const role = plan.approval_role;
  if (role === null || (await db.recurring.getRunByRelease(release.id)) === null) return;
  const channel = await db.locales.getChannel(workspace, release.channel_code);
  const products = plan.product_ids.length;
  const params: NotificationParams = {
    type: 'release.approval',
    release: release.name,
    channel: channel?.label ?? release.channel_code,
    products
  };
  const members = new Set(
    (await db.workspaces.listMemberGrants(workspace))
      .filter(grant => grant.role_id === role)
      .map(grant => grant.user_id)
  );
  for (const user of members) {
    if (user === release.created_by || !(await mayApproveRelease(db, workspace, user, role))) {
      continue;
    }
    await tell(db, {
      workspace,
      user,
      kind: 'release.approval',
      params,
      key: `release.approval:${release.id}:${release.publication_revision}`,
      channel: release.channel_code,
      release: release.id
    });
  }
};
