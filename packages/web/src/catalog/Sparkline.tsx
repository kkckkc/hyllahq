import styles from './Sparkline.module.css';

const WIDTH = 96;
const HEIGHT = 24;
const PAD = 2;

/**
 * A small line of how a value developed, oldest first. Spaced by position, not by date, so a
 * missing day does not leave a gap. `label` says in words what the line shows.
 */
export const Sparkline = ({ values, label }: { values: readonly number[]; label: string }) => {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const flat = high === low;
  const x = (index: number) =>
    values.length === 1 ? WIDTH / 2 : PAD + (index * (WIDTH - 2 * PAD)) / (values.length - 1);
  const y = (value: number) =>
    flat ? HEIGHT / 2 : HEIGHT - PAD - ((value - low) * (HEIGHT - 2 * PAD)) / (high - low);
  const points = values.map((value, index) => `${x(index)},${y(value)}`);
  const last = values.length - 1;
  return (
    <svg
      className={styles.sparkline}
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={label}
    >
      {values.length > 1 && <polyline className={styles.line} points={points.join(' ')} />}
      <circle className={styles.dot} cx={x(last)} cy={y(values[last]!)} r={2.5} />
    </svg>
  );
};
