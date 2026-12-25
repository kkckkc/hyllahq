import { completenessScore } from '@hyllahq/api-types/completeness';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { EntityTree, EntityTreeItem } from '@hyllahq/api-types/entitiesContract';
import type { VariantDefinition } from '@hyllahq/api-types/variantDefinitionsContract';
import { Button } from '@hyllahq/components/Button';
import { Switch } from '@hyllahq/components/Switch';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { channelsQuery } from '../channels/channelQueries';
import { treeCompletenessQuery } from '../completeness/completenessQueries';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { attributeGroupsQuery } from '../attributes/attributeQueries';
import { AddVariantDialog } from './AddVariantDialog';
import type { ContentScope } from './contentScope';
import { groupAttributes } from './entityValueGroups';
import { entityValuesQuery } from './entityDetailQueries';
import { displayValue } from './levelAttributes';
import { statusLabel } from './statusLabel';
import { buildGrid, type GridNode, statsOf } from './variantGrid';
import styles from './VariantsPanel.module.css';
import { levelNameOf } from './variantTree';
import { treeLabel } from './VariantTreeLinks';

type Adding = {
  parentId: string;
  parentLevel: number;
  preset: Record<string, string>;
};

type Filter = 'all' | 'exist' | 'missing' | 'low' | 'overrides';
type Display = 'strip' | 'rows';

const LOW = 95;

/** The record's variant tree as a grid of what exists and what is still to create. */
export const VariantsPanel = ({
  entityTypeId,
  entityId,
  tree,
  definition,
  attributes,
  groupOrder,
  canEdit,
  locale,
  scope
}: {
  entityTypeId: string;
  entityId: string;
  tree: EntityTree;
  definition: VariantDefinition;
  attributes: Attribute[];
  /** The ids of the groups of the record's family, in the order they are shown */
  groupOrder: readonly string[];
  canEdit: boolean;
  locale: string;
  scope: ContentScope;
}) => {
  const workspace = useWorkspaceId();
  const items = tree.items;
  const lastLevel = definition.levels.length;
  const levelName = (level: number) => levelNameOf(definition, attributes, level);

  const grid = useMemo(
    () =>
      buildGrid(definition, attributes, items, tree.root_id, item =>
        treeLabel(item, items, attributes)
      ),
    [definition, attributes, items, tree.root_id]
  );

  const channels = useQuery(channelsQuery(workspace));
  const [chosenChannel, setChannel] = useState<string | null>(null);
  const channelCode = chosenChannel ?? channels.data?.[0]?.code ?? null;
  const channelLabel = channels.data?.find(channel => channel.code === channelCode)?.label ?? '';
  const completeness = useQuery(treeCompletenessQuery(workspace, entityId));

  /** The score of a record for the channel over its locales, or null when it is not scored */
  const scoreOf = (id: string, channel: string | null = channelCode): number | null => {
    const cells = completeness.data?.items
      .find(entry => entry.id === id)
      ?.cells.filter(cell => cell.channel === channel);
    if (!cells || cells.length === 0) return null;
    return completenessScore(
      cells.reduce((sum, cell) => sum + cell.required, 0),
      cells.reduce((sum, cell) => sum + cell.filled, 0)
    );
  };
  const scoresOf = (leaves: readonly EntityTreeItem[], channel: string | null = channelCode) =>
    leaves.flatMap(leaf => scoreOf(leaf.id, channel) ?? []);

  const [display, setDisplay] = useState<Display>('strip');
  const [filter, setFilter] = useState<Filter>('all');
  const [showReviewed, setShowReviewed] = useState(false);
  const [selected, setSelected] = useState(entityId);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => {
    const keys = new Set([tree.root_id]);
    for (let item = items.find(entry => entry.id === entityId); item; ) {
      keys.add(item.id);
      item = items.find(entry => entry.id === item?.parent_id);
    }
    return keys;
  });

  if (!grid) return null;

  const nodes = new Map<string, GridNode>();
  const index = (node: GridNode) => {
    nodes.set(node.key, node);
    for (const child of node.children) index(child);
  };
  index(grid);

  const stats = statsOf(grid, lastLevel);
  const lowLeaves = stats.leaves.filter(leaf => (scoreOf(leaf.id) ?? 100) < LOW);
  const overridesOf = (item: EntityTreeItem) =>
    showReviewed ? item.overrides : item.unreviewed_overrides;
  const withOverrides = items.filter(item => overridesOf(item) > 0);
  const anyReviewed = items.some(item => item.overrides > item.unreviewed_overrides);

  const selfMatches = (node: GridNode) => {
    if (filter === 'all') return true;
    if (filter === 'missing') return node.item === null;
    if (node.item === null) return false;
    if (filter === 'overrides') return overridesOf(node.item) > 0;
    if (node.level < lastLevel) return false;
    if (filter === 'exist') return true;
    return (scoreOf(node.item.id) ?? 100) < LOW;
  };
  const matches = (node: GridNode): boolean => selfMatches(node) || node.children.some(matches);

  const tiles: { id: Filter; count: number; label: string }[] = [
    { id: 'all', count: stats.offered, label: t('catalog.tileOffered') },
    { id: 'exist', count: stats.existing, label: t('catalog.tileExist') },
    { id: 'missing', count: stats.missing, label: t('catalog.tileMissing') },
    {
      id: 'low',
      count: lowLeaves.length,
      label: t('catalog.tileUnder', { channel: channelLabel })
    },
    { id: 'overrides', count: withOverrides.length, label: t('catalog.tileOverrides') }
  ];

  const isOpen = (node: GridNode) => node.level === 0 || open.has(node.key);
  const toggle = (key: string) =>
    setOpen(current => {
      const next = new Set(current);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const expandable = (node: GridNode) => node.item !== null && node.level < lastLevel;
  const hasRows = (node: GridNode) =>
    node.children.length > 0 && !(display === 'strip' && node.level === lastLevel - 1);

  const rows: GridNode[] = [];
  const collect = (node: GridNode) => {
    rows.push(node);
    if (!hasRows(node) || !isOpen(node)) return;
    for (const child of node.children) if (matches(child)) collect(child);
  };
  collect(grid);

  const expandAll = () => {
    setOpen(new Set([...nodes.values()].filter(expandable).map(node => node.key)));
  };

  const create = (node: GridNode) =>
    setAdding({ parentId: node.parentId!, parentLevel: node.level - 1, preset: node.axes });

  const current = items.find(item => item.id === entityId);
  const addUnderCurrent =
    current !== undefined && current.level < lastLevel
      ? { parentId: current.id, parentLevel: current.level, preset: {} }
      : null;

  const toneOf = (score: number | null) =>
    score === null ? undefined : score >= LOW ? 'good' : score >= 80 ? 'fair' : 'low';

  const completenessCell = (node: GridNode) => {
    if (node.item === null) return null;
    const scores = scoresOf(statsOf(node, lastLevel).leaves);
    if (scores.length === 0) return <span className={styles.muted}>—</span>;
    const low = Math.min(...scores);
    const high = Math.max(...scores);
    const average = Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
    return (
      <span className={styles.completeness} data-tone={toneOf(low)}>
        <span className={styles.meter} aria-hidden="true">
          <span className={styles.fill} style={{ width: `${average}%` }} />
        </span>
        {low === high ? `${low}%` : `${low}–${high}%`}
      </span>
    );
  };

  const coverageCell = (node: GridNode) => {
    if (node.item === null) {
      return <span className={styles.warn}>{t('catalog.offeredButMissing')}</span>;
    }
    if (node.level >= lastLevel) {
      return <span className={styles.muted}>{statusLabel(node.item.status)}</span>;
    }
    if (display === 'strip' && node.level === lastLevel - 1) {
      return (
        <span className={styles.strip}>
          {node.children.map(child => {
            const score = child.item ? scoreOf(child.item.id) : null;
            return (
              <button
                key={child.key}
                type="button"
                className={styles.stripCell}
                data-kind={child.item ? 'exists' : 'missing'}
                data-tone={toneOf(score)}
                data-dim={!matches(child) || undefined}
                aria-pressed={selected === child.key}
                title={child.label}
                aria-label={child.label}
                onClick={() => setSelected(child.key)}
              >
                <span className={styles.stripSize}>{child.label}</span>
                <span>{child.item ? (score === null ? '' : `${score}%`) : '+'}</span>
              </button>
            );
          })}
        </span>
      );
    }
    // Only the level directly below counts, not everything under it
    const offered = node.children.length;
    const existing = node.children.filter(child => child.item !== null).length;
    const own = { offered, existing, missing: offered - existing };
    const share = own.offered === 0 ? 0 : (own.existing / own.offered) * 100;
    return (
      <span className={styles.coverage}>
        <span className={styles.meter} aria-hidden="true">
          <span className={styles.fill} style={{ width: `${share}%` }} />
        </span>
        <span className={own.missing > 0 ? styles.warn : undefined}>
          {own.missing > 0 ? t('catalog.coverageMissing', own) : t('catalog.coverageOf', own)}
        </span>
      </span>
    );
  };

  // The inspector
  const node = nodes.get(selected) ?? grid;
  const selectedItem = node.item;

  return (
    <div className={styles.panel}>
      <div className={styles.main}>
        <div className={styles.head}>
          <span className={styles.levels}>
            <span className={styles.muted}>{t('catalog.variantLevels')}</span>
            {definition.levels.map((_, position) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the levels have no ids
              <span key={position} className={styles.levelName}>
                {levelName(position + 1)}
              </span>
            ))}
          </span>
          <span className={styles.spacer} />
          {canEdit && addUnderCurrent && (
            <Button variant="outline" tone="neutral" onClick={() => setAdding(addUnderCurrent)}>
              {t('catalog.addVariant2')}
            </Button>
          )}
        </div>

        <div className={styles.tiles}>
          {tiles.map(tile => (
            <button
              key={tile.id}
              type="button"
              className={styles.tile}
              data-tile={tile.id}
              aria-pressed={filter === tile.id}
              onClick={() => setFilter(filter === tile.id || tile.id === 'all' ? 'all' : tile.id)}
            >
              <span className={styles.tileCount}>{tile.count}</span>
              <span className={styles.muted}>{tile.label}</span>
            </button>
          ))}
        </div>

        <div className={styles.controls}>
          {(channels.data?.length ?? 0) > 0 && (
            <span className={styles.control}>
              <span className={styles.muted}>{t('catalog.completenessFor')}</span>
              <span className={styles.segments}>
                {channels.data?.map(channel => (
                  <button
                    key={channel.code}
                    type="button"
                    aria-pressed={channel.code === channelCode}
                    onClick={() => setChannel(channel.code)}
                  >
                    {channel.label}
                  </button>
                ))}
              </span>
            </span>
          )}
          {lastLevel > 1 && (
            <span className={styles.control}>
              <span className={styles.muted}>
                {t('catalog.lastLevelAs', { level: levelName(lastLevel) })}
              </span>
              <span className={styles.segments}>
                {(['strip', 'rows'] as const).map(mode => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={display === mode}
                    onClick={() => setDisplay(mode)}
                  >
                    {mode === 'strip' ? t('catalog.lastLevelStrip') : t('catalog.lastLevelRows')}
                  </button>
                ))}
              </span>
            </span>
          )}
          <span className={styles.spacer} />
          {anyReviewed && (
            <Switch checked={showReviewed} onCheckedChange={setShowReviewed}>
              {t('catalog.showReviewedOverrides')}
            </Switch>
          )}
          <Button variant="outline" tone="neutral" onClick={expandAll}>
            {t('catalog.expandAll')}
          </Button>
          <Button variant="outline" tone="neutral" onClick={() => setOpen(new Set())}>
            {t('catalog.collapseAll')}
          </Button>
        </div>

        <div className={styles.scroll}>
          <div className={styles.grid}>
            <div className={styles.header}>
              <span>{t('catalog.variantColumn')}</span>
              <span>{t('catalog.variantCoverage')}</span>
              <span>{t('common.completeness')}</span>
              <span className={styles.end}>{t('catalog.variantOverrides')}</span>
            </div>
            {rows.map(row => {
              const expanded = isOpen(row);
              const owns = row.item !== null && row.level < lastLevel && hasRows(row);
              return (
                <div
                  key={row.key}
                  className={styles.row}
                  data-selected={selected === row.key || undefined}
                >
                  <span className={styles.name} style={{ paddingLeft: `${row.level * 1.25}rem` }}>
                    {owns ? (
                      <button
                        type="button"
                        className={styles.chevron}
                        data-open={expanded || undefined}
                        aria-expanded={expanded}
                        aria-label={t(expanded ? 'catalog.collapseNode' : 'catalog.expandNode', {
                          name: row.label
                        })}
                        onClick={() => toggle(row.key)}
                      >
                        ›
                      </button>
                    ) : (
                      <span className={styles.chevron} />
                    )}
                    <button
                      type="button"
                      className={styles.nameButton}
                      data-missing={row.item === null || undefined}
                      data-root={row.level === 0 || undefined}
                      onClick={() => setSelected(row.key)}
                    >
                      <span className={styles.nameText}>{row.label}</span>
                      <span className={styles.sub}>{levelName(row.level)}</span>
                    </button>
                  </span>
                  <span className={styles.cell}>{coverageCell(row)}</span>
                  <span className={styles.cell}>{completenessCell(row)}</span>
                  <span className={`${styles.cell} ${styles.end}`}>
                    {row.item === null ? null : overridesOf(row.item) > 0 ? (
                      <span className={styles.override}>◆ {overridesOf(row.item)}</span>
                    ) : (
                      <span className={styles.muted}>—</span>
                    )}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className={styles.legend}>
          <span>
            <span className={styles.swatch} data-kind="exists" />
            {t('catalog.legendExists')}
          </span>
          <span>
            <span className={styles.swatch} data-kind="missing" />
            {t('catalog.legendMissing')}
          </span>
        </div>
      </div>

      <Inspector
        node={node}
        grid={grid}
        entityTypeId={entityTypeId}
        locale={locale}
        scope={scope}
        attributes={attributes}
        groupOrder={groupOrder}
        items={items}
        levelName={levelName}
        canEdit={canEdit}
        scoreByChannel={code => {
          const leaves = statsOf(node, lastLevel).leaves;
          const scores = scoresOf(leaves, code);
          return scores.length === 0
            ? null
            : Math.round(scores.reduce((sum, score) => sum + score, 0) / scores.length);
        }}
        channels={channels.data ?? []}
        lastLevel={lastLevel}
        onCreate={create}
        selectedItem={selectedItem}
      />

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

const Inspector = ({
  node,
  grid,
  entityTypeId,
  locale,
  scope,
  attributes,
  groupOrder,
  items,
  levelName,
  canEdit,
  scoreByChannel,
  channels,
  lastLevel,
  onCreate,
  selectedItem
}: {
  node: GridNode;
  grid: GridNode;
  entityTypeId: string;
  locale: string;
  scope: ContentScope;
  attributes: readonly Attribute[];
  groupOrder: readonly string[];
  items: readonly EntityTreeItem[];
  levelName: (level: number) => string;
  canEdit: boolean;
  scoreByChannel: (code: string) => number | null;
  channels: readonly { code: string; label: string }[];
  lastLevel: number;
  onCreate: (node: GridNode) => void;
  selectedItem: EntityTreeItem | null;
}) => {
  const workspace = useWorkspaceId();
  const values = useQuery({
    ...entityValuesQuery(workspace, selectedItem?.id ?? '', locale, scope),
    enabled: selectedItem !== null
  });

  const path: GridNode[] = [];
  const find = (current: GridNode, trail: GridNode[]): boolean => {
    if (current.key === node.key) {
      path.push(...trail, current);
      return true;
    }
    return current.children.some(child => find(child, [...trail, current]));
  };
  find(grid, []);

  const stats = statsOf(node, lastLevel);
  // Only the level directly below counts
  const missingBelow = node.children.filter(child => child.item === null).length;
  const labelOf = (id: string) => {
    const owner = items.find(item => item.id === id);
    return owner ? treeLabel(owner, items, attributes as Attribute[]) : id;
  };
  const groups = useQuery(attributeGroupsQuery(workspace));
  const byAttribute = new Map((values.data ?? []).map(value => [value.attribute_id, value]));
  const sections = groupAttributes(
    [...byAttribute.keys()],
    [...attributes],
    groups.data ?? [],
    groupOrder
  );

  return (
    <aside aria-label={t('catalog.selectedVariant')} className={styles.inspector}>
      <div className={styles.inspectorHead}>
        <span className={styles.eyebrow}>{levelName(node.level)}</span>
        <span className={styles.path}>
          {path.map((step, position) => (
            <span key={step.key} data-last={position === path.length - 1 || undefined}>
              {position > 0 && <span aria-hidden="true"> › </span>}
              {step.level === 0
                ? t('common.model')
                : t('catalog.levelPath', {
                    level: levelName(step.level),
                    name: step.label
                  })}
            </span>
          ))}
        </span>
      </div>

      {selectedItem === null ? (
        <div className={styles.missingBox}>
          <span>{t('catalog.missingExplanation')}</span>
          {canEdit && (
            <Button variant="outline" tone="neutral" onClick={() => onCreate(node)}>
              {t('catalog.createVariant', { name: node.label })}
            </Button>
          )}
        </div>
      ) : (
        <>
          {channels.length > 0 && (
            <div className={styles.inspectorSection}>
              <span>
                {t('catalog.completenessByChannel')}{' '}
                <span className={styles.muted}>
                  ·{' '}
                  {node.level >= lastLevel
                    ? t('catalog.thisVariant')
                    : t('catalog.averageOfVariants', { count: stats.existing })}
                </span>
              </span>
              {channels.map(channel => {
                const score = scoreByChannel(channel.code);
                return (
                  <span key={channel.code} className={styles.channelRow}>
                    <span>{channel.label}</span>
                    <span className={styles.meter} aria-hidden="true">
                      <span className={styles.fill} style={{ width: `${score ?? 0}%` }} />
                    </span>
                    <span className={styles.end}>{score === null ? '—' : `${score}%`}</span>
                  </span>
                );
              })}
              {missingBelow > 0 && node.level < lastLevel && (
                <span className={styles.warn}>
                  {t('catalog.missingBelow', { count: missingBelow })}
                </span>
              )}
            </div>
          )}

          <div className={styles.inspectorSection}>
            <span>{t('catalog.valuesOnThisLevel')}</span>
            {sections.length === 0 && !values.isPending && (
              <span className={styles.muted}>{t('catalog.noValuesYet')}</span>
            )}
            {sections.map(section => (
              <div key={section.id} className={styles.valueGroup}>
                <span className={styles.groupName}>{section.label}</span>
                <div className={styles.valueList}>
                  {section.attributes.map(attribute => {
                    const value = byAttribute.get(attribute.id)!;
                    return (
                      <div key={attribute.id} className={styles.valueRow}>
                        <span className={styles.muted}>{attribute.label}</span>
                        <span className={styles.valueText}>
                          <span
                            data-inherited={value.inherited || undefined}
                            title={
                              value.inherited
                                ? t('catalog.originFrom', { name: labelOf(value.from.entity_id) })
                                : undefined
                            }
                          >
                            {displayValue(value.value)}
                          </span>
                          {!value.inherited && (
                            <span
                              className={styles.origin}
                              data-kind={value.overridden ? 'override' : 'set'}
                            >
                              <span className={styles.dot} aria-hidden="true" />
                              {value.overridden
                                ? value.review
                                  ? t('catalog.originReviewedOverride')
                                  : t('catalog.originOverrides')
                                : t('catalog.originSetHere')}
                            </span>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>

          <Link
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: selectedItem.id }}
            className={styles.open}
          >
            {t('catalog.openRecord', {
              name: node.level === 0 ? t('common.model') : node.label
            })}
          </Link>
        </>
      )}
    </aside>
  );
};
