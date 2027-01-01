import type { ChannelFieldSample } from '@hyllahq/api-types/channelsContract';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { formatUntypedValue } from '../attributeTypes/formatStoredValue';
import { format, t } from '../i18n/i18n';
import styles from './ChannelsPage.module.css';

const PREVIEW_DELAY_MS = 300;

/** What is sent for a few records, as it is filled in now. */
export const SamplePreview = <Asked extends object>({
  queryKey,
  asked,
  fetch,
  language,
  sizes,
  max
}: {
  queryKey: readonly unknown[];
  /** What to ask for; null while what is filled in cannot be sent */
  asked: Asked | null;
  fetch: (asked: Asked) => Promise<ChannelFieldSample[]>;
  /** What the values are in, when they are in a language */
  language: string | undefined;
  /** Whether the length of the values is shown, as they are texts */
  sizes: boolean;
  /** The most a text can hold, when it has a limit */
  max: number | undefined;
}) => {
  const id = useId();
  // Asked for once typing pauses
  const key = asked && JSON.stringify(asked);
  const [settled, setSettled] = useState(key);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), PREVIEW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key]);
  const preview = useQuery({
    queryKey: [...queryKey, settled],
    queryFn: () => fetch(JSON.parse(settled!) as Asked),
    enabled: settled !== null,
    placeholderData: keepPreviousData,
    retry: false
  });
  if (asked === null) return null;

  const samples = preview.data ?? [];
  const isLong = (size: number | null) => max !== undefined && size !== null && size > max;
  const long = samples.filter(({ size }) => isLong(size)).length;
  return (
    <section className={styles.links} aria-labelledby={id}>
      <span id={id}>
        {language === undefined ? t('channels.preview') : t('channels.previewIn', { language })}
      </span>
      {preview.error && <span className={styles.muted}>{errorMessage(preview.error)}</span>}
      {preview.data && samples.length === 0 && (
        <span className={styles.muted}>{t('channels.previewNone')}</span>
      )}
      {samples.length > 0 && (
        <Table size="sm" aria-labelledby={id}>
          <TableHeader>
            <TableRow>
              <TableHead>{t('channels.previewRecord')}</TableHead>
              <TableHead>{t('channels.previewSent')}</TableHead>
              {sizes && <TableHead align="end">{t('channels.previewLength')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {samples.map(({ entity_id, title, value, size }) => (
              <TableRow key={entity_id}>
                <TableCell className={styles.muted}>{title ?? entity_id}</TableCell>
                <TableCell>
                  {value === null || value === undefined ? (
                    <span className={styles.muted}>{t('channels.previewEmpty')}</span>
                  ) : (
                    <span className={styles.sample}>{formatUntypedValue(value)}</span>
                  )}
                </TableCell>
                {sizes && (
                  <TableCell align="end" className={isLong(size) ? styles.long : styles.muted}>
                    {size !== null &&
                      (max === undefined
                        ? format().number(size)
                        : `${format().number(size)} / ${format().number(max)}`)}
                  </TableCell>
                )}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {long > 0 && (
        <span className={styles.code}>
          {t('channels.previewTooLong', { count: long, total: samples.length })}
        </span>
      )}
    </section>
  );
};
