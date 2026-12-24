import { SIGNAL_SUMMARY_DEFAULT_DAYS, type SignalSeries } from '@hyllahq/api-types/signalsContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { SignalChart } from './SignalChart';
import styles from './SignalChartDialog.module.css';
import { isValidRange, rangeOfDays } from './signalChartScale';
import { kindLabel, trendLabel } from './signalFormat';
import { signalHistoryQuery } from './signalsQueries';

const PRESETS = [SIGNAL_SUMMARY_DEFAULT_DAYS, 90, 365];

/** One signal of a record or variant in a channel and market, over a period of choice. */
export const SignalChartDialog = ({
  series,
  description,
  onClose
}: {
  series: SignalSeries;
  /** Where the signal is from, such as the channel and market */
  description: string;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  // The days of reports are in UTC; a market ahead of it can already have reported tomorrow
  const [lastDay] = useState(
    () => [new Date().toISOString().slice(0, 10), series.latest.date].sort().at(-1)!
  );
  const [range, setRange] = useState(() => rangeOfDays(SIGNAL_SUMMARY_DEFAULT_DAYS, lastDay));
  const valid = isValidRange(range);
  const history = useQuery({
    ...signalHistoryQuery(workspace, {
      entityId: series.entity_id,
      channel: series.channel,
      locale: series.locale,
      kind: series.kind,
      ...range
    }),
    enabled: valid
  });

  const content = () => {
    if (!valid)
      return (
        <p className={styles.error} role="alert">
          {t('signals.chartInvalidRange')}
        </p>
      );
    if (history.isError)
      return (
        <p className={styles.error} role="alert">
          {errorMessage(history.error)}
        </p>
      );
    if (history.data === undefined) return <p className={styles.message}>{t('common.loading')}</p>;
    const { points, from, to } = history.data;
    if (points.length === 0)
      return (
        <p className={styles.message} role="status">
          {t('signals.chartEmpty')}
        </p>
      );
    return (
      <SignalChart
        kind={series.kind}
        points={points}
        from={from}
        to={to}
        label={trendLabel(series.kind, points)}
      />
    );
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent size="lg">
        <DialogHeader>
          <DialogTitle>{kindLabel(series.kind)}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <fieldset className={styles.range} aria-label={t('signals.chartPeriod')}>
            {PRESETS.map(days => {
              const preset = rangeOfDays(days, lastDay);
              const chosen = preset.from === range.from && preset.to === range.to;
              return (
                <Button
                  key={days}
                  size="sm"
                  tone={chosen ? 'primary' : 'neutral'}
                  variant={chosen ? 'solid' : 'outline'}
                  aria-pressed={chosen}
                  onClick={() => setRange(preset)}
                >
                  {t('signals.chartDays', { days })}
                </Button>
              );
            })}
            <Input
              className={styles.date}
              type="date"
              size="sm"
              aria-label={t('audit.fromDate')}
              aria-invalid={!valid}
              value={range.from}
              onChange={event => setRange({ ...range, from: event.target.value })}
            />
            <span aria-hidden="true">–</span>
            <Input
              className={styles.date}
              type="date"
              size="sm"
              aria-label={t('audit.toDate')}
              aria-invalid={!valid}
              value={range.to}
              onChange={event => setRange({ ...range, to: event.target.value })}
            />
          </fieldset>
          <div
            className={styles.content}
            aria-busy={history.isFetching}
            data-stale={(valid && history.isPlaceholderData) || undefined}
          >
            {content()}
          </div>
        </DialogBody>
        <DialogActions>
          <DialogConfirm onClick={onClose}>{t('common.close')}</DialogConfirm>
        </DialogActions>
      </DialogContent>
    </Dialog>
  );
};
