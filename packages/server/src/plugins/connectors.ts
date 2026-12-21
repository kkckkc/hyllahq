import type { RecordMatch } from '@hyllahq/api-types/recordsContract';

/** A value of a record. The locale, catalog and channel are `*` when the value is not scoped by them. */
export type ConnectorValue = {
  /** The code of the attribute */
  attribute: string;
  locale?: string;
  catalog?: string;
  channel?: string;
  /** Null removes the value the connector wrote earlier */
  value: unknown;
};

/** A record as a connector is sent it, with the values it shows. */
export type ConnectorRecord = {
  id: string;
  status: string;
  identifiers: { system: string; id: string }[];
  values: ConnectorValue[];
};

/** A record a connector read from outside; it must already exist. */
export type PulledRecord = { match: RecordMatch; values: ConnectorValue[] };

export type PulledPage = {
  records: PulledRecord[];
  /** Given to the next call, also after a restart, so it must be JSON */
  cursor: unknown;
  done: boolean;
};

/** What a connector says about one record it was sent. */
export type PushRecordResult = {
  id: string;
  /** `error` is a refusal that sending again would not change; the run goes on without the record */
  status: 'ok' | 'error';
  message?: string;
};

/** The answer of a push that reports on its records; a push that returns nothing accepted all. */
export type PushOutcome = { results: PushRecordResult[] };

export type ConnectorContext<Config = unknown> = {
  config: Config;
  workspaceId: string;
  /** Aborted when the run must stop; pass it to requests */
  signal: AbortSignal;
};

/**
 * Moves records between a workspace and another system. A run is a job, so a connector is called
 * again for the same records after a failure. Keep pages small: each is written in one
 * transaction. The members are methods so that connectors of different configs fit in one list.
 */
export type PluginConnector<Config = unknown> = {
  /** The code without the plugin prefix */
  code: string;
  label: string;
  /** Sends records to the other system */
  push?(
    records: ConnectorRecord[],
    context: ConnectorContext<Config>
  ): Promise<PushOutcome> | Promise<void>;
  /** Reads changes from the other system; the values are written as source `import:<plugin>.<code>` */
  pull?(cursor: unknown, context: ConnectorContext<Config>): Promise<PulledPage>;
};
