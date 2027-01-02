import { type ReactNode, useId } from 'react';
import channelStyles from '../channels/ChannelsPage.module.css';
import styles from './Targets.module.css';

/** A few ways to go, of which one is chosen, each explained. */
export const Modes = <Value extends string>({
  legend,
  value,
  modes,
  required = false,
  stacked = false,
  children,
  onChange
}: {
  legend: string;
  /** Null when none is chosen yet */
  value: Value | null;
  modes: readonly { value: Value; label: string; text: string; disabled?: boolean }[];
  required?: boolean;
  /** A section of a page of its own, with one below the other */
  stacked?: boolean;
  children?: ReactNode;
  onChange: (value: Value) => void;
}) => {
  const name = useId();
  return (
    <fieldset className={styles.group} data-stacked={stacked || undefined}>
      <legend>{legend}</legend>
      <div className={[channelStyles.modes, styles.modes].join(' ')}>
        {modes.map(mode => (
          <label key={mode.value} className={channelStyles.mode}>
            <input
              type="radio"
              name={name}
              value={mode.value}
              required={required}
              disabled={mode.disabled}
              checked={value === mode.value}
              onChange={() => onChange(mode.value)}
            />
            <span>
              <strong>{mode.label}</strong>
              <span className={channelStyles.muted}>{mode.text}</span>
            </span>
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
};
