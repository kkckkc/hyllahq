import type { Anomaly } from '@hyllahq/api-types/anomaliesContract';
import { format, t } from '../i18n/i18n';

type Config = { options?: { code: string; label: string }[] };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** One value of an attribute as text: a number with its unit or currency, or an option label. */
export const anomalyValue = (value: unknown, config: Config | undefined): string => {
  if (typeof value === 'boolean') return value ? t('common.yes') : t('common.no');
  if (typeof value === 'number') return format().number(value, { maximumFractionDigits: 20 });
  if (typeof value === 'string') {
    return config?.options?.find(option => option.code === value)?.label ?? value;
  }
  if (isRecord(value)) {
    const amount = Number(value['amount']);
    const unit = value['unit'] ?? value['currency'];
    return `${format().number(amount, { maximumFractionDigits: 20 })} ${String(unit)}`;
  }
  return '';
};

/** The suspicious value: of the prices of a record, the one that was flagged. */
export const flaggedValue = (anomaly: Anomaly, config: Config | undefined) =>
  anomalyValue(
    Array.isArray(anomaly.value)
      ? anomaly.value.find(price => isRecord(price) && price['currency'] === anomaly.currency)
      : anomaly.value,
    config
  );

const unitHint = (hint: Anomaly['detail']['unit_hint']) => {
  if (hint === undefined) return null;
  if ('unit' in hint) return t('anomalies.meantUnit', { unit: hint.unit });
  return hint.factor > 1
    ? t('anomalies.timesTooLarge', { factor: format().number(hint.factor) })
    : t('anomalies.timesTooSmall', { factor: format().number(Math.round(1 / hint.factor)) });
};

/** Why a value is listed; what it was compared with is left out for some users. */
export const anomalyReason = (anomaly: Anomaly, config: Config | undefined): string => {
  const { expected, peers, unit_hint } = anomaly.detail;
  const shown = expected === undefined ? undefined : anomalyValue(expected, config);
  const reason = (() => {
    switch (anomaly.kind) {
      case 'outlier':
        return shown === undefined
          ? t('anomalies.farFromOthers')
          : t('anomalies.usuallyAbout', { expected: shown, count: peers ?? 0 });
      case 'spelling_variant':
        return shown === undefined
          ? t('anomalies.writtenDifferently')
          : t('anomalies.usuallyWritten', { expected: shown });
      case 'sibling_mismatch':
        return shown === undefined
          ? t('anomalies.differsFromSiblings')
          : t('anomalies.siblingsHave', { expected: shown });
    }
  })();
  const hint = unitHint(unit_hint);
  return hint === null ? reason : `${reason} ${hint}`;
};
