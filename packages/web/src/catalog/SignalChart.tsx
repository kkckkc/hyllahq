import type { SignalKind } from '@hyllahq/api-types/signalsContract';
import { type KeyboardEvent, type PointerEvent, useLayoutEffect, useRef, useState } from 'react';
import { format } from '../i18n/i18n';
import styles from './SignalChart.module.css';
import {
  chartScale,
  linePath,
  moveIndex,
  nearestIndex,
  type SignalPoint,
  stepPath,
  xTicks
} from './signalChartScale';
import { formatSignal } from './signalFormat';

const HEIGHT = 240;
const TOP = 10;
const BOTTOM = 26;
const RIGHT = 10;
const MIN_LEFT = 48;
/** Between a value on the axis and the plot. */
const TICK_GAP = 8;
/** About how wide a character on the axis is. */
const CHARACTER_WIDTH = 6.5;
const X_LABEL_WIDTH = 110;
/** With more reports than this the dots would hide the line. */
const MAX_DOTS = 40;

/**
 * How a signal developed over a period. The report closest to the pointer, or picked with the
 * arrow keys, is written out above; the latest when there is none.
 */
export const SignalChart = ({
  kind,
  points,
  from,
  to,
  label
}: {
  kind: SignalKind;
  /** Oldest first, at least one */
  points: readonly SignalPoint[];
  from: string;
  to: string;
  /** Says in words what the chart shows */
  label: string;
}) => {
  const plot = useRef<HTMLDivElement>(null);
  // Drawn at the size it is shown, so that the text stays readable in a narrow window
  const [width, setWidth] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);

  useLayoutEffect(() => {
    const element = plot.current!;
    setWidth(element.clientWidth);
    const observer = new ResizeObserver(() => setWidth(element.clientWidth));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scaleFrom = (left: number) =>
    chartScale(kind, points, from, to, {
      left,
      top: TOP,
      width: Math.max(0, width - left - RIGHT),
      height: HEIGHT - TOP - BOTTOM
    });
  // The values on the axis do not depend on the room they get
  const longest = Math.max(...scaleFrom(0).yTicks.map(tick => formatSignal(kind, tick).length));
  const left = Math.max(MIN_LEFT, longest * CHARACTER_WIDTH + TICK_GAP);
  const { area, x, y, yTicks } = scaleFrom(left);
  const positions = points.map(point => ({ x: x(point.date), y: y(point.value) }));
  const active = Math.min(picked ?? points.length - 1, points.length - 1);
  const point = points[active]!;
  const position = positions[active]!;
  const days = xTicks(from, to, Math.floor(area.width / X_LABEL_WIDTH) + 1);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);

  const pickNearest = (event: PointerEvent<HTMLDivElement>) => {
    const offset = event.clientX - event.currentTarget.getBoundingClientRect().left;
    setPicked(
      nearestIndex(
        positions.map(candidate => candidate.x),
        offset
      )
    );
  };

  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = moveIndex(event.key, active, points.length);
    if (target === null || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setPicked(target);
  };

  const value = formatSignal(kind, point.value);
  const date = format().date(point.date);

  return (
    <div>
      <p className={styles.readout} aria-hidden="true" data-testid="signal-readout">
        <span className={styles.value}>{value}</span> <span className={styles.date}>{date}</span>
      </p>
      <div
        ref={plot}
        className={styles.plot}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={1}
        aria-valuemax={points.length}
        aria-valuenow={active + 1}
        aria-valuetext={`${date}: ${value}`}
        onKeyDown={move}
        onPointerDown={pickNearest}
        onPointerMove={pickNearest}
        onPointerLeave={event => {
          // A report picked by a click or the keyboard stays until the focus moves on
          if (event.currentTarget !== document.activeElement) setPicked(null);
        }}
        onBlur={() => setPicked(null)}
      >
        <svg className={styles.chart} width={width} height={HEIGHT} aria-hidden="true">
          {yTicks.map(tick => (
            <g key={tick}>
              <line
                className={styles.grid}
                x1={area.left}
                x2={area.left + area.width}
                y1={y(tick)}
                y2={y(tick)}
              />
              <text
                className={styles.tick}
                x={area.left - TICK_GAP}
                y={y(tick)}
                textAnchor="end"
                dominantBaseline="middle"
              >
                {formatSignal(kind, tick)}
              </text>
            </g>
          ))}
          {days.map((day, index) => (
            <text
              key={day}
              className={styles.tick}
              x={x(day)}
              y={HEIGHT - 6}
              textAnchor={
                days.length === 1 || (index > 0 && index < days.length - 1)
                  ? 'middle'
                  : index === 0
                    ? 'start'
                    : 'end'
              }
            >
              {sameYear ? format().dayMonth(day) : format().date(day)}
            </text>
          ))}
          {picked !== null && (
            <line
              className={styles.guide}
              x1={position.x}
              x2={position.x}
              y1={area.top}
              y2={area.top + area.height}
            />
          )}
          <path
            className={styles.line}
            d={kind === 'listing_status' ? stepPath(positions) : linePath(positions)}
          />
          {points.length <= MAX_DOTS &&
            positions.map((dot, index) => (
              <circle
                key={points[index]!.date}
                className={styles.dot}
                cx={dot.x}
                cy={dot.y}
                r={2.5}
              />
            ))}
          <circle className={styles.active} cx={position.x} cy={position.y} r={5} />
        </svg>
      </div>
    </div>
  );
};
