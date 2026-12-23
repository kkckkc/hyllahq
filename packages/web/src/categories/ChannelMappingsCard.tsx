import type { CategoryRef, ChannelMapping } from '@hyllahq/api-types/taxonomiesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { categoryText, pathText } from './categoryPath';
import { CategoryPicker } from './CategoryPicker';
import { categoryMappingsQuery, categoryTreesQuery, channelMappingsQuery } from './categoryQueries';
import styles from './ChannelMappingsCard.module.css';

/** `targets` are all the places the category should have in the tree. */
type Change = { tree: string; kind: 'classification' | 'navigation'; targets: string[] };

const treesOf = (row: ChannelMapping) => [
  ...(row.classification ? [row.classification.tree_code] : []),
  ...row.navigation.map(item => item.tree_code)
];

/** Where each channel places the records of one own category, and what it holds back. */
export const ChannelMappingsCard = ({ categoryId }: { categoryId: string }) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const canEdit = useCan('schema.edit');
  const channels = useQuery(channelMappingsQuery(workspace, categoryId));
  const trees = useQuery(categoryTreesQuery(workspace));
  const mappings = useQuery(categoryMappingsQuery(workspace));
  /** The row and tree a category is picked for. */
  const [picking, setPicking] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: async ({ tree, kind, targets }: Change) => {
      const address = { workspace, id: categoryId, tree };
      const [target] = targets;
      if (kind === 'navigation') {
        await api.categoryMappings.setNavigation({ ...address, target_ids: targets });
      } else if (target === undefined) await api.categoryMappings.remove(address);
      else await api.categoryMappings.set({ ...address, target_id: target });
    },
    onSuccess: async () => {
      setPicking(null);
      await Promise.all(
        [['categoryMappings'], ['taxonomyUpdates'], ['entities', 'search']].map(queryKey =>
          queryClient.invalidateQueries({ queryKey })
        )
      );
    }
  });

  const rows = channels.data ?? [];
  const used = new Set(rows.flatMap(row => row.classification?.tree_code ?? []));
  const unused = channels.data
    ? (mappings.data ?? []).filter(
        item => item.source.id === categoryId && !used.has(item.target.tree_code)
      )
    : [];
  if (rows.length === 0 && unused.length === 0 && !channels.error) return null;

  const picker = ({
    at,
    tree,
    label,
    action,
    name,
    onPick
  }: {
    at: string;
    tree: string;
    label: string;
    action: string;
    /** The channel, or the taxonomy when no channel uses it. */
    name: string;
    onPick: (id: string) => void;
  }) =>
    picking === at ? (
      <CategoryPicker
        tree={tree}
        label={t('categories.mapTo', { tree: label })}
        onPick={category => onPick(category.id)}
      />
    ) : (
      <Button
        variant="outline"
        tone="neutral"
        size="sm"
        disabled={save.isPending}
        aria-label={t('categories.mapFor', { action, channel: name, tree: label })}
        onClick={() => setPicking(at)}
      >
        {action}
      </Button>
    );

  const remove = (target: CategoryRef, name: string, change: Change) => (
    <Button
      variant="ghost"
      tone="neutral"
      size="sm"
      disabled={save.isPending}
      aria-label={t('categories.removePlace', { category: pathText(target.path), channel: name })}
      onClick={() => save.mutate(change)}
    >
      {t('common.remove')}
    </Button>
  );

  const place = (target: CategoryRef, from: CategoryRef | null, actions?: ReactNode) => (
    <div key={target.id} className={styles.line}>
      <span className={styles.path}>{categoryText(target)}</span>
      {target.retired && <span className={styles.badge}>{t('categories.retired')}</span>}
      {from && (
        <span className={styles.muted}>
          {t('categories.inheritedFrom', { category: pathText(from.path) })}
        </span>
      )}
      {actions}
    </div>
  );

  const shared = (row: ChannelMapping, tree: string) => {
    const others = rows.filter(other => other !== row && treesOf(other).includes(tree));
    return (
      canEdit &&
      others.length > 0 && (
        <span className={styles.muted}>
          {t('categories.sharedWith', { channels: others.map(other => other.label).join(', ') })}
        </span>
      )
    );
  };

  const classification = (row: ChannelMapping) => {
    if (row.classification === null) return null;
    const { tree_code: tree, tree_label: label, target, from } = row.classification;
    const change = canEdit && (
      <>
        {picker({
          at: `${row.channel}/classification`,
          tree,
          label,
          name: row.label,
          action: target ? t('categories.changeMapping') : t('categories.map'),
          onPick: id => save.mutate({ tree, kind: 'classification', targets: [id] })
        })}
        {target &&
          from === null &&
          remove(target, row.label, { tree, kind: 'classification', targets: [] })}
      </>
    );
    return (
      <div className={styles.tree}>
        <span className={styles.muted}>{label}</span>
        {target ? (
          place(target, from, change)
        ) : (
          <div className={styles.line}>
            <span>{t('categories.notMapped')}</span>
            {change}
          </div>
        )}
        {shared(row, tree)}
      </div>
    );
  };

  const navigation = (row: ChannelMapping, item: ChannelMapping['navigation'][number]) => {
    const { tree_code: tree, tree_label: label, targets, from, mappable } = item;
    const own = from === null ? targets.map(target => target.id) : [];
    return (
      <div key={tree} className={styles.tree}>
        <div className={styles.line}>
          <span className={styles.muted}>{label}</span>
          {targets.length > 0 && (
            <span className={styles.badge}>
              {t('categories.placements', { count: targets.length })}
            </span>
          )}
        </div>
        {targets.map(target =>
          place(
            target,
            from,
            canEdit &&
              mappable &&
              from === null &&
              remove(target, row.label, {
                tree,
                kind: 'navigation',
                targets: own.filter(id => id !== target.id)
              })
          )
        )}
        {targets.length === 0 && (
          <span>
            {mappable ? t('categories.notMapped') : t('categories.placedDirectly', { tree: label })}
          </span>
        )}
        {canEdit && mappable && (
          <div className={styles.line}>
            {picker({
              at: `${row.channel}/navigation/${tree}`,
              tree,
              label,
              name: row.label,
              action:
                targets.length === 0
                  ? t('categories.map')
                  : from
                    ? t('categories.changeMapping')
                    : t('categories.addPlace'),
              onPick: id => save.mutate({ tree, kind: 'navigation', targets: [...own, id] })
            })}
          </div>
        )}
        {mappable && shared(row, tree)}
      </div>
    );
  };

  return (
    <section className={styles.card} aria-label={t('categories.channelMappings')}>
      <h2>{t('categories.channelMappings')}</h2>
      <p className={styles.muted}>{t('categories.channelMappingsHint')}</p>
      {(save.error ?? channels.error) && (
        <p role="alert">{errorMessage(save.error ?? channels.error)}</p>
      )}
      <ul className={styles.rows}>
        {rows.map(row => (
          <li key={row.channel} className={styles.row}>
            <div className={styles.channel}>
              <strong>{row.label}</strong>
              <span className={styles.badge}>
                {row.requires_category
                  ? t('categories.requiresCategory')
                  : t('categories.optional')}
              </span>
            </div>
            <div className={styles.trees}>
              {classification(row)}
              {row.navigation.map(item => navigation(row, item))}
              {treesOf(row).length === 0 && (
                <span className={styles.muted}>{t('categories.noTree')}</span>
              )}
              {row.held_back > 0 && (
                <p className={styles.warning}>
                  <span aria-hidden="true">⚠ </span>
                  {t('categories.heldBack', { count: row.held_back })}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {unused.length > 0 && (
        <>
          <h3>{t('categories.unusedTaxonomies')}</h3>
          <ul className={styles.rows}>
            {unused.map(({ target }) => {
              const tree = target.tree_code;
              const label = trees.data?.find(item => item.code === tree)?.label ?? tree;
              return (
                <li key={tree} className={styles.row}>
                  <div className={styles.channel}>
                    <strong>{label}</strong>
                  </div>
                  <div className={styles.trees}>
                    {place(
                      target,
                      null,
                      canEdit && (
                        <>
                          {picker({
                            at: `unused/${tree}`,
                            tree,
                            label,
                            name: label,
                            action: t('categories.changeMapping'),
                            onPick: id =>
                              save.mutate({ tree, kind: 'classification', targets: [id] })
                          })}
                          {remove(target, label, { tree, kind: 'classification', targets: [] })}
                        </>
                      )
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};
