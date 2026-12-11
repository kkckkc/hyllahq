import type { EventTopic } from '@hyllahq/api-types/eventsContract';

export type WebhookStatus = 'active' | 'paused' | 'failing';

export type WebhookDb = {
  id: string;
  workspace_id: string;
  /** The owner, whose access the webhook shares. */
  user_id: string;
  name: string;
  url: string;
  secret: string;
  topics: EventTopic[];
  /** Limits, as for API tokens; empty for none. */
  catalogs: string[];
  locales: string[];
  attribute_groups: string[];
  status: WebhookStatus;
  status_reason: string | null;
  /** The last change set delivered. */
  position: number;
  /** Failed attempts since the last delivery. */
  failure_count: number;
  /** When the current run of failures started. */
  failing_since: Date | null;
  /** When the dispatcher looks at the webhook next. */
  next_attempt_at: Date;
  last_delivery_at: Date | null;
  last_error: string | null;
  created_at: Date;
  updated_at: Date;
};

/** What a delivery under a lease changes. */
export type WebhookOutcome = Pick<
  WebhookDb,
  | 'status'
  | 'status_reason'
  | 'position'
  | 'failure_count'
  | 'failing_since'
  | 'next_attempt_at'
  | 'last_delivery_at'
  | 'last_error'
>;

export type WebhookDeliveryDb = {
  id: string;
  webhook_id: string;
  kind: 'events' | 'ping';
  first_sequence: number | null;
  last_sequence: number | null;
  event_count: number;
  attempt: number;
  status_code: number | null;
  error: string | null;
  succeeded: boolean;
  duration_ms: number;
  created_at: Date;
};

export type WebhookClaim = {
  leaseToken: string;
  now: Date;
  leaseExpiresAt: Date;
  limit: number;
};

export type WebhooksDatabase = {
  /** Of the workspace, or of one owner in it, by name. */
  listWebhooks(workspaceId: string, userId?: string): Promise<WebhookDb[]>;
  getWebhook(workspaceId: string, id: string): Promise<WebhookDb | null>;
  createWebhook(webhook: WebhookDb): Promise<void>;
  /**
   * Saves everything but the lease, and releases the lease, so that a delivery in flight cannot
   * overwrite the change when it settles.
   */
  updateWebhook(webhook: WebhookDb): Promise<boolean>;
  deleteWebhook(workspaceId: string, id: string): Promise<boolean>;
  /**
   * Leases active webhooks that are due and not leased by another dispatcher, across workspaces.
   * A lease that expired is taken over.
   */
  claimDue(claim: WebhookClaim): Promise<WebhookDb[]>;
  /** Saves the outcome and releases the lease; false, and nothing saved, when it was lost. */
  settle(id: string, leaseToken: string, outcome: WebhookOutcome): Promise<boolean>;
  insertDelivery(delivery: WebhookDeliveryDb): Promise<void>;
  /** Newest first. */
  listDeliveries(webhookId: string, limit: number): Promise<WebhookDeliveryDb[]>;
  deleteDeliveriesBefore(before: Date): Promise<number>;
};
