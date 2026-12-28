import { format, t } from '../i18n/i18n';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { localesQuery } from '../locales/localeQueries';
import { PageHeader } from '../routes/PageHeader';
import { completenessOverviewQuery } from './completenessQueries';
import styles from './CompletenessPage.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** How complete the records are for each channel and locale, linking to the records that fall short. */
export const CompletenessPage = () => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const entityTypeId = chosen ?? entityTypes.data?.[0]?.id;
  const overview = useQuery(completenessOverviewQuery(workspace, entityTypeId));

  const cellOf = (channel: string, locale: string) =>
    overview.data?.cells.find(cell => cell.channel === channel && cell.locale === locale);
  const localeLabel = (code: string) =>
    code === ''
      ? t('common.all')
      : (locales.data?.find(locale => locale.code === code)?.label ?? code);
  // Only the channels that have something required are scored
  const scored = (channels.data ?? []).filter(channel =>
    (overview.data?.cells ?? []).some(cell => cell.channel === channel.code)
  );
  const columns = [...new Set((overview.data?.cells ?? []).map(cell => cell.locale))].toSorted();

  const failure = entityTypes.error ?? channels.error ?? locales.error ?? overview.error;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.dataQuality')}
        title={t('common.completeness')}
        subtitle={t('completeness.theShareOfRequiredValues')}
      />
      {entityTypes.data && entityTypes.data.length > 0 && entityTypeId && (
        <div className={styles.filters}>
          <Select
            items={entityTypes.data.map(type => ({
              value: type.id,
              label: type.label
            }))}
            value={entityTypeId}
            onValueChange={value => setChosen(String(value))}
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
      {entityTypes.data?.length === 0 && (
        <p className={styles.muted}>{t('completeness.thereAreNoEntityTypes')}</p>
      )}
      {entityTypeId && overview.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {overview.data && scored.length === 0 && (
        <p className={styles.muted}>{t('completeness.nothingIsScoredYetMark')}</p>
      )}
      {overview.data && scored.length > 0 && entityTypeId && (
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
                  const cell = cellOf(channel.code, locale);
                  return (
                    <TableCell key={locale}>
                      {cell ? (
                        <Link
                          to="/$workspace/catalog/$entityTypeId"
                          params={{ workspace, entityTypeId }}
                          search={{
                            completenessChannel: channel.code,
                            completenessLocale: locale,
                            incomplete: true
                          }}
                          className={styles.cell}
                          aria-label={t('completeness.cellSummary', {
                            channel: channel.label,
                            locale: localeLabel(locale),
                            score: format().percent(cell.score),
                            incomplete: cell.entities - cell.complete,
                            records: cell.entities
                          })}
                        >
                          <span className={styles.score}>{format().percent(cell.score)}</span>
                          <span className={styles.detail}>
                            {t('completeness.ofValuesFilledOfRecords', {
                              complete: cell.complete,
                              entities: cell.entities
                            })}
                          </span>
                        </Link>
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
    </div>
  );
};
