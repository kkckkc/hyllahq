import { randomUUID } from 'node:crypto';
import {
  type SignalAlertRule,
  type SignalAlertRuleInput,
  signalAlertsContract
} from '@hyllahq/api-types/signalAlertsContract';
import { authorizeSomewhere } from '@hyllahq/api-types/permissions';
import { implement, ORPCError } from '@orpc/server';
import type { DatabaseAdapter } from '../../db/database';
import type { AuthenticatedEvent } from '../../middleware/auth';
import { enforceAccess } from '../../utils/access';
import { createOrpcHandler } from '../../utils/orpcHandler';
import { found, requireWorkspace } from '../../utils/orpcHelpers';
import { toAccess } from '../workspace/access';
import type { SignalAlertRuleDb } from './db/signalAlertsDatabase';

type Context = { db: DatabaseAdapter; event: AuthenticatedEvent };

const base = implement(signalAlertsContract).$context<Context>().use(enforceAccess);

const toApi = (rule: SignalAlertRuleDb): SignalAlertRule => ({
  id: rule.id,
  channel: rule.channel_code,
  kind: rule.kind,
  locale: rule.locale,
  condition: rule.condition,
  user_ids: rule.user_ids,
  enabled: rule.enabled,
  created_at: rule.created_at.toISOString()
});

const badRequest = (message: string) => new ORPCError('BAD_REQUEST', { message });

/** The people of the workspace who can read records, so can be told about them. */
const recipientsOf = async (db: DatabaseAdapter, workspace: string) => {
  const ids = new Set(
    (await db.workspaces.listMemberGrants(workspace)).map(grant => grant.user_id)
  );
  const recipients = [];
  for (const user of await db.auth.listUsers()) {
    if (!ids.has(user.id) || user.kind !== 'person' || !user.is_active) continue;
    const access = toAccess(user, await db.workspaces.listUserGrants(user.id, workspace));
    if (authorizeSomewhere(access, 'data.view')) {
      recipients.push({ id: user.id, display_name: user.display_name, email: user.email });
    }
  }
  return recipients.sort((a, b) => a.display_name.localeCompare(b.display_name));
};

/** Refuses a market and users that the rule cannot be about. */
const check = async (
  db: DatabaseAdapter,
  workspace: string,
  channel: string,
  rule: SignalAlertRuleInput
) => {
  found(await db.locales.getChannel(workspace, channel), 'Channel not found');
  if (
    rule.locale !== null &&
    !(await db.locales.listLocales(workspace)).some(locale => locale.code === rule.locale)
  ) {
    throw badRequest(`Locale ${rule.locale} was not found`);
  }
  const people = new Set((await recipientsOf(db, workspace)).map(person => person.id));
  const unknown = rule.user_ids.find(id => !people.has(id));
  if (unknown !== undefined) throw badRequest(`User ${unknown} cannot be told in this workspace`);
};

const router = base.router({
  signalAlerts: {
    list: base.signalAlerts.list.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      return (await context.db.signalAlerts.listAlertRules(input.workspace, input.channel)).map(
        toApi
      );
    }),

    recipients: base.signalAlerts.recipients.handler(async ({ input, context }) => {
      await requireWorkspace(context.db, input.workspace);
      found(
        await context.db.locales.getChannel(input.workspace, input.channel),
        'Channel not found'
      );
      return recipientsOf(context.db, input.workspace);
    }),

    create: base.signalAlerts.create.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      await check(db, input.workspace, input.channel, input.rule);
      const now = new Date();
      const rule: SignalAlertRuleDb = {
        id: randomUUID(),
        workspace_id: input.workspace,
        channel_code: input.channel,
        kind: input.rule.kind,
        locale: input.rule.locale,
        condition: input.rule.condition,
        user_ids: [...new Set(input.rule.user_ids)],
        enabled: input.rule.enabled,
        created_at: now,
        updated_at: now
      };
      await db.signalAlerts.createAlertRule(rule);
      return toApi(rule);
    }),

    update: base.signalAlerts.update.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      const current = found(
        await db.signalAlerts.getAlertRule(input.workspace, input.channel, input.id),
        'Alert not found'
      );
      if (input.rule.kind !== current.kind)
        throw badRequest('The signal of an alert cannot change');
      await check(db, input.workspace, input.channel, input.rule);
      const rule: SignalAlertRuleDb = {
        ...current,
        locale: input.rule.locale,
        condition: input.rule.condition,
        user_ids: [...new Set(input.rule.user_ids)],
        enabled: input.rule.enabled,
        updated_at: new Date()
      };
      await db.signalAlerts.updateAlertRule(rule);
      return toApi(rule);
    }),

    delete: base.signalAlerts.delete.handler(async ({ input, context }) => {
      const { db } = context;
      await requireWorkspace(db, input.workspace);
      found(
        await db.signalAlerts.getAlertRule(input.workspace, input.channel, input.id),
        'Alert not found'
      );
      await db.signalAlerts.deleteAlertRule(input.workspace, input.channel, input.id);
      return { success: true as const };
    })
  }
});

export const createSignalAlertsHandler = (db: DatabaseAdapter) =>
  createOrpcHandler(router, event => ({ db, event: event as AuthenticatedEvent }));
