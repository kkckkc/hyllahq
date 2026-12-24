import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { PassportSettings } from '@hyllahq/api-types/passportContract';
import { Button } from '@hyllahq/components/Button';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { itemQrUrl, itemsQrUrl, passportItemsQuery } from '../channels/passportQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './PassportItemsPanel.module.css';

/** The serial items of a record that have a passport of their own, with their QR codes. */
export const PassportItemsPanel = ({
  entityId,
  passports,
  channels
}: {
  entityId: string;
  /** The passport channels that publish serial items; at least one. */
  passports: readonly PassportSettings[];
  channels: readonly Channel[];
}) => {
  const workspace = useWorkspaceId();
  const [chosen, setChosen] = useState<string | null>(null);
  // Where each page up to the shown one starts; the first has no start
  const [starts, setStarts] = useState<readonly string[]>([]);
  const passport = passports.find(({ channel }) => channel === chosen) ?? passports[0];
  const channel = passport?.channel ?? '';
  const after = starts.at(-1);
  const page = useQuery({
    ...passportItemsQuery(workspace, channel, entityId, after),
    enabled: passport !== undefined
  });
  const items = page.data?.items ?? [];
  const next = page.data?.next ?? null;

  return (
    <div className={styles.panel}>
      <p className={styles.intro}>{t('catalog.itemsIntro')}</p>
      <div className={styles.toolbar}>
        {passports.length > 1 && (
          <label className={styles.channel}>
            {t('catalog.itemsChannel')}
            <select
              value={channel}
              onChange={event => {
                setChosen(event.target.value);
                setStarts([]);
              }}
            >
              {passports.map(({ channel: code }) => (
                <option key={code} value={code}>
                  {channels.find(candidate => candidate.code === code)?.label ?? code}
                </option>
              ))}
            </select>
          </label>
        )}
        {items.length > 0 && (
          <a href={itemsQrUrl(workspace, channel, entityId, after)} download>
            {t('catalog.itemsDownloadQrCodes')}
          </a>
        )}
      </div>
      {passport?.public === false && <p className={styles.intro}>{t('catalog.itemsNotPublic')}</p>}
      {page.error ? (
        <p className={styles.error} role="alert">
          {errorMessage(page.error)}
        </p>
      ) : page.isPending ? (
        <p className={styles.intro}>{t('common.loading')}</p>
      ) : items.length === 0 ? (
        <p className={styles.intro}>{t('catalog.itemsNone')}</p>
      ) : (
        <Table size="sm">
          <TableCaption className={styles.caption}>{t('catalog.itemsTab')}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>{t('catalog.itemsSerial')}</TableHead>
              <TableHead>{t('catalog.itemsBatch')}</TableHead>
              <TableHead>{t('catalog.itemsPassport')}</TableHead>
              <TableHead>{t('catalog.itemsQrCode')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(item => (
              <TableRow key={item.id}>
                <TableHead scope="row" className={styles.serial}>
                  {item.serial}
                </TableHead>
                <TableCell>{item.batch ?? '–'}</TableCell>
                <TableCell>
                  {passport?.public ? (
                    <a
                      href={item.page}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t('catalog.itemsOpenPassportOf', { serial: item.serial })}
                    >
                      {t('catalog.itemsOpenPassport')}
                    </a>
                  ) : (
                    '–'
                  )}
                </TableCell>
                <TableCell>
                  <a
                    href={itemQrUrl(workspace, channel, entityId, item.id)}
                    download
                    aria-label={t('catalog.itemsDownloadQrCodeOf', { serial: item.serial })}
                  >
                    {t('channels.downloadQrCode')}
                  </a>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {(starts.length > 0 || next !== null) && (
        <div className={styles.pager}>
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={starts.length === 0}
            onClick={() => setStarts(starts.slice(0, -1))}
          >
            {t('common.previous')}
          </Button>
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={next === null}
            onClick={() => next !== null && setStarts([...starts, next])}
          >
            {t('common.next')}
          </Button>
        </div>
      )}
    </div>
  );
};
