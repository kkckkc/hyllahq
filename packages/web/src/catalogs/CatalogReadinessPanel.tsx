import type { Catalog, CatalogOverview } from '@hyllahq/api-types/catalogsContract';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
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
import styles from '../channels/ChannelOverview.module.css';
import { shareOf } from '../channels/channelOverview';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  catalogRecordsSearch,
  type ReadinessCell,
  readinessMatrix,
  readinessTone
} from './catalogOverview';

/** The share that is complete. It opens the records that are not, of each type that has any. */
const Share = ({
  cell: { records, complete, incomplete },
  catalog,
  channel,
  locale,
  name
}: {
  cell: ReadinessCell;
  catalog: string;
  channel: string;
  locale: string;
  /** What it is the share of, for who cannot see the row and column */
  name: string;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  // Rounded down, so that it is only all of them when it is
  const share = Math.floor(shareOf(complete, records));
  const text = format().percent(share);
  const looks = { className: styles.share, 'data-tone': readinessTone(share) };
  const linkTo = (entityTypeId: string) =>
    ({
      to: '/$workspace/catalog/$entityTypeId',
      params: { workspace, entityTypeId },
      search: catalogRecordsSearch(catalog, { channel, locale })
    }) as const;
  const [first] = incomplete;
  if (first === undefined) return <span {...looks}>{text}</span>;
  const count = incomplete.reduce((sum, one) => sum + one.products, 0);
  const label = t('catalogs.openIncomplete', { name, share: text, count });
  if (incomplete.length === 1) {
    return (
      <Link {...linkTo(first.entityTypeId)} {...looks} aria-label={label}>
        {text}
      </Link>
    );
  }
  return (
    <Menu>
      <MenuTrigger render={<button type="button" {...looks} aria-label={label} />}>
        {text}
      </MenuTrigger>
      <MenuContent align="center">
        {incomplete.map(({ entityTypeId, products }) => (
          <MenuItem key={entityTypeId} render={<Link {...linkTo(entityTypeId)} />}>
            {t('catalogs.incompleteOfType', {
              count: products,
              type: types.find(type => type.id === entityTypeId)?.label ?? entityTypeId
            })}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
};

/** How many records have all that each channel requires, language by language. */
export const CatalogReadinessPanel = ({
  catalog,
  rows,
  hasChannels
}: {
  catalog: Catalog;
  rows: CatalogOverview['completeness'];
  hasChannels: boolean;
}) => {
  const workspace = useWorkspaceId();
  const channels = useQuery(channelsQuery(workspace)).data ?? [];
  const locales = useQuery(localesQuery(workspace)).data ?? [];
  const labelIn = (list: readonly { code: string; label: string }[], code: string) =>
    list.find(one => one.code === code)?.label ?? code;
  const languageOf = (locale: string) =>
    locale === '' ? t('common.all') : labelIn(locales, locale);
  const matrix = readinessMatrix(rows);
  return (
    <section aria-labelledby="catalog-readiness" className={styles.panel}>
      <div className={styles.blockHead}>
        <h2 id="catalog-readiness">{t('catalogs.readyFor')}</h2>
        {matrix.channels.length > 0 && (
          <Link to="/$workspace/completeness" params={{ workspace }} className={styles.textLink}>
            {t('catalogs.openReadiness')}
          </Link>
        )}
      </div>
      <p className={styles.note}>
        {t(
          !hasChannels
            ? 'catalogs.readyNoChannels'
            : matrix.channels.length === 0
              ? 'catalogs.readyNothingRequired'
              : 'catalogs.readyHint'
        )}
      </p>
      {matrix.channels.length > 0 && (
        <div className={styles.flush}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.channel')}</TableHead>
                {matrix.locales.map(locale => (
                  <TableHead key={locale} className={styles.none}>
                    {languageOf(locale)}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {matrix.channels.map(({ channel, cells }) => (
                <TableRow key={channel}>
                  <TableCell>{labelIn(channels, channel)}</TableCell>
                  {cells.map((cell, index) => {
                    const locale = matrix.locales[index]!;
                    return (
                      <TableCell key={locale} className={styles.none}>
                        {cell === null ? (
                          '—'
                        ) : (
                          <Share
                            cell={cell}
                            catalog={catalog.code}
                            channel={channel}
                            locale={locale}
                            name={`${labelIn(channels, channel)}, ${languageOf(locale)}`}
                          />
                        )}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
};
