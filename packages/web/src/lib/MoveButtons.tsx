import { Button } from '@hyllahq/components/Button';
import styles from './MoveButtons.module.css';
import type { Direction } from './useRowMoves';

/** The buttons that move a row one place up or down. */
export const MoveButtons = ({
  upLabel,
  downLabel,
  first,
  last,
  disabled = false,
  onMove
}: {
  upLabel: string;
  downLabel: string;
  first: boolean;
  last: boolean;
  disabled?: boolean;
  onMove: (direction: Direction) => void;
}) => (
  <span className={styles.buttons}>
    <Button
      type="button"
      size="sm"
      variant="outline"
      tone="neutral"
      data-move="up"
      aria-label={upLabel}
      disabled={disabled || first}
      onClick={() => onMove('up')}
    >
      ↑
    </Button>
    <Button
      type="button"
      size="sm"
      variant="outline"
      tone="neutral"
      data-move="down"
      aria-label={downLabel}
      disabled={disabled || last}
      onClick={() => onMove('down')}
    >
      ↓
    </Button>
  </span>
);

/** Reads out the last move. */
export const MoveStatus = ({ children }: { children: string }) => (
  <p role="status" className={styles.status}>
    {children}
  </p>
);
