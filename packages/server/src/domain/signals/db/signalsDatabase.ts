import type { SignalKind } from '@hyllahq/api-types/signalsContract';

/** How a record did in a channel on a day, as reported by the channel or a connector. */
export type ChannelSignalDb = {
  workspace_id: string;
  entity_id: string;
  channel_code: string;
  /** `''` when it is about the whole channel. */
  locale: string;
  kind: SignalKind;
  /** YYYY-MM-DD */
  date: string;
  /** Null for listing_status, which is in value_text. */
  value_number: number | null;
  value_text: string | null;
  received_at: Date;
};

export type SignalFilter = {
  channelCode?: string | undefined;
  locale?: string | undefined;
  /** Limits to signals at these locales and those about the whole channel. */
  locales?: readonly string[] | undefined;
  kind?: SignalKind | undefined;
  /** Both ends are included. */
  from?: string | undefined;
  to?: string | undefined;
};

export type SignalsDatabase = {
  /**
   * Stores the signals, replacing those with the same record, channel, locale, kind and date; the
   * last of two such in the list wins. Opens no transaction.
   */
  upsertSignals(signals: ChannelSignalDb[]): Promise<void>;
  /** The signals of a record, newest date first, and how many match the filter. */
  listSignals(
    workspaceId: string,
    entityId: string,
    filter: SignalFilter,
    page: { limit: number; offset: number }
  ): Promise<{ items: ChannelSignalDb[]; total: number }>;
  /**
   * The signals of these records from the date on (YYYY-MM-DD), oldest date first within each
   * record, channel, locale and kind. Not paged: the period bounds it.
   */
  summarizeSignals(
    workspaceId: string,
    entityIds: readonly string[],
    filter: Pick<SignalFilter, 'locales' | 'from'>
  ): Promise<ChannelSignalDb[]>;
  /**
   * Moves the signals of a record to another; where both have one for the same channel, locale,
   * kind and date, that of the other is kept and the moved one is left behind.
   */
  moveSignals(workspaceId: string, fromEntityId: string, toEntityId: string): Promise<void>;
  /** Deletes signals about days before the date (YYYY-MM-DD); returns how many there were. */
  deleteSignalsBefore(date: string): Promise<number>;
};
