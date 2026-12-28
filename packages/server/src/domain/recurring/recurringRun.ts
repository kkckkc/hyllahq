import type { RecurringRun } from '@hyllahq/api-types/recurringContract';
import type { RecurringRunDb } from './db/recurringDatabase';

export const toRecurringRun = (run: RecurringRunDb): RecurringRun => ({
  id: run.id,
  status: run.outcome,
  reason: run.reason,
  version: run.version_number,
  matched: run.matched,
  sent: run.sent,
  created_at: run.created_at.toISOString()
});
