import type { AssortmentMode } from '@hyllahq/api-types/catalogsContract';
import { Button } from '@hyllahq/components/Button';
import { ChevronDownIcon } from '@hyllahq/components/icons';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@hyllahq/components/Menu';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useStructuralEdits } from '../changes/structuralEdits';
import { t } from '../i18n/i18n';
import { errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ClassificationPanel.module.css';
import { CatalogsIcon, ClassificationSection, ErrorBanner } from './ClassificationSection';

/** `ruled` is for a product that the catalog has conditions for. */
const modeLabel = (mode: AssortmentMode, ruled: boolean) => {
  if (ruled) {
    return mode === 'include'
      ? t('catalog.assortmentAlways')
      : mode === 'exclude'
        ? t('catalog.assortmentNever')
        : t('catalog.assortmentFollow');
  }
  switch (mode) {
    case 'include':
      return t('catalog.assortmentInclude');
    case 'exclude':
      return t('catalog.assortmentExclude');
    case 'inherit':
      return t('catalog.assortmentInherit');
  }
};

export const CatalogsPanel = ({
  entityId,
  canEdit,
  inherited
}: {
  entityId: string;
  canEdit: boolean;
  inherited: boolean;
}) => {
  const structural = useStructuralEdits();
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ['entities', 'assortment', workspace, entityId],
    queryFn: () => api.assortment.settings({ workspace, id: entityId })
  });
  const update = useMutation({
    mutationFn: async ({ catalog, mode }: { catalog: string; mode: AssortmentMode }) => {
      if (structural)
        await structural.stage({
          kind: 'catalog.set',
          entity_id: entityId,
          catalog_code: catalog,
          mode
        });
      else await api.assortment.set({ workspace, id: entityId, catalog, mode });
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
        ...[
          'values',
          'history',
          'catalogs',
          'assets',
          'entityAssets',
          'assetPreview',
          'signals'
        ].map(key => queryClient.invalidateQueries({ queryKey: [key, workspace] })),
        queryClient.invalidateQueries({ queryKey: ['completeness'] })
      ]);
    }
  });
  const catalogs = structural?.preview?.catalogs ?? settings.data ?? [];
  const modesOf = (ruled: boolean): AssortmentMode[] =>
    inherited || ruled ? ['inherit', 'include', 'exclude'] : ['include', 'exclude'];

  return (
    <ClassificationSection
      id="catalogs-heading"
      icon={<CatalogsIcon />}
      title={t('common.catalogs')}
      count={t('catalog.catalogCount', {
        count: catalogs.filter(catalog => catalog.included).length
      })}
    >
      {settings.error && (
        <ErrorBanner
          message={errorMessage(settings.error)}
          actionLabel={t('catalog.retry')}
          onAction={() => void settings.refetch()}
        />
      )}
      {update.error && (
        <ErrorBanner
          message={errorMessage(update.error)}
          actionLabel={t('catalog.tryAgain')}
          onAction={() => update.variables && update.mutate(update.variables)}
        />
      )}
      {catalogs.length === 0 && !settings.isPending && (
        <p className={styles.empty}>{t('catalog.thisRecordIsNotIn')}</p>
      )}
      <ul className={styles.catalogList}>
        {catalogs.map(catalog => (
          <li key={catalog.code} className={styles.catalogRow}>
            <span className={styles.catalogName}>{catalog.label}</span>
            <span className={styles.catalogStatus} data-included={catalog.included || undefined}>
              {catalog.by_rule
                ? t('catalog.inCatalogByRule')
                : catalog.included
                  ? t('catalog.inCatalog')
                  : t('catalog.assortmentNotIncluded')}
            </span>
            {canEdit && catalog.editable ? (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="sm"
                      tone="neutral"
                      variant="ghost"
                      disabled={update.isPending}
                      aria-label={catalog.label}
                    />
                  }
                >
                  {modeLabel(catalog.mode, catalog.follows_rule)} <ChevronDownIcon />
                </MenuTrigger>
                <MenuContent align="end">
                  {modesOf(catalog.follows_rule).map(mode => (
                    <MenuItem
                      key={mode}
                      onClick={() => update.mutate({ catalog: catalog.code, mode })}
                    >
                      {modeLabel(mode, catalog.follows_rule)}
                    </MenuItem>
                  ))}
                </MenuContent>
              </Menu>
            ) : (
              <span className={styles.catalogMode}>
                {modeLabel(catalog.mode, catalog.follows_rule)}
              </span>
            )}
          </li>
        ))}
      </ul>
      {catalogs.length > 0 && (
        <p className={styles.empty}>{t('catalog.assortmentInheritanceHelp')}</p>
      )}
    </ClassificationSection>
  );
};
