import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { PassportItem, PassportSettings } from '@hyllahq/api-types/passportContract';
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
import { useCan } from '../auth/workspaceAccess';
import { itemQrUrl, itemsQrUrl, passportItemsQuery } from '../channels/passportQueries';
import { RegisterDialog } from '../channels/RegisterDialog';
import { environmentLabel, problemText, registrationStatusLabel } from '../channels/registryLabels';
import { isUnderWay, REGISTRY_POLL_MS, useRegisterPassports } from '../channels/registryQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './PassportItemsPanel.module.css';

/** How an item stands in the EU registry. */
const Registration = ({ registration }: Pick<PassportItem, 'registration'>) => {
  if (registration === null) return '–';
  const { status, registration_id, problems } = registration;
  return (
    <>
      {registrationStatusLabel(status)}
      {registration_id !== null && <code className={styles.registrationId}>{registration_id}</code>}
      {problems.length > 0 && (
        <ul className={styles.problems}>
          {problems.map(problem => (
            <li key={`${problem.kind}-${problem.field}-${problem.message}`}>
              {problemText(problem)}
            </li>
          ))}
        </ul>
      )}
    </>
  );
};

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
  const register = useRegisterPassports(workspace, channel);
  const page = useQuery({
    ...passportItemsQuery(workspace, channel, entityId, after),
    enabled: passport !== undefined,
    // Looks again while something is under way, and for a while after registering
    refetchInterval: query =>
      query.state.data?.items.some(item => isUnderWay(item.registration?.status)) ||
      Date.now() - (register.submittedAt || 0) < 12 * REGISTRY_POLL_MS
        ? REGISTRY_POLL_MS
        : false
  });
  const items = page.data?.items ?? [];
  const next = page.data?.next ?? null;
  const registry = page.data?.registry ?? null;
  const canRegister = useCan('schema.edit') && registry?.ready === true;
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [confirming, setConfirming] = useState(false);
  const canSelect = ({ registration }: PassportItem) =>
    registration === null ||
    registration.status === 'failed' ||
    registration.status === 'not_ready';
  // What was chosen on another page, or is registered since, is not
  const chosenItems = items.filter(item => selected.includes(item.id) && canSelect(item));
  const names = chosenItems.map(item => item.id);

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
        {canRegister && items.length > 0 && (
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={register.isPending}
            onClick={() => setConfirming(true)}
          >
            {names.length > 0
              ? t('catalog.itemsRegisterSelected', { count: names.length })
              : t('catalog.itemsRegisterAll')}
          </Button>
        )}
      </div>
      {passport?.public === false && <p className={styles.intro}>{t('catalog.itemsNotPublic')}</p>}
      {registry && (
        <p className={styles.intro}>
          {t(registry.ready ? 'catalog.itemsRegistry' : 'catalog.itemsRegistryNotReady', {
            environment: environmentLabel(registry.environment)
          })}
        </p>
      )}
      {register.error && (
        <p className={styles.error} role="alert">
          {errorMessage(register.error)}
        </p>
      )}
      <span role="status">{register.isSuccess ? t('channels.registerStarted') : ''}</span>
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
              {canRegister && <TableHead>{t('catalog.itemsSelect')}</TableHead>}
              <TableHead>{t('catalog.itemsSerial')}</TableHead>
              <TableHead>{t('catalog.itemsBatch')}</TableHead>
              <TableHead>{t('catalog.itemsPassport')}</TableHead>
              <TableHead>{t('catalog.itemsQrCode')}</TableHead>
              {registry && <TableHead>{t('channels.euRegistry')}</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map(item => (
              <TableRow key={item.id}>
                {canRegister && (
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={t('catalog.itemsSelectOf', { serial: item.serial })}
                      disabled={!canSelect(item)}
                      checked={names.includes(item.id)}
                      onChange={event =>
                        setSelected(
                          event.target.checked
                            ? [...names, item.id]
                            : names.filter(other => other !== item.id)
                        )
                      }
                    />
                  </TableCell>
                )}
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
                {registry && (
                  <TableCell>
                    <Registration registration={item.registration} />
                  </TableCell>
                )}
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
      {confirming && registry && (
        <RegisterDialog
          title={
            names.length > 0
              ? t('catalog.itemsRegisterSelected', { count: names.length })
              : t('catalog.itemsRegisterAll')
          }
          environment={registry.environment}
          onConfirm={() =>
            register.mutate(
              { record: entityId, ...(names.length > 0 ? { items: names } : {}) },
              { onSuccess: () => setSelected([]) }
            )
          }
          onClose={() => setConfirming(false)}
        />
      )}
    </div>
  );
};
