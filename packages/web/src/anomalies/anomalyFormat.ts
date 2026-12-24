import type { Anomaly } from '@hyllahq/api-types/anomaliesContract';
import { formatStoredValue, type ValueAttribute } from '../attributeTypes/formatStoredValue';
import { format, t } from '../i18n/i18n';

type Attribute = ValueAttribute | undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The suspicious value: of the prices of a record, the one that was flagged. */
export const flaggedValue = (anomaly: Anomaly, attribute: Attribute) =>
  formatStoredValue(
    Array.isArray(anomaly.value)
      ? anomaly.value.find(price => isRecord(price) && price['currency'] === anomaly.currency)
      : anomaly.value,
    attribute
  );

/** What the value would become: of the prices of a record, the one that changes. Null without a fix. */
export const proposedValue = (anomaly: Anomaly, attribute: Attribute) =>
  anomaly.detail.fix === undefined
    ? null
    : flaggedValue({ ...anomaly, value: anomaly.detail.fix.value }, attribute);

const unitHint = (hint: Anomaly['detail']['unit_hint']) => {
  if (hint === undefined) return null;
  if ('unit' in hint) return t('anomalies.meantUnit', { unit: hint.unit });
  return hint.factor > 1
    ? t('anomalies.timesTooLarge', { factor: format().number(hint.factor) })
    : t('anomalies.timesTooSmall', { factor: format().number(Math.round(1 / hint.factor)) });
};

/** Why a value is listed; what it was compared with is left out for some users. */
export const anomalyReason = (anomaly: Anomaly, attribute: Attribute): string => {
  const { expected, peers, unit_hint } = anomaly.detail;
  const shown = expected === undefined ? undefined : formatStoredValue(expected, attribute);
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
      case 'semantic_mismatch':
        // Written by the model, so it is shown as it is
        return anomaly.detail.reason ?? t('anomalies.contradictsAnother');
    }
  })();
  const hint = unitHint(unit_hint);
  return hint === null ? reason : `${reason} ${hint}`;
};
