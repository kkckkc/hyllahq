import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { type DragEvent, useLayoutEffect, useRef, useState } from 'react';
import { t } from '../i18n/i18n';
import { moveId } from './entityTypeDraft';
import styles from './GroupOrderList.module.css';

type Direction = 'up' | 'down';

/**
 * The groups of an entity type in the order its records show them, moved by dragging or with the
 * buttons. Without `onChange` the order is only shown.
 */
export const GroupOrderList = ({
  groups,
  disabled = false,
  onChange
}: {
  /** In their current order */
  groups: AttributeGroup[];
  disabled?: boolean;
  onChange?: ((ids: string[]) => void) | undefined;
}) => {
  const list = useRef<HTMLOListElement>(null);
  /** The button that moved a group, which can lose focus when its row moves in the page */
  const refocus = useRef<{ id: string; direction: Direction } | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // One message per move, in a status region that is always present
  const [status, setStatus] = useState('');

  const ids = groups.map(group => group.id);
  const movable = onChange !== undefined && !disabled;

  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows move when the groups do
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    const { id, direction } = refocus.current;
    refocus.current = null;
    const buttons = list.current?.querySelectorAll<HTMLButtonElement>(
      `[data-group="${CSS.escape(id)}"] button`
    );
    const [up, down] = [...(buttons ?? [])];
    const [same, other] = direction === 'up' ? [up, down] : [down, up];
    // At either end, the button that was pressed can no longer be used
    (same?.disabled ? other : same)?.focus();
  }, [groups]);

  const move = (id: string, toIndex: number) => {
    setStatus(
      t('entities.groupMoved', {
        group: groups.find(group => group.id === id)?.label ?? id,
        position: toIndex + 1,
        total: ids.length
      })
    );
    onChange?.(moveId(ids, id, toIndex));
  };

  const step = (id: string, direction: Direction) => {
    refocus.current = { id, direction };
    move(id, ids.indexOf(id) + (direction === 'up' ? -1 : 1));
  };

  const endDrag = () => {
    setDragged(null);
    setOver(null);
  };

  const onDragOver = (event: DragEvent, id: string) => {
    if (dragged === null) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (over !== id) setOver(id);
  };

  const onDrop = (event: DragEvent, id: string) => {
    if (dragged === null) return;
    event.preventDefault();
    if (id !== dragged) move(dragged, ids.indexOf(id));
    endDrag();
  };

  // A group takes the place of the one it is dropped on
  const markOf = (id: string) => {
    if (dragged === null || over !== id || id === dragged) return undefined;
    return ids.indexOf(dragged) < ids.indexOf(id) ? 'after' : 'before';
  };

  return (
    <>
      <ol ref={list} className={styles.list} aria-label={t('entities.groupOrder')}>
        {groups.map((group, index) => (
          <li
            key={group.id}
            className={styles.item}
            data-group={group.id}
            data-dragged={group.id === dragged || undefined}
            data-drop={markOf(group.id)}
            draggable={movable || undefined}
            onDragStart={event => {
              event.dataTransfer.effectAllowed = 'move';
              event.dataTransfer.setData('text/plain', group.label);
              setDragged(group.id);
            }}
            onDragOver={event => onDragOver(event, group.id)}
            onDrop={event => onDrop(event, group.id)}
            onDragEnd={endDrag}
          >
            <span className={styles.position}>{index + 1}</span>
            <span className={styles.name}>{group.label}</span>
            {onChange && (
              <span className={styles.actions}>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t('entities.moveGroupUp', { group: group.label })}
                  disabled={!movable || index === 0}
                  onClick={() => step(group.id, 'up')}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={t('entities.moveGroupDown', { group: group.label })}
                  disabled={!movable || index === groups.length - 1}
                  onClick={() => step(group.id, 'down')}
                >
                  ↓
                </Button>
              </span>
            )}
          </li>
        ))}
      </ol>
      <p role="status" className={styles.visuallyHidden}>
        {status}
      </p>
    </>
  );
};
