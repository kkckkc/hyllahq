import { format, t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { IgnoredWords } from './IgnoredWords';
import { SpellCheckerSetting } from './SpellCheckerSetting';
import styles from './QualityPage.module.css';
import { lowestQualityQuery, qualityOverviewQuery } from './qualityQueries';

/** The records of one channel and locale that score lowest. */
const LowestRecords = ({
  entityTypeId,
  channel,
  locale,
  title
}: {
  entityTypeId: string;
  channel: string;
  locale: string;
  title: string;
}) => {
  const workspace = useWorkspaceId();
  const lowest = useQuery(lowestQualityQuery(workspace, entityTypeId, channel, locale));
  return (
    <section className={styles.section} aria-label={t('quality.lowestScores', { title })}>
      <h2 className={styles.heading}>{t('quality.lowestScores', { title })}</h2>
      {lowest.error && <p role="alert">{errorMessage(lowest.error)}</p>}
      {lowest.data?.items.length === 0 && (
        <p className={styles.muted}>{t('quality.everyRecordHasAFull')}</p>
      )}
      {(lowest.data?.items.length ?? 0) > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.record')}</TableHead>
              <TableHead align="end">{t('quality.score')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {lowest.data?.items.map(item => (
              <TableRow key={item.entity_id}>
                <TableCell>
                  <Link
                    to="/$workspace/catalog/$entityTypeId/$entityId"
                    params={{
                      workspace,
                      entityTypeId: item.entity_type_id,
                      entityId: item.entity_id
                    }}
                  >
                    {item.title ?? item.entity_id}
                  </Link>
                </TableCell>
                <TableCell align="end">{format().percent(item.score)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </section>
  );
};

/** The quality of the records per channel and locale, and the dictionary of the spell checking. */
export const QualityPage = () => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const canEdit = useCan('schema.edit');
  const [chosen, setChosen] = useState<string>();
  const [selected, setSelected] = useState<{ channel: string; locale: string }>();
  const entityTypeId = chosen ?? entityTypes.data?.[0]?.id;
  const overview = useQuery(qualityOverviewQuery(workspace, entityTypeId));
  const recheck = useMutation({
    mutationFn: () => api.quality.recheck({ workspace }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['quality', workspace] })
  });

  const cells = overview.data?.cells ?? [];
  const localeLabel = (code: string) =>
    code === ''
      ? t('common.all')
      : (locales.data?.find(locale => locale.code === code)?.label ?? code);
  const scored = (channels.data ?? []).filter(channel =>
    cells.some(cell => cell.channel === channel.code)
  );
  const columns = [...new Set(cells.map(cell => cell.locale))].toSorted();
  const failure =
    entityTypes.error ?? channels.error ?? locales.error ?? overview.error ?? recheck.error;
  const shown = cells.find(
    cell => cell.channel === selected?.channel && cell.locale === selected.locale
  );

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.dataQuality')}
        title={t('common.quality')}
        subtitle={t('quality.howWellTheRecordsMeet')}
      >
        {canEdit && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            disabled={recheck.isPending}
            onClick={() => recheck.mutate()}
          >
            {t('quality.checkEverythingAgain')}
          </Button>
        )}
      </PageHeader>
      {recheck.isSuccess && (
        <p className={styles.muted} role="status">
          {t('quality.everyRecordIsQueuedTo')}
        </p>
      )}
      {entityTypes.data && entityTypeId && (
        <div className={styles.filters}>
          <Select
            items={entityTypes.data.map(type => ({ value: type.id, label: type.label }))}
            value={entityTypeId}
            onValueChange={value => {
              setChosen(String(value));
              setSelected(undefined);
            }}
          >
            <SelectTrigger aria-label={t('common.entityType')} size="sm" />
            <SelectContent>
              {entityTypes.data.map(type => (
                <SelectItem key={type.id} value={type.id}>
                  {type.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {entityTypeId && overview.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {overview.data && scored.length === 0 && (
        <p className={styles.muted}>{t('quality.nothingIsScoredYetAdd')}</p>
      )}
      {scored.length > 0 && (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('common.channel')}</TableHead>
              {columns.map(locale => (
                <TableHead key={locale}>{localeLabel(locale)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {scored.map(channel => (
              <TableRow key={channel.code}>
                <TableCell>{channel.label}</TableCell>
                {columns.map(locale => {
                  const cell = cells.find(
                    candidate => candidate.channel === channel.code && candidate.locale === locale
                  );
                  return (
                    <TableCell key={locale}>
                      {cell ? (
                        <button
                          type="button"
                          className={styles.cell}
                          aria-pressed={shown === cell}
                          aria-label={t('quality.averageOfRecordsBelow100', {
                            channel: channel.label,
                            localeLabel: localeLabel(locale),
                            score: cell.score,
                            below: cell.below,
                            entities: cell.entities
                          })}
                          onClick={() => setSelected({ channel: channel.code, locale })}
                        >
                          <span className={styles.score}>{cell.score}%</span>
                          <span className={styles.detail}>
                            {t('quality.ofRecordsBelow100', {
                              below: cell.below,
                              entities: cell.entities
                            })}
                          </span>
                        </button>
                      ) : (
                        <span className={styles.muted}>-</span>
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {shown && entityTypeId && (
        <LowestRecords
          entityTypeId={entityTypeId}
          channel={shown.channel}
          locale={shown.locale}
          title={`${scored.find(c => c.code === shown.channel)?.label ?? shown.channel}, ${localeLabel(shown.locale)}`}
        />
      )}
      <SpellCheckerSetting canEdit={canEdit} />
      <IgnoredWords canEdit={canEdit} />
    </div>
  );
};
