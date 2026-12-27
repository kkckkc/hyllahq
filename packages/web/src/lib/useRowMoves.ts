import { useLayoutEffect, useRef, useState } from 'react';

export type Direction = 'up' | 'down';

/**
 * Keeps the keyboard focus and says what happened when a row is moved with `MoveButtons`.
 * The rows carry their id in `data-move-id`, inside the element that gets `container`.
 */
export const useRowMoves = <Container extends HTMLElement = HTMLTableSectionElement>(
  ids: readonly string[]
) => {
  const container = useRef<Container>(null);
  /** The button that moved a row, which can lose focus when the row moves in the page */
  const refocus = useRef<{ id: string; direction: Direction } | null>(null);
  // One message per move, for a status region that is always present
  const [status, setStatus] = useState('');
  const order = ids.join(' ');

  // biome-ignore lint/correctness/useExhaustiveDependencies: the rows move when the order changes
  useLayoutEffect(() => {
    if (refocus.current === null) return;
    const { id, direction } = refocus.current;
    refocus.current = null;
    const buttons = container.current?.querySelectorAll<HTMLButtonElement>(
      `[data-move-id="${CSS.escape(id)}"] [data-move]`
    );
    const [up, down] = [...(buttons ?? [])];
    const [same, other] = direction === 'up' ? [up, down] : [down, up];
    // At either end, the button that was pressed can no longer be used
    (same?.disabled ? other : same)?.focus();
  }, [order]);

  return {
    container,
    status,
    moved: (id: string, direction: Direction, message: string) => {
      refocus.current = { id, direction };
      setStatus(message);
    }
  };
};
