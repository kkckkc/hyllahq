/** The products that meet the conditions of a channel, as they are stored; see `reconcileChannel`. */
export type ChannelsDatabase = {
  /** The workspaces with a channel that has conditions. */
  listNarrowedWorkspaceIds(): Promise<string[]>;
  listProducts(workspaceId: string, channel: string): Promise<string[]>;
  /** Run in a transaction. */
  addProducts(workspaceId: string, channel: string, ids: readonly string[]): Promise<void>;
  /** Run in a transaction. */
  removeProducts(workspaceId: string, channel: string, ids: readonly string[]): Promise<void>;
  /**
   * Those of the records that the conditions of the channel keep from being sent: the ones of a
   * product, or that are one, of a type with conditions, which is not among those that meet them.
   * Whether they are in the catalog of the channel is left out of it.
   */
  leftOut(workspaceId: string, channel: string, ids: readonly string[]): Promise<string[]>;
};
