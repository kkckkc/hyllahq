import {
  LISTING_STATUSES,
  type ListingStatus,
  type SignalKind
} from '@hyllahq/api-types/signalsContract';
import { Input } from '@hyllahq/components/Input';
import { useEffect, useState } from 'react';
import { fromDecimalText, toDecimalText } from '../i18n/decimalText';
import { t } from '../i18n/i18n';
import { Choice } from './Choice';
import styles from './FacetPanel.module.css';
import { kindLabel, statusLabel } from './signalFormat';

type Bounds = {
  statuses?: ListingStatus[] | undefined;
  min?: number | undefined;
  max?: number | undefined;
};

/** The values a signal must have: any of some statuses, or from and to for one that is a number. */
export const SignalBounds = ({
  kind,
  statuses = [],
  min,
  max,
  onChange
}: Bounds & {
  kind: SignalKind;
  onChange: (bounds: Bounds) => void;
}) => {
  // A return rate is typed as a percentage and kept as a share
  const scale = kind === 'return_rate' ? 100 : 1;
  const shown = (value: number | undefined) =>
    value === undefined ? '' : toDecimalText(String(Math.round(value * scale * 1e6) / 1e6));
  const applied = { min: shown(min), max: shown(max) };
  const [typed, setTyped] = useState(applied);
  useEffect(() => setTyped({ min: applied.min, max: applied.max }), [applied.min, applied.max]);
  const read = (text: string) => {
    const number = Number(fromDecimalText(text.trim()));
    return text.trim() === '' || !Number.isFinite(number) ? undefined : number / scale;
  };
  const apply = () => {
    if (typed.min === applied.min && typed.max === applied.max) return;
    onChange({ min: read(typed.min), max: read(typed.max) });
  };
  const bound = (key: 'min' | 'max', label: string) => (
    <Input
      size="sm"
      inputMode="decimal"
      aria-label={`${kindLabel(kind)} ${label}`}
      placeholder={label}
      value={typed[key]}
      onChange={event => setTyped({ ...typed, [key]: event.target.value })}
      onBlur={apply}
      onKeyDown={event => event.key === 'Enter' && apply()}
    />
  );
  if (kind === 'listing_status') {
    return (
      <div className={styles.values}>
        {LISTING_STATUSES.map(status => (
          <Choice
            key={status}
            label={statusLabel(status)}
            chosen={statuses.includes(status)}
            onChoose={chosen => {
              const next = chosen
                ? [...statuses, status]
                : statuses.filter(other => other !== status);
              onChange({ statuses: next.length === 0 ? undefined : next });
            }}
          />
        ))}
      </div>
    );
  }
  return (
    <div className={styles.range}>
      {bound('min', t('signals.atLeast'))}
      {bound('max', t('signals.atMost'))}
      {kind === 'return_rate' && <span className={styles.count}>%</span>}
    </div>
  );
};
