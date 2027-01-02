import { format, t } from '../i18n/i18n';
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
import { errorMessage } from '../attributes/attributeQueries';
import { channelsQuery } from '../channels/channelQueries';
import { localesQuery } from '../locales/localeQueries';
import { completenessOverviewQuery } from './completenessQueries';
import styles from './RequiredValues.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** How complete the records are for each channel and locale, linking to the records that fall short. */
export const RequiredValues = ({ entityTypeId }: { entityTypeId: string }) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace));
  const locales = useQuery(localesQuery(workspace));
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

  const failure = channels.error ?? locales.error ?? overview.error;

  return (
    <div className={styles.view}>
      <p className={styles.muted}>{t('completeness.requiredValuesHelp')}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {overview.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {overview.data && scored.length === 0 && (
        <p className={styles.muted}>{t('completeness.nothingIsScoredYetMark')}</p>
      )}
      {overview.data && scored.length > 0 && (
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
