import type { RulePreview } from '@hyllahq/api-types/rulesContract';
import { displayValue } from '../catalog/levelAttributes';
import { useRuleNames } from '../catalog/ValueProvenancePopover';
import { sourceLabel, writerLabel } from '../catalog/valueProvenance';
import { t } from '../i18n/i18n';
import styles from './RulePreview.module.css';
import { skipLabel } from './skipLabels';

type Tried = RulePreview['records'][number];
type At = { attribute_id: string; locale: string; channel: string };

const errorLabel = (code: string) =>
  ({
    missing_input: t('rules.errorMissingInput'),
    division_by_zero: t('rules.errorDivisionByZero'),
    invalid_result: t('rules.errorInvalidResult'),
    refused: t('rules.errorRefused')
  })[code] ?? code;

const Shown = ({ value }: { value: unknown }) =>
  value === null ? (
    <span className={styles.empty}>{t('rules.previewEmpty')}</span>
  ) : (
    displayValue(value)
  );

const keyOf = ({ attribute_id, locale, channel }: At) => `${attribute_id}:${locale}:${channel}`;

/** What the rule changes on each record, could not work out and leaves as it is. */
export const RulePreviewRecords = ({
  records,
  placeOf
}: {
  records: readonly Tried[];
  /** The attribute, language and channel in words */
  placeOf: (at: At) => string;
}) => {
  const ruleNames = useRuleNames();
  const whyOf = ({ reason, message, provenance }: Tried['skipped'][number]) =>
    [
      skipLabel(reason),
      message,
      provenance &&
        t('rules.skipBy', {
          source: sourceLabel(provenance.source, ruleNames),
          writer: writerLabel(provenance)
        })
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <div className={styles.frame}>
      <table className={styles.table}>
        <thead>
          <tr>
            <th scope="col">{t('common.attribute')}</th>
            <th scope="col">{t('rules.previewNow')}</th>
            <th scope="col">{t('rules.previewAfter')}</th>
          </tr>
        </thead>
        {records.map(record => (
          <tbody key={record.entity_id}>
            <tr>
              <th scope="rowgroup" colSpan={3} className={styles.record}>
                {record.name}
              </th>
            </tr>
            {record.changes.map(change => (
              <tr key={`change:${keyOf(change)}`}>
                <td>{placeOf(change)}</td>
                <td className={styles.before}>
                  <Shown value={change.before} />
                </td>
                <td className={styles.after}>
                  <Shown value={change.after} />
                </td>
              </tr>
            ))}
            {record.errors.map(error => (
              <tr key={`error:${keyOf(error)}`}>
                <td>{placeOf(error)}</td>
                <td colSpan={2} className={styles.error}>
                  {errorLabel(error.code)}: {error.message}
                </td>
              </tr>
            ))}
            {record.skipped.map(skip => (
              <tr key={`skip:${keyOf(skip)}`}>
                <td>{placeOf(skip)}</td>
                <td colSpan={2} className={styles.before}>
                  {whyOf(skip)}
                </td>
              </tr>
            ))}
          </tbody>
        ))}
      </table>
    </div>
  );
};
