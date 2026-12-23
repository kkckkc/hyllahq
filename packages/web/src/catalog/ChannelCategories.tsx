import { useStructuralEdits } from '../changes/structuralEdits';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { pathText } from '../categories/categoryPath';
import { categoryTreesQuery } from '../categories/categoryQueries';
import { CategoryPicker } from '../categories/CategoryPicker';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ClassificationPanel.module.css';
import { entityCategoriesQuery } from './entityClassificationQueries';

/** The category each imported taxonomy places the record in, and setting one for the record. */
export const ChannelCategories = ({
  entityId,
  canEdit
}: {
  entityId: string;
  canEdit: boolean;
}) => {
  const structural = useStructuralEdits();
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const trees = useQuery(categoryTreesQuery(workspace));
  // Under the key of the record's categories, so that a change to those reads this again
  const effective = useQuery({
    queryKey: [...entityCategoriesQuery(workspace, entityId).queryKey, 'channels'],
    queryFn: () => api.channelCategories.list({ workspace, id: entityId })
  });
  const [picking, setPicking] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async ({ category, remove }: { category: string; remove: boolean }) => {
      const address = { workspace, id: entityId, category_id: category };
      if (structural)
        await structural.stage({
          kind: remove ? 'category.remove' : 'category.add',
          entity_id: entityId,
          category_id: category
        });
      else if (remove) await api.classification.remove(address);
      else await api.classification.add(address);
    },
    onSuccess: async () => {
      setPicking(null);
      await queryClient.invalidateQueries({
        queryKey: ['entities', 'categories', workspace, entityId]
      });
      await queryClient.invalidateQueries({ queryKey: ['entities', 'search', workspace] });
    }
  });

  // The family of the class gives the record its features; the class is activated when it is not
  const applyEtim = useMutation({
    mutationFn: async ({ tree, classCode }: { tree: string; classCode: string }) => {
      const apply = () => api.etim.applyToRecord({ workspace, id: entityId });
      try {
        await apply();
      } catch (error) {
        if ((error as { code?: string }).code !== 'CONFLICT') throw error;
        const entity = await api.entities.get({ workspace, id: entityId });
        await api.etim.activateClass({
          workspace,
          tree,
          class_code: classCode,
          entity_type_id: entity.entity_type_id
        });
        await apply();
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['entities'] });
      await queryClient.invalidateQueries({ queryKey: ['attributes'] });
    }
  });

  return (trees.data ?? [])
    .filter(tree => tree.source !== null)
    .map(tree => {
      const item = (structural?.preview?.channel_categories ?? effective.data)?.find(
        candidate => candidate.tree_code === tree.code
      );
      const origin =
        item === undefined
          ? null
          : item.origin === 'record'
            ? t('catalog.categorySetOnRecord')
            : item.origin === 'parent'
              ? t('catalog.categorySetOnParent')
              : t('catalog.categoryMapped', { category: pathText(item.from?.path ?? []) });
      return (
        <div key={tree.code} className={styles.treeRow}>
          <span className={styles.treeName}>{tree.label}</span>
          <div className={styles.chips}>
            <span>
              {item
                ? `${pathText(item.category.path)} (${item.category.external_id}) · ${origin}`
                : t('catalog.noChannelCategory')}
              {item?.category.retired && ` · ${t('categories.retired')}`}
            </span>
            {canEdit &&
              (picking === tree.code ? (
                <CategoryPicker
                  tree={tree.code}
                  label={t('catalog.chooseChannelCategory', { tree: tree.label })}
                  onPick={category => save.mutate({ category: category.id, remove: false })}
                />
              ) : (
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  onClick={() => setPicking(tree.code)}
                >
                  {t('catalog.setChannelCategory', { tree: tree.label })}
                </Button>
              ))}
            {canEdit && item?.origin === 'record' && (
              <Button
                variant="ghost"
                tone="neutral"
                size="sm"
                onClick={() => save.mutate({ category: item.category.id, remove: true })}
              >
                {t('catalog.clearChannelCategory', { tree: tree.label })}
              </Button>
            )}
            {canEdit &&
              !structural?.changes.length &&
              tree.source === 'etim' &&
              item?.category.external_id?.startsWith('EC') && (
                <Button
                  variant="ghost"
                  tone="neutral"
                  size="sm"
                  disabled={applyEtim.isPending}
                  onClick={() =>
                    applyEtim.mutate({ tree: tree.code, classCode: item.category.external_id! })
                  }
                >
                  {t('catalog.useEtimFeatures')}
                </Button>
              )}
            {applyEtim.error && tree.source === 'etim' && (
              <span role="alert">{errorMessage(applyEtim.error)}</span>
            )}
            {save.error && picking === null && <span role="alert">{errorMessage(save.error)}</span>}
          </div>
        </div>
      );
    });
};
