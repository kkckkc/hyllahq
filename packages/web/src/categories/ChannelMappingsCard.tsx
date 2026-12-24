import type { CategoryRef, ChannelMapping } from '@hyllahq/api-types/taxonomiesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { pathText } from './categoryPath';
import { categoryMappingsQuery, categoryTreesQuery, channelMappingsQuery } from './categoryQueries';
import styles from './ChannelMappingsCard.module.css';
import { MappingDialog } from './MappingDialog';

/** `targets` are all the places the category should have in the tree. */
type Change = { tree: string; kind: 'classification' | 'navigation'; targets: string[] };

/** What the dialog edits: the places of the category in one tree, for one channel. */
type Editing = {
  at: string;
  channel: string;
  tree: string;
  treeLabel: string;
  kind: Change['kind'];
  initial: CategoryRef[];
  inheritedFrom: CategoryRef | null;
};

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
  const [editing, setEditing] = useState<Editing | null>(null);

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
      setEditing(null);
      await Promise.all(
        [['categoryMappings'], ['taxonomyUpdates'], ['entities', 'search']].map(queryKey =>
          queryClient.invalidateQueries({ queryKey })
        )
      );
    }
  });

  // A channel with nothing to map or show here, such as a navigation tree the category is placed
  // in directly, only takes room
  const rows = (channels.data ?? []).filter(
    row =>
      row.classification !== null ||
      row.held_back > 0 ||
      row.navigation.some(item => item.mappable || item.targets.length > 0)
  );
  const used = new Set(rows.flatMap(row => row.classification?.tree_code ?? []));
  const unused = channels.data
    ? (mappings.data ?? []).filter(
        item => item.source.id === categoryId && !used.has(item.target.tree_code)
      )
    : [];
  if (rows.length === 0 && unused.length === 0 && !channels.error) return null;

  const edit = (spec: Editing) => (
    <Button
      variant="outline"
      tone="neutral"
      size="sm"
      disabled={save.isPending}
      aria-label={t('categories.editFor', { channel: spec.channel, tree: spec.treeLabel })}
      onClick={() => {
        save.reset();
        setEditing(spec);
      }}
    >
      {t('common.edit')}
    </Button>
  );

  const place = (target: CategoryRef, from: CategoryRef | null, actions?: ReactNode) => (
    <div key={target.id} className={styles.place}>
      <span className={styles.placeText}>
        <span className={styles.path}>{pathText(target.path)}</span>
        {target.external_id !== null && <span className={styles.mono}>{target.external_id}</span>}
        {target.retired && <span className={styles.badge}>{t('categories.retired')}</span>}
        {from && (
          <span className={styles.muted}>
            {t('categories.inheritedFrom', { category: pathText(from.path) })}
          </span>
        )}
      </span>
      {actions && <span className={styles.actions}>{actions}</span>}
    </div>
  );

  const unmapped = (text: string, actions?: ReactNode) => (
    <div className={styles.place}>
      <span className={styles.placeText}>{text}</span>
      {actions && <span className={styles.actions}>{actions}</span>}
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
    const { tree_code: tree, tree_label: treeLabel, target, from } = row.classification;
    const change =
      canEdit &&
      edit({
        at: `${row.channel}/classification`,
        channel: row.label,
        tree,
        treeLabel,
        kind: 'classification',
        initial: target && from === null ? [target] : [],
        inheritedFrom: from
      });
    return (
      <div className={styles.tree}>
        {target ? place(target, from, change) : unmapped(t('categories.notMapped'), change)}
        {shared(row, tree)}
      </div>
    );
  };

  const navigation = (row: ChannelMapping, item: ChannelMapping['navigation'][number]) => {
    const { tree_code: tree, tree_label: treeLabel, targets, from, mappable } = item;
    const change =
      canEdit &&
      mappable &&
      edit({
        at: `${row.channel}/navigation/${tree}`,
        channel: row.label,
        tree,
        treeLabel,
        kind: 'navigation',
        initial: from === null ? targets : [],
        inheritedFrom: from
      });
    return (
      <div key={tree} className={styles.tree}>
        {targets.length === 0
          ? unmapped(
              mappable
                ? t('categories.notMapped')
                : t('categories.placedDirectly', { tree: treeLabel }),
              change
            )
          : targets.map((target, index) => place(target, from, index === 0 ? change : undefined))}
        {mappable && shared(row, tree)}
      </div>
    );
  };

  return (
    <section className={styles.card} aria-label={t('categories.channelMappings')}>
      <div className={styles.header}>
        <h2>{t('categories.channelMappings')}</h2>
        <p className={styles.muted}>{t('categories.channelMappingsHint')}</p>
      </div>
      {channels.error && <p role="alert">{errorMessage(channels.error)}</p>}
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
                      canEdit &&
                        edit({
                          at: `unused/${tree}`,
                          channel: label,
                          tree,
                          treeLabel: label,
                          kind: 'classification',
                          initial: [target],
                          inheritedFrom: null
                        })
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {editing && (
        <MappingDialog
          key={editing.at}
          title={t('categories.editMappings')}
          description={`${editing.channel} · ${editing.treeLabel}`}
          tree={editing.tree}
          treeLabel={editing.treeLabel}
          initial={editing.initial}
          inheritedFrom={editing.inheritedFrom}
          multiple={editing.kind === 'navigation'}
          pending={save.isPending}
          error={save.error}
          onSave={targets => save.mutate({ tree: editing.tree, kind: editing.kind, targets })}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
};
