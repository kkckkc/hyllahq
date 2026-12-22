import { format, t } from '../i18n/i18n';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Tab, Tabs, TabsList } from '@hyllahq/components/Tabs';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { categoriesQuery, categoryTreesQuery } from '../categories/categoryQueries';
import { channelsQuery } from '../channels/channelQueries';
import { entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { completenessByCategoryQuery, completenessByFamilyQuery } from './completenessQueries';
import { heatTier, heatTiers, heatmapLayout } from './heatmapLayout';
import styles from './CompletenessHeatmap.module.css';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/**
 * Completeness of each family, or of each top category of a tree, by channel and locale, each cell
 * opening the incomplete records.
 */
export const CompletenessHeatmap = () => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const [by, setBy] = useState<'family' | 'category'>('family');
  const byCategory = by === 'category';
  const familyTotals = useQuery({ ...completenessByFamilyQuery(workspace), enabled: !byCategory });
  const categoryTotals = useQuery({
    ...completenessByCategoryQuery(workspace),
    enabled: byCategory
  });
  const totals = byCategory ? categoryTotals : familyTotals;
  const cells = (totals.data?.cells ?? []).map(cell => ({
    ...cell,
    row_id: 'category_id' in cell ? cell.category_id : cell.family_id
  }));
  // Only the types with something scored are worth choosing
  const scoredTypes = (entityTypes.data ?? []).filter(type =>
    cells.some(cell => cell.entity_type_id === type.id)
  );
  const [chosen, setChosen] = useState<string | undefined>(undefined);
  const entityTypeId = scoredTypes.find(type => type.id === chosen)?.id ?? scoredTypes[0]?.id;
  const families = useQuery({
    ...familiesQuery(workspace, entityTypeId ?? ''),
    enabled: !!entityTypeId && !byCategory
  });
  // The rows of a category heatmap are the top categories of the master taxonomy
  const trees = useQuery({ ...categoryTreesQuery(workspace), enabled: byCategory });
  const tree = trees.data?.find(candidate => candidate.kind === 'master');
  const categories = useQuery({
    ...categoriesQuery(workspace, tree?.code ?? ''),
    enabled: byCategory && !!tree
  });
  const rows = byCategory
    ? categories.data
      ? categories.data
          .filter(category => category.parent_id === null)
          .toSorted((a, b) => a.sort_order - b.sort_order)
      : undefined
    : families.data;

  const layout =
    entityTypeId && totals.data && channels.data && rows
      ? heatmapLayout(
          cells.filter(cell => cell.entity_type_id === entityTypeId),
          channels.data,
          rows
        )
      : undefined;
  const loaded = entityTypes.data && totals.data;
  const failure =
    entityTypes.error ??
    channels.error ??
    (byCategory ? (trees.error ?? categories.error) : families.error) ??
    totals.error;

  return (
    <section aria-labelledby="completeness-heading" className={styles.card}>
      <div className={styles.header}>
        <h2 id="completeness-heading" className={styles.title}>
          {t('common.completeness')}
        </h2>
        <span className={styles.muted}>
          {byCategory
            ? t('completeness.shareOfRequiredValuesFilledByCategory')
            : t('completeness.shareOfRequiredValuesFilled')}
        </span>
        <span className={styles.grow} />
        <Tabs
          variant="pill"
          size="sm"
          value={by}
          onValueChange={value => setBy(value === 'category' ? 'category' : 'family')}
        >
          <TabsList aria-label={t('completeness.rowsBy')}>
            <Tab value="family">{t('completeness.byFamily')}</Tab>
            <Tab value="category">{t('completeness.byCategory')}</Tab>
          </TabsList>
        </Tabs>
        {scoredTypes.length > 1 && entityTypeId && (
          <Select
            items={scoredTypes.map(type => ({
              value: type.id,
              label: type.label
            }))}
            value={entityTypeId}
            onValueChange={value => setChosen(String(value))}
          >
            <SelectTrigger aria-label={t('common.entityType')} size="sm" />
            <SelectContent>
              {scoredTypes.map(type => (
                <SelectItem key={type.id} value={type.id}>
                  {type.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>
      <div className={styles.body}>
        {failure && <p role="alert">{errorMessage(failure)}</p>}
        {!failure && (!loaded || (entityTypeId && !layout)) && (
          <p className={styles.muted}>{t('common.loading')}</p>
        )}
        {loaded && scoredTypes.length === 0 && (
          <p className={styles.muted}>
            {t('completeness.nothingScored')}{' '}
            <Link to="/$workspace/entity-types" params={{ workspace }}>
              {t('completeness.entityTypeOrFamily')}
            </Link>
            .
          </p>
        )}
        {layout && layout.rows.length > 0 && entityTypeId && (
          <>
            <div className={styles.scroll}>
              <table className={styles.table}>
                <caption className={styles.hidden}>
                  {byCategory
                    ? t('completeness.completenessByCategoryChannelAnd')
                    : t('completeness.completenessByFamilyChannelAnd')}
                </caption>
                <thead>
                  <tr>
                    <td />
                    {layout.channels.map(channel => (
                      <th
                        key={channel.code}
                        scope="colgroup"
                        colSpan={channel.locales.length}
                        className={styles.channel}
                      >
                        {channel.label}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    <th scope="col" className={styles.hidden}>
                      {byCategory ? t('common.categories') : t('common.family')}
                    </th>
                    {layout.columns.map(({ channel, locale }) => (
                      <th key={`${channel}|${locale}`} scope="col" className={styles.locale}>
                        {locale === '' ? t('common.all') : locale}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {layout.rows.map(row => (
                    <tr key={row.id}>
                      <th scope="row">
                        <span className={styles.family}>
                          <span>{row.label}</span>
                          <span
                            className={styles.records}
                            title={t('completeness.recordsScored', { records: row.records })}
                          >
                            {format().number(row.records)}
                          </span>
                        </span>
                      </th>
                      {layout.columns.map((column, index) => {
                        const cell = row.cells[index];
                        const key = `${column.channel}|${column.locale}`;
                        if (!cell) {
                          return (
                            <td key={key}>
                              <span
                                className={styles.cell}
                                data-tier="none"
                                title={t('completeness.nothingIsRequiredHere')}
                              >
                                –
                              </span>
                            </td>
                          );
                        }
                        const where = `${row.label} · ${column.channelLabel}${column.locale === '' ? '' : ` · ${column.locale}`}`;
                        const incomplete = cell.entities - cell.complete;
                        return (
                          <td key={key}>
                            <Link
                              to="/$workspace/catalog/$entityTypeId"
                              params={{ workspace, entityTypeId }}
                              search={{
                                ...(byCategory ? { categories: [row.id] } : { families: [row.id] }),
                                completenessChannel: cell.channel,
                                completenessLocale: cell.locale,
                                incomplete: true
                              }}
                              className={styles.cell}
                              data-tier={heatTier(cell.score)}
                              title={t('completeness.ofRequiredValuesFilledOf', {
                                where,
                                score: cell.score,
                                incomplete,
                                entities: cell.entities
                              })}
                            >
                              {format().percent(cell.score)}
                            </Link>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className={styles.legend}>
              {heatTiers.map(({ tier, label }) => (
                <span key={tier} className={styles.legendItem}>
                  <span className={styles.swatch} data-tier={tier} />
                  {label}
                </span>
              ))}
              <span>{t('completeness.selectACellToOpen')}</span>
            </div>
          </>
        )}
      </div>
    </section>
  );
};
