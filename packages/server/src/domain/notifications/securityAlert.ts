import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { english } from '../../i18n/translator';
import type { SecurityEventType } from '../auth/db/authDatabase';
import { type NotificationParams, notificationText } from './notificationParams';
import { notify } from './notify';

/** The security events administrators are told about; the others are only logged. */
export const ALERT_TYPES = [
  'login_locked',
  'refresh_token_reused',
  'api_token_new_location'
] as const satisfies readonly SecurityEventType[];

export type AlertType = (typeof ALERT_TYPES)[number];

export const isAlert = (type: SecurityEventType): type is AlertType =>
  (ALERT_TYPES as readonly SecurityEventType[]).includes(type);

export const alertAdministrators = async (
  db: DatabaseAdapter,
  workspaceId: string,
  alert: {
    eventId: string;
    event: AlertType;
    user: string;
    ip: string | null;
    token: string | null;
  }
) => {
  const administrators = new Set(
    (await db.workspaces.listMemberGrants(workspaceId))
      .filter(grant => grant.capabilities.includes('members.manage'))
      .map(grant => grant.user_id)
  );
  const { eventId, ...about } = alert;
  const params: NotificationParams = { type: 'security.alert', ...about };
  for (const userId of administrators) {
    await notify(db, {
      id: randomUUID(),
      workspace_id: workspaceId,
      user_id: userId,
      kind: 'security.alert',
      asset_id: null,
      change_request_id: null,
      view_id: null,
      job_run_id: null,
      ...notificationText(params, english),
      params,
      dedupe_key: `security:${eventId}`,
      read_at: null,
      created_at: new Date()
    });
  }
};
