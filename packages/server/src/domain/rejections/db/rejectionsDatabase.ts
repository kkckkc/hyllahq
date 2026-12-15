/** What a channel refused of a record, as reported by the channel or a connector. */
export type ChannelRejectionDb = {
  id: string;
  workspace_id: string;
  channel_code: string;
  entity_id: string;
  /** `''` when it is not about one locale. */
  locale: string;
  /** The channel's name of the field it is about; null for the whole record. */
  field: string | null;
  code: string | null;
  reason: string;
  created_at: Date;
};

/** No method opens a transaction. */
export type RejectionsDatabase = {
  createRejections(rejections: ChannelRejectionDb[]): Promise<void>;
  /** The rejections of the records, oldest first; of one channel when it is given. */
  listRejections(
    workspaceId: string,
    entityIds: readonly string[],
    channelCode?: string
  ): Promise<ChannelRejectionDb[]>;
  /** Deletes the channel's rejections of the records; returns how many there were. */
  clearRejections(
    workspaceId: string,
    channelCode: string,
    entityIds: readonly string[]
  ): Promise<number>;
  deleteRejection(workspaceId: string, id: string): Promise<boolean>;
};
