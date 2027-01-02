import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useQuery } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { RequiredValues } from '../completeness/RequiredValues';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ContentScore } from './ContentScore';
import type { DataQualitySearch } from './dataQualitySearch';
import styles from './quality.module.css';

/** How the records of an entity type are doing: the required values they have, and their score. */
export const DataQualityPage = ({
  search,
  onSearchChange
}: {
  search: DataQualitySearch;
  onSearchChange: (search: DataQualitySearch) => void;
}) => {
  const workspace = useWorkspaceId();
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const entityTypeId = (
    entityTypes.data?.find(type => type.id === search.type) ?? entityTypes.data?.[0]
  )?.id;

  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={t('navigation.dataQuality')}
        title={t('quality.overview')}
        subtitle={t('quality.overviewSubtitle')}
      />
      {entityTypes.error && <p role="alert">{errorMessage(entityTypes.error)}</p>}
      {entityTypes.isPending && <p className={styles.muted}>{t('common.loading')}</p>}
      {entityTypes.data?.length === 0 && (
        <p className={styles.muted}>{t('completeness.thereAreNoEntityTypes')}</p>
      )}
      {entityTypes.data && entityTypeId && (
        <>
          <div className={styles.filters}>
            <Select
              items={entityTypes.data.map(type => ({ value: type.id, label: type.label }))}
              value={entityTypeId}
              onValueChange={value => onSearchChange({ ...search, type: String(value) })}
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
          <Tabs
            value={search.view ?? 'required'}
            onValueChange={value => {
              const { view: _, ...rest } = search;
              onSearchChange(value === 'score' ? { ...rest, view: 'score' } : rest);
            }}
          >
            <TabsList aria-label={t('quality.measure')}>
              <Tab value="required">{t('completeness.requiredValues')}</Tab>
              <Tab value="score">{t('quality.contentScore')}</Tab>
            </TabsList>
            <TabsPanel value="required" className={styles.tabPanel}>
              <RequiredValues entityTypeId={entityTypeId} />
            </TabsPanel>
            <TabsPanel value="score" className={styles.tabPanel}>
              {/* Another type has other channels and locales, so the chosen cell starts over */}
              <ContentScore key={entityTypeId} entityTypeId={entityTypeId} />
            </TabsPanel>
          </Tabs>
        </>
      )}
    </div>
  );
};
