import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import { Link } from '@tanstack/react-router';
import type { MouseEvent } from 'react';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ancestorsOf, childrenOf, variantLabel } from './variantTree';
import styles from './VariantsPanel.module.css';

/** The name of a variant in the tree: its own axis value, or the title of the root. */
export const treeLabel = (
  item: EntityTreeItem,
  items: readonly EntityTreeItem[],
  attributes: readonly Attribute[]
) =>
  item.level === 0
    ? (item.title ?? t('common.model'))
    : (variantLabel(item, items, attributes).split(' · ').pop() ?? item.id);

/** The records of a variant tree, indented by level, each a link to the record. */
export const VariantTreeLinks = ({
  entityTypeId,
  entityId,
  items,
  attributes,
  filter = '',
  onNavigate
}: {
  entityTypeId: string;
  entityId: string;
  items: readonly EntityTreeItem[];
  attributes: readonly Attribute[];
  /** Only the records whose name contains it, with those they are below */
  filter?: string;
  onNavigate?: (event: MouseEvent, id: string) => void;
}) => {
  const workspace = useWorkspaceId();
  const wanted = filter.trim().toLocaleLowerCase();
  const shown =
    wanted === ''
      ? items
      : (() => {
          const matching = new Set(
            items
              .filter(item =>
                variantLabel(item, items, attributes)
                  .concat(' ', item.title ?? '')
                  .toLocaleLowerCase()
                  .includes(wanted)
              )
              .flatMap(item => [item.id, ...ancestorsOf(items, item.id).map(parent => parent.id)])
          );
          return items.filter(item => matching.has(item.id));
        })();
  return shown.map(item => {
    const count = childrenOf(items, item.id).length;
    return (
      <div key={item.id} style={{ paddingLeft: `${item.level * 1}rem` }}>
        <Link
          to="/$workspace/catalog/$entityTypeId/$entityId"
          params={{ workspace, entityTypeId, entityId: item.id }}
          className={styles.treeLink}
          aria-current={item.id === entityId ? 'page' : undefined}
          onClick={event => onNavigate?.(event, item.id)}
        >
          <span className={styles.node}>{treeLabel(item, items, attributes)}</span>
          {count > 0 && <span className={styles.count}>{count}</span>}
        </Link>
      </div>
    );
  });
};
