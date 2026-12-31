import type {
  Catalog,
  CatalogCriterion,
  CatalogOverview
} from '@hyllahq/api-types/catalogsContract';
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
import { Link } from '@tanstack/react-router';
import styles from '../channels/ChannelOverview.module.css';
import { criteriaWords } from '../criteria/criteriaWords';
import { useCriteriaNames } from '../criteria/useCriteriaNames';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { catalogRecordsSearch } from './catalogOverview';
import { CatalogProblems } from './CatalogProblems';

/** What a record has to meet to be in the catalog, a pill for each condition. */
const Conditions = ({ criterion }: { criterion: CatalogCriterion }) => {
  const words = criteriaWords(criterion, useCriteriaNames(criterion)).slice(1);
  return (
    <span className={styles.pills}>
      {words.length === 0 ? (
        <Pill>{t('catalogs.everyRecord')}</Pill>
      ) : (
        words.map(word => <Pill key={word}>{word}</Pill>)
      )}
    </span>
  );
};

/** How many records the catalog has, how they get in and the lists of them. */
export const CatalogAssortmentPanel = ({
  catalog,
  records,
  types,
  onEdit
}: {
  catalog: Catalog;
  /** Left out while it loads, or for someone who cannot see records */
  records: number | undefined;
  types: CatalogOverview['types'];
  /** Left out for someone who cannot change it */
  onEdit: (() => void) | undefined;
}) => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace)).data ?? [];
  const rows = entityTypes.flatMap(type => {
    const count = types.find(one => one.entity_type_id === type.id);
    const criterion = catalog.criteria?.find(one => one.entity_type_id === type.id);
    return count === undefined && criterion === undefined ? [] : [{ type, count, criterion }];
  });
  const variants = types.reduce((sum, one) => sum + one.variants, 0);
  return (
    <section aria-labelledby="catalog-assortment" className={styles.panel}>
      <div className={styles.blockHead}>
        <h2 id="catalog-assortment">{t('channels.assortment')}</h2>
        {onEdit && (
          <Button variant="outline" tone="neutral" size="sm" onClick={onEdit}>
            {t('catalogs.editRules')}
          </Button>
        )}
      </div>
      {records !== undefined && (
        <p className={styles.count}>
          <strong>{format().number(records)}</strong>
          <span>
            {[
              t('catalogs.recordsUnit', { count: records }),
              ...(variants > 0 ? [t('catalogs.variantCount', { count: variants })] : [])
            ].join(' · ')}
          </span>
        </p>
      )}
      {catalog.criteria && <CatalogProblems catalog={catalog} />}
      <p className={styles.note}>{t('catalogs.channelsStartHere', { catalog: catalog.label })}</p>
      {rows.length > 0 && (
        <div className={styles.flush}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.entityType')}</TableHead>
                <TableHead>{t('catalogs.includedWhen')}</TableHead>
                <TableHead align="end">{t('common.records')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ type, count, criterion }) => (
                <TableRow key={type.id}>
                  <TableCell>{type.label}</TableCell>
                  <TableCell>
                    {criterion ? (
                      <Conditions criterion={criterion} />
                    ) : (
                      <Pill>{t('catalogs.addedByHand')}</Pill>
                    )}
                  </TableCell>
                  <TableCell align="end">
                    <Link
                      to="/$workspace/catalog/$entityTypeId"
                      params={{ workspace, entityTypeId: type.id }}
                      search={catalogRecordsSearch(catalog.code)}
                      className={styles.textLink}
                      aria-label={t('catalogs.openTypeInList', {
                        count: count?.products ?? 0,
                        type: type.label
                      })}
                    >
                      {format().number(count?.products ?? 0)}
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
};
