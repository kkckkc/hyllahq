import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import { alertAdministrators, isAlert } from '../notifications/securityAlert';
import type { SecurityEventCreateDb } from './db/authDatabase';

const logger = createLogger('security');

type SecurityEventInput = Omit<SecurityEventCreateDb, 'id' | 'occurred_at'> & {
  /** The one workspace it concerns. Left out, it concerns those the user is a member of. */
  workspaceId?: string;
  /** The name of the API token an alert is about */
  tokenName?: string;
};

export const recordSecurityEvent = async (db: DatabaseAdapter, input: SecurityEventInput) => {
  const { workspaceId, tokenName, ...event } = input;
  const id = randomUUID();
  await db.core.transaction(async tx => {
    await tx.auth.createSecurityEvent({ ...event, id, occurred_at: new Date() });
    const workspaces = await tx.auth.linkSecurityEvent(id, {
      workspaceId,
      userId: event.user_id
    });
    const { type } = event;
    if (!isAlert(type)) return;
    for (const workspace of workspaces) {
      await alertAdministrators(tx, workspace, {
        eventId: id,
        event: type,
        user: event.username,
        ip: event.client_ip,
        token: tokenName ?? null
      });
    }
  });

  if (
    input.type === 'login_locked' ||
    input.type === 'refresh_token_reused' ||
    input.type === 'api_token_new_location'
  ) {
    logger.warn(input.type, {
      user_id: input.user_id,
      client_ip: input.client_ip
    });
  }
};
