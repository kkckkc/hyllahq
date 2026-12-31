import type { Catalog, CatalogOverview } from '@hyllahq/api-types/catalogsContract';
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
import { attributesQuery } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { displayValue } from '../catalog/levelAttributes';
import styles from '../channels/ChannelOverview.module.css';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { rulesQuery } from '../rules/ruleQueries';
import { labelOf } from '../rules/ruleScopes';
import { RuleStatusBadge } from '../rules/RuleStatusBadge';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { catalogDefaults } from './catalogOverview';

/** The attributes that can have a value for the catalog, those that have any first. */
export const CatalogValuesPanel = ({
  catalog,
  attributes,
  types
}: {
  catalog: Catalog;
  attributes: CatalogOverview['attributes'];
  types: CatalogOverview['types'];
}) => {
  const workspace = useWorkspaceId();
  const all = useQuery(attributesQuery(workspace)).data;
  const locales = useQuery(localesQuery(workspace)).data;
  const rules = useQuery(rulesQuery(workspace)).data ?? [];
  const canEdit = useCan('schema.edit');
  return (
    <section aria-labelledby="catalog-values" className={styles.panel}>
      <h2 id="catalog-values">{t('catalogs.valuesIn', { catalog: catalog.label })}</h2>
      <p className={styles.note}>
        {attributes.length === 0
          ? t('catalogs.noValuesCanDiffer')
          : t('catalogs.valuesHint', { catalog: catalog.label })}
      </p>
      {all && attributes.length > 0 && (
        <div className={styles.flush}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('common.attribute')}</TableHead>
                <TableHead>{t('catalogs.defaultIn', { catalog: catalog.label })}</TableHead>
                <TableHead>{t('catalogs.ownValues')}</TableHead>
                {canEdit && (
                  <TableHead>
                    <span className={styles.visuallyHidden}>{t('common.edit')}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {attributes
                .map(one => ({
                  ...one,
                  attribute: all.find(({ id }) => id === one.attribute_id),
                  defaults: catalogDefaults(rules, catalog.code, one.attribute_id)
                }))
                .toSorted(
                  (a, b) =>
                    Number(b.defaults.length > 0) - Number(a.defaults.length > 0) ||
                    b.records - a.records
                )
                .map(({ attribute_id: id, attribute, records, defaulted, defaults }) => (
                  <TableRow key={id}>
                    <TableCell>{attribute?.label ?? id}</TableCell>
                    <TableCell>
                      {defaults.length === 0 && <span className={styles.note}>—</span>}
                      {defaults.map(({ rule, values }) => (
                        <div key={rule.id} className={styles.default}>
                          <span className={styles.strong}>
                            {values
                              .map(([locale, value]) =>
                                [
                                  ...(locale === '' ? [] : [labelOf(locales, locale)]),
                                  displayValue(value, attribute)
                                ].join(': ')
                              )
                              .join(' · ')}
                          </span>
                          {rule.status !== 'active' && <RuleStatusBadge status={rule.status} />}
                          {!canEdit && <span>{rule.name}</span>}
                        </div>
                      ))}
                      {defaulted > 0 && (
                        <div className={styles.note}>
                          {t('catalogs.defaultedCount', { count: defaulted })}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      {records === 0
                        ? t('common.none')
                        : t('catalogs.recordCount', { count: records })}
                    </TableCell>
                    {canEdit && (
                      <TableCell align="end">
                        {defaults.length === 0 ? (
                          <Link
                            to="/$workspace/rules/new"
                            params={{ workspace }}
                            search={{
                              catalog: catalog.code,
                              attribute: id,
                              ...(types.length === 1 ? { type: types[0]!.entity_type_id } : {})
                            }}
                            className={styles.textLink}
                            aria-label={t('catalogs.setDefaultFor', {
                              attribute: attribute?.label ?? id
                            })}
                          >
                            {t('catalogs.setDefault')}
                          </Link>
                        ) : (
                          defaults.map(({ rule }) => (
                            <div key={rule.id}>
                              <Link
                                to="/$workspace/rules/$code/edit"
                                params={{ workspace, code: rule.code }}
                                className={styles.textLink}
                                aria-label={t('catalogs.editDefaultOf', { rule: rule.name })}
                              >
                                {t('catalogs.editDefault')}
                              </Link>
                            </div>
                          ))
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </div>
      )}
    </section>
  );
};
