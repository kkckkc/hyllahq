import { addDays, dateOf } from '@hyllahq/api-types/assetRights';
import { ASSET_EXPIRY_WARNING_DAYS } from '@hyllahq/api-types/assetsContract';
import {
  HOME_PROPOSALS_COUNTED,
  homeContract,
  type HomeActivityKind
} from '@hyllahq/api-types/homeContract';
import { scopeOf } from '@hyllahq/api-types/permissions';
import { implement } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import { type AuthenticatedEvent, auditSourceOf, tokenIdOf } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { requireWorkspace } from '../../utils/orpcHelpers';
import type { AiProposalDb } from '../ai/db/aiDatabase';
import { visibleRequests } from '../changeRequests/changeRequestsOrpc';
import { readableConflicts } from '../conflicts/conflictsOrpc';
import { readEvents } from '../events/eventFeed';
import { kindOf } from '../transfers/transfersOrpc';
import { readTitles } from '../variants/variantTree';
import { valueReachesOf, visibleTo } from '../workspace/recordAccess';
import { groupActivity } from './homeActivity';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(homeContract).$context<Context>().use(enforceAccess);

const accessOf = (context: Context) => context.event.context.access!;

/** The change sets read for recent activity, the newest ones of the workspace. */
const ACTIVITY_WINDOW = 300;

/** The records in reach: every one, or those in some catalogs and their variants. */
const reachFilter = (context: Context) => {
  const reach = scopeOf(accessOf(context), 'data.view');
  return reach === 'all' ? {} : { in_catalogs: reach };
};

/** AI proposals still open that the caller can read, up to the most the home page counts. */
const countProposals = async (context: Context, workspace: string) => {
  let count = 0;
  let before: { created_at: Date; id: string } | undefined;
  const limit = 200;
  while (count < HOME_PROPOSALS_COUNTED) {
    const rows: AiProposalDb[] = await context.db.ai.listProposals(workspace, {
      status: 'proposed',
      before,
      limit
    });
    const reaches = await valueReachesOf(
      context.db,
      accessOf(context),
      workspace,
      rows.map(row => row.entity_id)
    );
    count += rows.filter(row => reaches(row.entity_id)(row.attribute_id, row.locale)).length;
    if (rows.length < limit) break;
    const last = rows.at(-1)!;
    before = { created_at: last.created_at, id: last.id };
  }
  return Math.min(count, HOME_PROPOSALS_COUNTED);
};

/** AI classifications still open of records the caller can see, up to the most counted. */
const countClassifications = async (context: Context, workspace: string) => {
  let count = 0;
  let before: { created_at: Date; id: string } | undefined;
  const limit = 200;
  while (count < HOME_PROPOSALS_COUNTED) {
    const rows = await context.db.ai.listClassifications(workspace, {
      status: 'proposed',
      before,
      limit
    });
    const entities = await context.db.entities.getEntities(workspace, [
      ...new Set(rows.map(row => row.entity_id))
    ]);
    const visible = new Set(
      (await visibleTo(context.db, accessOf(context), entities)).map(entity => entity.id)
    );
    count += rows.filter(row => visible.has(row.entity_id)).length;
    if (rows.length < limit) break;
    const last = rows.at(-1)!;
    before = { created_at: last.created_at, id: last.id };
  }
  return Math.min(count, HOME_PROPOSALS_COUNTED);
};

const channelValidity = async (context: Context, workspace: string) =>
  context.db.completeness.channelValidity(
    workspace,
    await context.db.locales.listChannels(workspace),
    reachFilter(context)
  );

const router = base.router({
  home: {
    attention: base.home.attention.handler(async ({ input, context }) => {
      const { workspace } = input;
      const { db } = context;
      await requireWorkspace(db, workspace);
      const actor = {
        workspaceId: workspace,
        userId: context.event.context.user.id,
        token: tokenIdOf(context.event),
        source: auditSourceOf(context.event),
        access: accessOf(context)
      };
      const today = dateOf(new Date());
      const [requests, proposals, classifications, tags, conflicts, channels, expiring] =
        await Promise.all([
          visibleRequests(db, actor, { status: 'pending' }, true),
          countProposals(context, workspace),
          countClassifications(context, workspace),
          db.ai.countOpenTagProposals(workspace),
          db.conflicts
            .listConflicts(workspace, { status: 'open' })
            .then(open => readableConflicts(context, workspace, open)),
          channelValidity(context, workspace),
          db.assets.listAssets({
            workspaceId: workspace,
            rights: {
              filter: 'expiring',
              today,
              warnUntil: addDays(today, ASSET_EXPIRY_WARNING_DAYS)
            },
            sort: 'recent',
            limit: 1,
            offset: 0
          })
        ]);
      return {
        change_requests: requests.length,
        ai_proposals: proposals,
        ai_classifications: classifications,
        ai_tags: Math.min(tags, HOME_PROPOSALS_COUNTED),
        conflicts: conflicts.length,
        rejected_records: channels.reduce((sum, channel) => sum + channel.rejected, 0),
        licences_expiring: expiring.total
      };
    }),

    channels: base.home.channels.handler(async ({ input, context }) => {
      const { workspace } = input;
      await requireWorkspace(context.db, workspace);
      const [validity, deliveries] = await Promise.all([
        channelValidity(context, workspace),
        context.db.deliveries.latestRunByChannel(workspace)
      ]);
      const latest = new Map(deliveries.map(delivery => [delivery.channel_code, delivery]));
      return validity.map(row => {
        const delivery = latest.get(row.channel);
        return {
          ...row,
          last_delivery:
            delivery === undefined
              ? null
              : {
                  target: delivery.target_name,
                  status: delivery.run.status,
                  records: delivery.run.records,
                  finished_at: delivery.run.finished_at!.toISOString()
                }
        };
      });
    }),

    activity: base.home.activity.handler(async ({ input, context }) => {
      const { workspace, limit } = input;
      const { db } = context;
      await requireWorkspace(db, workspace);
      const head = await db.events.headSequence(workspace);
      const page = await readEvents(db, {
        workspace,
        access: accessOf(context),
        after: Math.max(0, head - ACTIVITY_WINDOW),
        limit: ACTIVITY_WINDOW
      });

      const jobIds = [...new Set(page.events.flatMap(event => event.job ?? []))];
      const jobKinds = new Map<string, HomeActivityKind>();
      for (const id of jobIds) {
        const run = await db.jobs.getRun(id);
        const kind = run ? kindOf(run) : null;
        jobKinds.set(id, kind === 'import' || kind === 'bulk' ? kind : 'job');
      }
      const groups = groupActivity(page.events, jobKinds, limit);

      const recordIds = [
        ...new Set(
          groups.flatMap(group => (group.subject.kind === 'record' ? group.subject.id : []))
        )
      ];
      const reaches = await valueReachesOf(db, accessOf(context), workspace, recordIds);
      const [titles, entities] = await Promise.all([
        readTitles(db, workspace, recordIds, reaches),
        Promise.all(recordIds.map(id => db.entities.getEntity(workspace, id)))
      ]);
      const typeOf = new Map(
        entities.flatMap(entity => (entity ? [[entity.id, entity.entity_type_id] as const] : []))
      );
      const names = new Map<string, string>();
      for (const group of groups) {
        if (group.actor !== null && !names.has(group.actor)) {
          names.set(group.actor, (await db.auth.getUser(group.actor))?.display_name ?? group.actor);
        }
        if (group.actor === null && group.token !== null && !names.has(group.token)) {
          names.set(group.token, (await db.apiTokens.getToken(group.token))?.name ?? group.token);
        }
      }

      return groups.map(group => {
        const isRecord = group.subject.kind === 'record';
        const who = group.actor ?? group.token;
        return {
          id: group.id,
          kind: group.kind,
          type: group.type,
          occurred_at: group.occurred_at,
          actor: who === null ? null : (names.get(who) ?? who),
          records: group.records.length,
          subject: {
            ...group.subject,
            label: isRecord
              ? (titles.get(group.subject.id) ?? group.subject.label)
              : group.subject.label,
            entity_type_id: isRecord ? (typeOf.get(group.subject.id) ?? null) : null
          },
          job: group.job
        };
      });
    })
  }
});

export const createHomeHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({
    db,
    event: event as AuthenticatedEvent
  }));
