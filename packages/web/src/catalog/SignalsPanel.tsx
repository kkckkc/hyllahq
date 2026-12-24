import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import {
  type ListingStatus,
  SIGNAL_SUMMARY_DEFAULT_DAYS,
  type SignalSeries
} from '@hyllahq/api-types/signalsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { SignalChartDialog } from './SignalChartDialog';
import {
  formatChange,
  formatSignal,
  kindLabel,
  signalChange,
  statusLabel,
  trendLabel
} from './signalFormat';
import styles from './SignalsPanel.module.css';
import { signalSummaryQuery } from './signalsQueries';
import { Sparkline } from './Sparkline';
import { variantLabel } from './variantTree';

const DAYS = SIGNAL_SUMMARY_DEFAULT_DAYS;

const Change = ({ series }: { series: SignalSeries }) => {
  const { kind, latest, previous } = series;
  if (kind === 'listing_status') {
    return previous !== null && previous.value !== latest.value ? (
      <span className={styles.muted}>
        {t('signals.changedFrom', { status: statusLabel(previous.value as ListingStatus) })}
      </span>
    ) : (
      <span className={styles.muted}>{previous === null ? t('signals.firstReport') : '–'}</span>
    );
  }
  const change = signalChange(kind, latest.value, previous?.value ?? null);
  if (change === null) return <span className={styles.muted}>{t('signals.firstReport')}</span>;
  if (change.better === null) return <span className={styles.muted}>{t('signals.noChange')}</span>;
  return (
    <span
      className={change.better ? styles.better : styles.worse}
      title={change.better ? t('signals.better') : t('signals.worse')}
    >
      {formatChange(kind, change.delta)}
    </span>
  );
};

/** The trend in small, which opens the chart. A listing status has no line, so it says so in text. */
const Trend = ({
  series,
  place,
  onOpen
}: {
  series: SignalSeries;
  place: string;
  onOpen: () => void;
}) => {
  const trend = trendLabel(series.kind, series.series);
  return (
    <Button
      className={styles.trend}
      variant="ghost"
      tone="neutral"
      size="sm"
      aria-haspopup="dialog"
      aria-label={t('signals.showChartOf', { place, trend })}
      title={t('signals.showChart')}
      onClick={onOpen}
    >
      {series.kind === 'listing_status' ? (
        t('signals.showChart')
      ) : (
        <Sparkline values={series.series.map(point => point.value as number)} label={trend} />
      )}
    </Button>
  );
};

/** What the channels report about a record, and the variants below it, with how it developed. */
export const SignalsPanel = ({
  entityId,
  treeItems,
  attributes,
  channels
}: {
  entityId: string;
  /** The record's tree, to name the variants; empty for a record without any */
  treeItems: readonly EntityTreeItem[];
  attributes: readonly Attribute[];
  channels: readonly Channel[];
}) => {
  const workspace = useWorkspaceId();
  const summary = useQuery(signalSummaryQuery(workspace, entityId, DAYS));
  const [opened, setOpened] = useState<SignalSeries | null>(null);
  if (summary.isError) return <p className={styles.error}>{errorMessage(summary.error)}</p>;
  if (summary.data === undefined) return null;
  const items = summary.data.items;
  if (items.length === 0)
    return <p className={styles.empty}>{t('signals.empty', { days: DAYS })}</p>;

  const channelLabel = (code: string) =>
    channels.find(channel => channel.code === code)?.label ?? code;
  const recordLabel = (id: string) => {
    const item = treeItems.find(candidate => candidate.id === id);
    return id === entityId || item === undefined
      ? t('signals.record')
      : variantLabel(item, treeItems, attributes);
  };
  const localeLabel = (locale: string) => (locale === '' ? t('signals.wholeChannel') : locale);
  const withVariants = new Set(items.map(item => item.entity_id)).size > 1;
  /** Which row a chart belongs to, beside its kind. */
  const placeLabel = (series: SignalSeries) =>
    [
      ...(withVariants ? [recordLabel(series.entity_id)] : []),
      channelLabel(series.channel),
      localeLabel(series.locale)
    ].join(' · ');

  return (
    <div className={styles.panel}>
      <p className={styles.intro}>{t('signals.intro', { days: DAYS })}</p>
      <Table>
        <TableHeader>
          <TableRow>
            {withVariants && <TableHead>{t('signals.record')}</TableHead>}
            <TableHead>{t('signals.channel')}</TableHead>
            <TableHead>{t('signals.locale')}</TableHead>
            <TableHead>{t('signals.kind')}</TableHead>
            <TableHead>{t('signals.latest')}</TableHead>
            <TableHead>{t('signals.change')}</TableHead>
            <TableHead>{t('signals.trend')}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map(series => (
            <TableRow
              key={[series.entity_id, series.channel, series.locale, series.kind].join('|')}
            >
              {withVariants && <TableCell>{recordLabel(series.entity_id)}</TableCell>}
              <TableCell>{channelLabel(series.channel)}</TableCell>
              <TableCell>{localeLabel(series.locale)}</TableCell>
              <TableCell>{kindLabel(series.kind)}</TableCell>
              <TableCell>
                <span className={styles.value}>
                  {formatSignal(series.kind, series.latest.value)}
                </span>{' '}
                <span className={styles.muted}>{format().date(series.latest.date)}</span>
              </TableCell>
              <TableCell>
                <Change series={series} />
              </TableCell>
              <TableCell>
                <Trend
                  series={series}
                  place={placeLabel(series)}
                  onOpen={() => setOpened(series)}
                />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {opened !== null && (
        <SignalChartDialog
          series={opened}
          description={placeLabel(opened)}
          onClose={() => setOpened(null)}
        />
      )}
    </div>
  );
};
