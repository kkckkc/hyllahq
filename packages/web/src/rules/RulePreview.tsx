import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { RULE_PREVIEW_SCAN, type RuleInput } from '@hyllahq/api-types/rulesContract';
import { unscoped } from '@hyllahq/api-types/valuesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { displayValue } from '../catalog/levelAttributes';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './RulePreview.module.css';

const errorLabel = (code: string) =>
  ({
    missing_input: t('rules.errorMissingInput'),
    division_by_zero: t('rules.errorDivisionByZero'),
    invalid_result: t('rules.errorInvalidResult'),
    refused: t('rules.errorRefused')
  })[code] ?? code;

const placeOf = (
  attributes: readonly Attribute[],
  { attribute_id, locale, channel }: { attribute_id: string; locale: string; channel: string }
) =>
  [
    attributes.find(attribute => attribute.id === attribute_id)?.label ?? attribute_id,
    ...[locale, channel].filter(scope => scope !== unscoped)
  ].join(' · ');

/**
 * Tries the rule as it stands in the form on some records, without saving anything, and shows
 * what it would change and where it cannot work out a value.
 */
export const RulePreview = ({
  input,
  entityTypeId,
  ruleId,
  code,
  attributes
}: {
  input: RuleInput | null;
  entityTypeId: string;
  ruleId: string | undefined;
  code: string;
  attributes: readonly Attribute[];
}) => {
  const workspace = useWorkspaceId();
  const preview = useMutation({
    mutationFn: () =>
      api.rules.preview({
        workspace,
        entity_type_id: entityTypeId,
        rule: input!,
        ...(ruleId === undefined ? {} : { id: ruleId }),
        ...(/^[a-z][a-z0-9_]*$/.test(code) ? { code } : {})
      })
  });
  const result = preview.data;
  const rows = (result?.records ?? []).flatMap(record => [
    ...record.changes.map(change => ({
      key: `${record.entity_id}:c:${change.attribute_id}:${change.locale}:${change.channel}`,
      record: record.name,
      place: placeOf(attributes, change),
      content: (
        <>
          <span className={styles.before}>{displayValue(change.before)}</span>{' '}
          {change.after === null ? '—' : displayValue(change.after)}
        </>
      )
    })),
    ...record.errors.map(error => ({
      key: `${record.entity_id}:e:${error.attribute_id}:${error.locale}:${error.channel}`,
      record: record.name,
      place: placeOf(attributes, error),
      content: (
        <span className={styles.error}>
          {errorLabel(error.code)}: {error.message}
        </span>
      )
    }))
  ]);

  return (
    <section className={styles.preview} aria-label={t('rules.preview')}>
      <div className={styles.header}>
        <h2 className={styles.heading}>{t('rules.preview')}</h2>
        <Button
          type="button"
          variant="outline"
          disabled={input === null || entityTypeId === '' || preview.isPending}
          onClick={() => preview.mutate()}
        >
          {preview.isPending ? t('rules.previewRunning') : t('rules.previewRun')}
        </Button>
      </div>
      <p className={styles.muted}>{t('rules.previewHint')}</p>
      {preview.error && (
        <p className={styles.error} role="alert">
          {errorMessage(preview.error)}
        </p>
      )}
      {result?.problem && (
        <p className={styles.error} role="alert">
          {result.problem}
        </p>
      )}
      {result && result.problem === null && rows.length === 0 && (
        <p className={styles.muted}>
          {result.records.length === 0 ? t('rules.previewNoRecords') : t('rules.previewNoChanges')}
        </p>
      )}
      {result?.truncated && (
        <p className={styles.muted}>{t('rules.previewTruncated', { count: RULE_PREVIEW_SCAN })}</p>
      )}
      {rows.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>{t('common.record')}</th>
              <th>{t('common.attribute')}</th>
              <th>{t('common.change')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.key}>
                <td>{row.record}</td>
                <td>{row.place}</td>
                <td>{row.content}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
};
