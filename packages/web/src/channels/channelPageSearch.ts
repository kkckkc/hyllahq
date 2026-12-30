import { type ChannelIssuesSearch, channelIssuesSearch } from './channelIssueQueries';

export const CHANNEL_TABS = ['overview', 'products', 'targets'] as const;
export type ChannelTab = (typeof CHANNEL_TABS)[number];

/** What the address of a channel's page says: which tab, and what of the validation report. */
export type ChannelPageSearch = ChannelIssuesSearch & {
  /** The overview is left out */
  tab?: Exclude<ChannelTab, 'overview'>;
};

export const channelPageSearch = (search: Record<string, unknown>): ChannelPageSearch => {
  const { tab } = search;
  return {
    ...channelIssuesSearch(search),
    ...(tab === 'products' || tab === 'targets' ? { tab } : {})
  };
};

/** What the page of a channel is remembered by, for the way back to it. */
export const channelPageKey = (workspace: string, channel: string) =>
  `${workspace}/channels/${channel}`;
