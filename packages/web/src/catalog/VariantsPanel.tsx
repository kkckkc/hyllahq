import { statusLabel } from './statusLabel';
import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTree } from '@hyllahq/api-types/entitiesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { Button } from '@hyllahq/components/Button';
import { Link } from '@tanstack/react-router';
import { type ReactNode, useState } from 'react';
import { AddVariantDialog } from './AddVariantDialog';
import styles from './VariantsPanel.module.css';
import { buildMatrix, childrenOf, variantLabel } from './variantTree';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type Adding = {
  parentId: string;
  parentLevel: number;
  preset: Record<string, string>;
};

/** The variants of the record's tree: the tree on the left, and a matrix of the combinations. */
export const VariantsPanel = ({
  entityTypeId,
  entityId,
  tree,
  definition,
  attributes,
  canEdit
}: {
  entityTypeId: string;
  entityId: string;
  tree: EntityTree;
  definition: VariantDefinition;
  attributes: Attribute[];
  canEdit: boolean;
}) => {
  const workspace = useWorkspaceId();
  const [adding, setAdding] = useState<Adding | null>(null);
  const items = tree.items;
  const current = items.find(item => item.id === entityId);
  const matrix = buildMatrix(definition, attributes, items);
  const labelOf = (id: string) => attributes.find(attribute => attribute.id === id)?.label ?? id;
  const maxLevel = definition.levels.length;
  const addUnderCurrent =
    current !== undefined && current.level < maxLevel
      ? { parentId: current.id, parentLevel: current.level, preset: {} }
      : null;

  const cells = matrix?.rows.flatMap(row => row.cells) ?? [];
  const existing = cells.filter(cell => cell.kind === 'exists').length;

  const link = (id: string, children: ReactNode, className?: string) => (
    <Link
      to="/$workspace/catalog/$entityTypeId/$entityId"
      params={{ workspace, entityTypeId, entityId: id }}
      className={className}
      aria-current={id === entityId ? 'page' : undefined}
    >
      {children}
    </Link>
  );

  return (
    <div className={styles.panel}>
      <nav aria-label={t('catalog.variantTree')} className={styles.tree}>
        <span className={styles.heading}>{t('catalog.variantTree')}</span>
        {items.map(item => {
          const label =
            item.level === 0
              ? (item.title ?? t('common.model'))
              : variantLabel(item, items, attributes).split(' · ').pop();
          const count = childrenOf(items, item.id).length;
          return (
            <div key={item.id} style={{ paddingLeft: `${item.level * 1}rem` }}>
              {link(
                item.id,
                <>
                  <span className={styles.node}>{label}</span>
                  {count > 0 && <span className={styles.count}>{count}</span>}
                </>,
                styles.treeLink
              )}
            </div>
          );
        })}
      </nav>

      <div className={styles.main}>
        <div className={styles.head}>
          <h2 className={styles.title}>
            {matrix
              ? `${labelOf(matrix.rowAxis)} × ${labelOf(matrix.columnAxis)}`
              : definition.label}
          </h2>
          <span className={styles.muted}>
            {matrix
              ? t('catalog.matrixSummary', {
                  combinations: t('catalog.combinationCount', { count: cells.length }),
                  existing,
                  missing: cells.length - existing
                })
              : t('catalog.variantCount', { count: items.length - 1 })}
          </span>
          <span className={styles.spacer} />
          {canEdit && addUnderCurrent && (
            <Button variant="outline" tone="neutral" onClick={() => setAdding(addUnderCurrent)}>
              {t('catalog.addVariant2')}
            </Button>
          )}
        </div>

        {matrix ? (
          <div className={styles.scroll}>
            <table aria-label={t('catalog.variantMatrix')} className={styles.grid}>
              <thead>
                <tr>
                  <td />
                  {matrix.columns.map(column => (
                    <th key={column.code} scope="col" className={styles.columnHead}>
                      {column.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.rows.map(row => (
                  <tr key={row.option.code}>
                    <th scope="row" className={styles.rowHead}>
                      {row.id ? link(row.id, row.option.label) : row.option.label}
                    </th>
                    {row.cells.map(cell => (
                      <td key={cell.column} className={styles.cell} data-kind={cell.kind}>
                        {cell.kind === 'exists' ? (
                          link(
                            cell.id,
                            <>
                              <span className={styles.cellTop}>{cell.column}</span>
                              <span>{statusLabel(cell.status)}</span>
                            </>,
                            styles.cellLink
                          )
                        ) : canEdit ? (
                          <button
                            type="button"
                            className={styles.cellLink}
                            onClick={() =>
                              setAdding(
                                cell.parentId === null
                                  ? {
                                      parentId: tree.root_id,
                                      parentLevel: 0,
                                      preset: { [matrix.rowAxis]: cell.row }
                                    }
                                  : {
                                      parentId: cell.parentId,
                                      parentLevel: 1,
                                      preset: {
                                        [matrix.columnAxis]: cell.column
                                      }
                                    }
                              )
                            }
                          >
                            <span className={styles.cellTop}>{cell.column}</span>
                            <span>
                              {cell.parentId === null
                                ? t('catalog.add3', { label: row.option.label })
                                : t('catalog.create')}
                            </span>
                          </button>
                        ) : (
                          <span className={styles.cellLink}>
                            <span className={styles.cellTop}>{cell.column}</span>
                            <span>{t('common.missing')}</span>
                          </span>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className={styles.muted}>{t('catalog.thisDefinitionHasNoMatrix')}</p>
        )}

        {matrix && (
          <div className={styles.legend}>
            <span>
              <span className={styles.swatch} data-kind="exists" />
              {t('catalog.exists')}
            </span>
            <span>
              <span className={styles.swatch} data-kind="missing" />
              {t('catalog.missingCombination')}
            </span>
          </div>
        )}
      </div>

      {adding && (
        <AddVariantDialog
          entityTypeId={entityTypeId}
          parentId={adding.parentId}
          parentLevel={adding.parentLevel}
          definition={definition}
          attributes={attributes}
          preset={adding.preset}
          onClose={() => setAdding(null)}
          onCreated={() => setAdding(null)}
        />
      )}
    </div>
  );
};
