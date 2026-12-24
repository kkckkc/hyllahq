import type { Category, CategoryCounts } from '@hyllahq/api-types/categoriesContract';
import { ChevronDownIcon, ChevronRightIcon } from '@hyllahq/components/icons';
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState
} from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { format, t } from '../i18n/i18n';
import { SecondaryCount } from '../routes/SecondaryLayout';
import styles from './CategoriesLayout.module.css';
import { CategoryLink } from './CategoryLink';
import {
  ancestorIds,
  countsByCategory,
  type DropZone,
  dropTarget,
  flattenTree,
  keyboardTarget,
  type MoveTarget
} from './categoryTreeDraft';
import { useMoveCategory } from './useMoveCategory';

/** How long a collapsed category is dragged over before it opens */
const OPEN_DELAY_MS = 600;

type Over = { id: string; zone: DropZone };

/** Where in a row the pointer is: its edges are between the rows, its middle is the category. */
const zoneAt = (row: Element, clientY: number): DropZone => {
  const { top, height } = row.getBoundingClientRect();
  const share = (clientY - top) / height;
  return share < 0.25 ? 'before' : share > 0.75 ? 'after' : 'inside';
};

const without = (ids: ReadonlySet<string>, id: string): ReadonlySet<string> =>
  new Set([...ids].filter(other => other !== id));

/**
 * The categories of a tree, as a tree. A collapsed category hides everything below it. Those who
 * may edit the model reorder and move the categories by dragging, or with Alt and the arrow keys.
 */
export const CategoryTree = ({
  treeCode,
  categories,
  counts,
  selectedId
}: {
  treeCode: string;
  categories: Category[];
  /** Left out until they have loaded, which the tree does not wait for */
  counts: CategoryCounts | undefined;
  selectedId: string | undefined;
}) => {
  const canEdit = useCan('schema.edit');
  const hintId = useId();
  const container = useRef<HTMLDivElement>(null);
  /** The category moved with the keyboard, which loses focus when its row moves in the page */
  const refocus = useRef<string | null>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<Over | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const { move, latest } = useMoveCategory(treeCode);

  const totals = countsByCategory(counts?.categories ?? []);
  const withChildren = new Set(categories.flatMap(category => category.parent_id ?? []));
  // The path to the selected category is always open, so that it can be seen
  const open = new Set(selectedId ? ancestorIds(categories, selectedId) : []);
  const isCollapsed = (id: string) => collapsed.has(id) && !open.has(id);

  // Before the next key can arrive, which would otherwise go to the page
  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows move when the categories do
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    const link = container.current?.querySelector<HTMLElement>(
      `[data-category="${CSS.escape(refocus.current)}"] a`
    );
    refocus.current = null;
    link?.scrollIntoView({ block: 'nearest' });
    link?.focus({ preventScroll: true });
  }, [categories]);

  const expand = (id: string) => setCollapsed(before => without(before, id));

  const hovered = over?.zone === 'inside' ? over.id : null;
  useEffect(() => {
    if (hovered === null) return;
    const timer = setTimeout(() => setCollapsed(before => without(before, hovered)), OPEN_DELAY_MS);
    return () => clearTimeout(timer);
  }, [hovered]);

  const toggle = (id: string) => {
    if (collapsed.has(id)) expand(id);
    else setCollapsed(new Set([...collapsed, id]));
  };

  const moveTo = (id: string, target: MoveTarget) => {
    // A key can follow another before the tree is drawn again
    const now = latest();
    const category = now.find(other => other.id === id);
    if (!category) return;
    if (target.parent_id !== null) expand(target.parent_id);
    const siblings = now.filter(other => other.parent_id === target.parent_id && other.id !== id);
    const place = {
      category: category.label,
      position: target.position + 1,
      total: siblings.length + 1
    };
    const parent = now.find(other => other.id === target.parent_id);
    setAnnouncement(
      parent
        ? t('categories.movedWithin', { ...place, parent: parent.label })
        : t('categories.movedAtTop', place)
    );
    move.mutate({ id, target });
  };

  const onKeyDown = (event: KeyboardEvent, id: string) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!event.key.startsWith('Arrow')) return;
    // Also where there is nowhere to go, as Alt and left would leave the page
    event.preventDefault();
    const target = keyboardTarget(latest(), id, event.key);
    if (!target) return;
    refocus.current = id;
    moveTo(id, target);
  };

  // Below an open category is where its first child is
  const landing = ({ id, zone }: Over): DropZone =>
    zone === 'after' && withChildren.has(id) && !isCollapsed(id) ? 'first' : zone;

  const targetOf = (place: Over | null) =>
    dragged === null || place === null
      ? null
      : dropTarget(categories, dragged, place.id, landing(place));

  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };

  const onDragOver = (event: DragEvent) => {
    if (dragged === null) return;
    const row = (event.target as Element).closest('[data-category]');
    const id = row?.getAttribute('data-category');
    // In the gap between two rows, the last place stays
    const place = row && id ? { id, zone: zoneAt(row, event.clientY) } : over;
    if (place?.id !== over?.id || place?.zone !== over?.zone) setOver(place);
    if (!targetOf(place)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
  };

  const onDrop = (event: DragEvent) => {
    const target = targetOf(over);
    if (dragged === null || !target) return;
    event.preventDefault();
    moveTo(dragged, target);
    endDrag();
  };

  const onDragLeave = (event: DragEvent) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null);
  };

  const hidden = (category: Category) =>
    ancestorIds(categories, category.id).some(id => isCollapsed(id));
  const marked = targetOf(over) ? over : null;
  const intoChildren = marked !== null && landing(marked) === 'first';
  const reorders = canEdit && categories.length > 1;

  return (
    <>
      {reorders && (
        // Not shown, but read out with each category for those who move them by key
        <p id={hintId} className={styles.visuallyHidden}>
          {t('categories.reorderHint')}
        </p>
      )}
      {move.error && (
        <p role="alert" className={styles.status}>
          {errorMessage(move.error)}
        </p>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the links take the same moves by key */}
      <div
        ref={container}
        className={styles.tree}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {flattenTree(categories)
          .filter(({ category }) => !hidden(category))
          .map(({ category, depth }) => (
            // biome-ignore lint/a11y/noStaticElementInteractions: as above
            <div
              key={category.id}
              className={styles.node}
              style={
                {
                  paddingLeft: `${depth * 0.875}rem`,
                  // The line starts at the level the category lands on
                  '--drop-indent': `${(intoChildren ? depth + 1 : depth) * 0.875}rem`
                } as CSSProperties
              }
              data-category={category.id}
              data-dragged={category.id === dragged || undefined}
              data-drop={category.id === marked?.id ? marked.zone : undefined}
              draggable={reorders || undefined}
              onDragStart={event => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', category.label);
                setDragged(category.id);
              }}
              onDragEnd={endDrag}
            >
              {withChildren.has(category.id) ? (
                <button
                  type="button"
                  className={styles.chevron}
                  aria-label={t(
                    isCollapsed(category.id) ? 'categories.expand' : 'categories.collapse',
                    { category: category.label }
                  )}
                  aria-expanded={!isCollapsed(category.id)}
                  onClick={() => toggle(category.id)}
                >
                  {isCollapsed(category.id) ? <ChevronRightIcon /> : <ChevronDownIcon />}
                </button>
              ) : (
                <span className={styles.chevron} />
              )}
              <CategoryLink
                treeCode={treeCode}
                categoryId={category.id}
                selected={category.id === selectedId}
                reorder={
                  reorders
                    ? { hintId, onKeyDown: event => onKeyDown(event, category.id) }
                    : undefined
                }
              >
                {category.label}
              </CategoryLink>
              {counts && (
                <SecondaryCount>{format().number(totals.get(category.id) ?? 0)}</SecondaryCount>
              )}
            </div>
          ))}
      </div>
      <p role="status" className={styles.visuallyHidden}>
        {announcement}
      </p>
    </>
  );
};
