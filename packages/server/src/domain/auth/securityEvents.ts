import { randomUUID } from 'node:crypto';
import type { DatabaseAdapter } from '../../db/database';
import { createLogger } from '../../utils/logger';
import type { SecurityEventCreateDb } from './db/authDatabase';

const logger = createLogger('security');

type SecurityEventInput = Omit<SecurityEventCreateDb, 'id' | 'occurred_at'>;

export const recordSecurityEvent = async (db: DatabaseAdapter, input: SecurityEventInput) => {
  await db.auth.createSecurityEvent({
    ...input,
    id: randomUUID(),
    occurred_at: new Date()
  });

  if (input.type === 'login_locked' || input.type === 'refresh_token_reused') {
    logger.warn(input.type, {
      user_id: input.user_id,
      client_ip: input.client_ip
    });
  }
};
