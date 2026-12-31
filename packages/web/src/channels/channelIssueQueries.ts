import {
  type ChannelIssuesFilter,
  readinessIssueCodeSchema,
  readinessSeveritySchema
} from '@hyllahq/api-types/readinessContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';
import { PAGE } from './Pagination';

/** What the address of a channel's page says of its validation report. */
export type ChannelIssuesSearch = {
  severity?: ChannelIssuesFilter['severity'];
  /** The kind of issue */
  issue?: ChannelIssuesFilter['code'];
  locale?: string | undefined;
  /** The attribute the issues are about, by its id */
  attribute?: string | undefined;
  /** One line for each record; left out, one for each issue */
  view?: 'records' | undefined;
  /** From 1, which is left out */
  page?: number | undefined;
  /** The export job shown */
  export?: string | undefined;
};

/** Reads the address, without what it cannot say. */
export const channelIssuesSearch = (search: Record<string, unknown>): ChannelIssuesSearch => {
  const severity = readinessSeveritySchema.safeParse(search['severity']).data;
  const issue = readinessIssueCodeSchema.safeParse(search['issue']).data;
  const page = Number(search['page']);
  const text = (name: string) => {
    const value = search[name];
    return typeof value === 'string' && value !== '' ? value : undefined;
  };
  const locale = text('locale');
  const attribute = text('attribute');
  const run = text('export');
  return {
    ...(severity && { severity }),
    ...(issue && { issue }),
    ...(locale && { locale }),
    ...(attribute && { attribute }),
    ...(search['view'] === 'records' && { view: 'records' as const }),
    ...(Number.isInteger(page) && page > 1 && { page }),
    ...(run && { export: run })
  };
};

/** What is asked of the issues, for the list and an export of it. */
export const issuesFilter = ({
  severity,
  issue,
  locale,
  attribute
}: ChannelIssuesSearch): ChannelIssuesFilter => ({
  ...(severity && { severity }),
  ...(issue && { code: issue }),
  ...(locale && { locale }),
  ...(attribute && { attribute_id: attribute })
});

const PENDING_POLL_MS = 10_000;

export const channelIssuesQuery = (
  workspace: string,
  channel: string,
  search: ChannelIssuesSearch
) => {
  const filter = issuesFilter(search);
  const offset = ((search.page ?? 1) - 1) * PAGE;
  return queryOptions({
    queryKey: ['channelIssues', workspace, channel, filter, offset],
    queryFn: () => api.channelIssues.list({ workspace, channel, ...filter, limit: PAGE, offset }),
    placeholderData: keepPreviousData,
    // Fixed elsewhere, such as on the record a link here leads to
    staleTime: 0,
    refetchInterval: query => ((query.state.data?.pending ?? 0) > 0 ? PENDING_POLL_MS : false)
  });
};

/** The same issues, one for all the records that have it. */
export const channelIssueGroupsQuery = (
  workspace: string,
  channel: string,
  search: ChannelIssuesSearch
) => {
  const filter = issuesFilter(search);
  const offset = ((search.page ?? 1) - 1) * PAGE;
  return queryOptions({
    queryKey: ['channelIssues', workspace, channel, 'groups', filter, offset],
    queryFn: () => api.channelIssues.groups({ workspace, channel, ...filter, limit: PAGE, offset }),
    placeholderData: keepPreviousData,
    staleTime: 0
  });
};

const EXPORT_POLL_MS = 2_000;

export const channelIssuesExportQuery = (workspace: string, channel: string, id: string) =>
  queryOptions({
    queryKey: ['channelIssuesExport', workspace, channel, id],
    queryFn: () => api.channelIssues.exports.get({ workspace, channel, id }),
    refetchInterval: query => {
      const status = query.state.data?.status;
      return status === 'queued' || status === 'running' ? EXPORT_POLL_MS : false;
    }
  });
