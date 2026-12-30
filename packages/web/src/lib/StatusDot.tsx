import styles from './StatusDot.module.css';

export type DotTone = 'good' | 'warn' | 'bad' | 'info' | 'idle';

/** A coloured dot before a text that says the same. */
export const StatusDot = ({ tone }: { tone: DotTone }) => (
  <span className={styles.dot} data-tone={tone} aria-hidden="true" />
);
