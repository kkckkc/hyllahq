import {
  SIGNAL_SUMMARY_DEFAULT_DAYS,
  type SignalKind,
  type SignalSeries
} from '@hyllahq/api-types/signalsContract';
import { keepPreviousData, queryOptions } from '@tanstack/react-query';
import { api } from '../lib/apiClient';

const HISTORY_PAGE_SIZE = 1000;

/** How the record, and the variants below it, do in channels. */
export const signalSummaryQuery = (
  workspace: string,
  entityId: string,
  days = SIGNAL_SUMMARY_DEFAULT_DAYS
) =>
  queryOptions({
    queryKey: ['signals', workspace, 'summary', entityId, days],
    queryFn: () => api.signals.summary({ workspace, id: entityId, days })
  });

/**
 * One kind of signal for a record in a channel and locale, oldest first, with the period it was
 * asked for. The previous period stays until the next has loaded. Both dates are included.
 */
export const signalHistoryQuery = (
  workspace: string,
  {
    entityId,
    channel,
    locale,
    kind,
    from,
    to
  }: {
    entityId: string;
    channel: string;
    locale: string;
    kind: SignalKind;
    from: string;
    to: string;
  }
) =>
  queryOptions({
    queryKey: ['signals', workspace, 'history', entityId, channel, locale, kind, from, to],
    queryFn: async () => {
      const points: SignalSeries['series'] = [];
      let total: number;
      do {
        const page = await api.signals.list({
          workspace,
          id: entityId,
          channel,
          locale,
          kind,
          from,
          to,
          limit: HISTORY_PAGE_SIZE,
          offset: points.length
        });
        total = page.items.length === 0 ? 0 : page.total;
        points.push(...page.items.map(({ date, value }) => ({ date, value })));
      } while (points.length < total);
      return { from, to, points: points.reverse() };
    },
    placeholderData: keepPreviousData
  });
