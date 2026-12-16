/** A notification worded for its reader, to be sent outside the app. */
export type NotificationMessage = {
  recipient: { user_id: string; name: string; email: string | null };
  workspace_id: string;
  /** The reader's language */
  language: string;
  title: string;
  body: string;
  /** Opens it in the app; null when the server does not know its public address */
  url: string | null;
  /** The same for every attempt to deliver this notification on this channel */
  idempotency_key: string;
};

export type NotificationChannelContext<Config = unknown> = {
  config: Config;
  /** Aborted when the run must stop; pass it to requests */
  signal: AbortSignal;
};

/**
 * Delivers notifications somewhere else, such as a chat. It is offered to every user as soon as
 * the plugin is installed. A delivery that throws is retried. The members are methods so that
 * channels of different configs fit in one list.
 */
export type PluginNotificationChannel<Config = unknown> = {
  /** The code without the plugin prefix */
  code: string;
  label: string;
  deliver(message: NotificationMessage, context: NotificationChannelContext<Config>): Promise<void>;
};
