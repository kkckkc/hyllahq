export type ChannelPassportDb = {
  channel_code: string;
  /** Whether the passport of each record can be read without signing in. */
  public: boolean;
  /** The attribute holding the GTIN of the record's Digital Link; null when there is none. */
  gtin_attribute: string | null;
  batch_attribute: string | null;
  serial_attribute: string | null;
  /** Where the Digital Link resolves to, with placeholders; null for the passport page. */
  target_template: string | null;
  /** Whether every active serial item of a record has a passport of its own. */
  serial_items: boolean;
};

/** Which channels publish a digital product passport. Errors are DatabaseErrors: `foreign` for an unknown channel. */
export type PassportDatabase = {
  /** The passport settings of a channel; null when it is not a passport channel. */
  getPassport(workspaceId: string, channelCode: string): Promise<ChannelPassportDb | null>;
  listPassports(workspaceId: string): Promise<ChannelPassportDb[]>;
  /** Makes the channel a passport channel, or changes its settings. */
  setPassport(workspaceId: string, passport: ChannelPassportDb): Promise<void>;
  /** Stops the channel publishing a passport. False when it did not. */
  removePassport(workspaceId: string, channelCode: string): Promise<boolean>;
};
