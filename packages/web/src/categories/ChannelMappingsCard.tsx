import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { pathText } from './categoryPath';
import { categoryMappingsQuery, categoryTreesQuery } from './categoryQueries';
import { CategoryPicker } from './CategoryPicker';
import styles from './CategoryTreesPage.module.css';

/** The categories of the imported taxonomies that records of one own category are placed in. */
export const ChannelMappingsCard = ({ categoryId }: { categoryId: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canEdit = useCan('schema.edit');
  const trees = useQuery(categoryTreesQuery(workspace));
  const mappings = useQuery(categoryMappingsQuery(workspace));
  const [picking, setPicking] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async ({ tree, target }: { tree: string; target: string | null }) => {
      const address = { workspace, id: categoryId, tree };
      if (target === null) await api.categoryMappings.remove(address);
      else await api.categoryMappings.set({ ...address, target_id: target });
    },
    onSuccess: async () => {
      setPicking(null);
      await queryClient.invalidateQueries({ queryKey: ['categoryMappings'] });
      await queryClient.invalidateQueries({ queryKey: ['taxonomyUpdates'] });
    }
  });

  const external = (trees.data ?? []).filter(tree => tree.source !== null);
  if (external.length === 0) return null;

  return (
    <section aria-label={t('categories.channelMappings')}>
      <h2>{t('categories.channelMappings')}</h2>
      <p className={styles.muted}>{t('categories.channelMappingsHint')}</p>
      {save.error && <p role="alert">{errorMessage(save.error)}</p>}
      <ul className={styles.children}>
        {external.map(tree => {
          const mapping = mappings.data?.find(
            item => item.source.id === categoryId && item.target.tree_code === tree.code
          );
          return (
            <li key={tree.code}>
              <strong>{tree.label}</strong>:{' '}
              {mapping
                ? `${pathText(mapping.target.path)} (${mapping.target.external_id})`
                : t('categories.notMapped')}
              {mapping?.target.retired && ` · ${t('categories.retired')}`}
              {canEdit && (
                <span className={styles.inline}>
                  {picking === tree.code ? (
                    <CategoryPicker
                      tree={tree.code}
                      label={t('categories.mapTo', { tree: tree.label })}
                      onPick={target => save.mutate({ tree: tree.code, target: target.id })}
                    />
                  ) : (
                    <Button
                      variant="outline"
                      tone="neutral"
                      size="sm"
                      onClick={() => setPicking(tree.code)}
                    >
                      {mapping ? t('categories.changeMapping') : t('categories.map')}
                    </Button>
                  )}
                  {mapping && (
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      onClick={() => save.mutate({ tree: tree.code, target: null })}
                    >
                      {t('common.remove')}
                    </Button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
};
