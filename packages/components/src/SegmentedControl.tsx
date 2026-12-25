import type { ReactNode } from 'react';
import styles from './SegmentedControl.module.css';

export type SegmentedOption<T extends string> = { value: T; label: ReactNode };

/**
 * A row of mutually exclusive choices on a tinted track, for narrowing a list such as by status
 * or kind. The chosen one is raised.
 */
export const SegmentedControl = <T extends string>({
  label,
  options,
  value,
  onValueChange
}: {
  /** Names the choices to assistive technology */
  label: string;
  options: readonly SegmentedOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
}) => (
  <div role="tablist" aria-label={label} className={styles.control}>
    {options.map(option => (
      <button
        key={option.value}
        type="button"
        role="tab"
        aria-selected={option.value === value}
        className={styles.option}
        onClick={() => onValueChange(option.value)}
      >
        {option.label}
      </button>
    ))}
  </div>
);
