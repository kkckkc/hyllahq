import { useId } from 'react';
import styles from './Segments.module.css';

/** One choice of a few in a form, as radio buttons side by side on a track. */
export const Segments = <T extends string>({
  label,
  options,
  value,
  disabled = false,
  onChange
}: {
  /** Names the choices to assistive technology */
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  disabled?: boolean;
  onChange: (value: T) => void;
}) => {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className={styles.segments}>
      {options.map(option => (
        <label key={option.value} className={styles.segment}>
          <input
            type="radio"
            name={name}
            checked={option.value === value}
            disabled={disabled}
            onChange={() => onChange(option.value)}
          />
          {option.label}
        </label>
      ))}
    </div>
  );
};
