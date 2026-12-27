import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { RULE_PREVIEW_SCAN, type RulePreview as Preview } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation } from '@tanstack/react-query';
import { errorMessage } from '../attributes/attributeQueries';
import { displayValue } from '../catalog/levelAttributes';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './RulePreview.module.css';
import { type NewRuleInput, writtenBy } from './ruleDraft';
import {
  conditionReads,
  labelOf,
  placeLabels,
  placesWithoutResult,
  placesWritten
} from './ruleScopes';

/** Why one of the actions of a rule, by its place from 0, cannot be applied. */
export type ActionProblem = Preview['action_problems'][number];

const errorLabel = (code: string) =>
  ({
    missing_input: t('rules.errorMissingInput'),
    division_by_zero: t('rules.errorDivisionByZero'),
    invalid_result: t('rules.errorInvalidResult'),
    refused: t('rules.errorRefused')
  })[code] ?? code;

type Named = readonly { code: string; label: string }[];

/**
 * The attributes of the conditions that vary by language or channel, and where they are read: only
 * where the rule runs, so a value that a record shows from another language does not count.
 */
const readAt = (
  rule: NewRuleInput,
  attributes: readonly Attribute[],
  locales: Named,
  channels: Named
): { names: string; places: string } | null => {
  const { byLocale, byChannel } = conditionReads(
    rule.record_filter.conditions.map(one =>
      one.field === 'attribute' ? one.attribute_id : undefined
    ),
    undefined,
    attributes
  );
  const varying = [...new Set([...byLocale, ...byChannel])];
  if (varying.length === 0) return null;
  const places = [
    ...(byLocale.length > 0 ? rule.locales.map(code => labelOf(locales, code)) : []),
    ...(byChannel.length > 0 ? rule.channels.map(code => labelOf(channels, code)) : [])
  ];
  return { names: varying.map(({ label }) => label).join(', '), places: places.join(', ') };
};

const Shown = ({ value }: { value: unknown }) =>
  value === null ? (
    <span className={styles.empty}>{t('rules.previewEmpty')}</span>
  ) : (
    displayValue(value)
  );

/**
 * Tries the rule as it stands in the form on some records, without saving anything, and shows
 * what it would change and where it cannot work out a value.
 */
export const RulePreview = ({
  input,
  entityTypeId,
  ruleId,
  code,
  attributes,
  locales,
  channels,
  onProblems
}: {
  input: NewRuleInput | null;
  entityTypeId: string;
  ruleId: string | undefined;
  code: string;
  attributes: readonly Attribute[];
  locales: Named;
  channels: Named;
  /** Told which actions could not be tried */
  onProblems: (problems: ActionProblem[]) => void;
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
      }),
    onSuccess: ({ action_problems }) => onProblems(action_problems)
  });
  const result = preview.data;
  const read =
    result?.records.length === 0 && input ? readAt(input, attributes, locales, channels) : null;
  // Records the rule leaves alone are only counted
  const affected = (result?.records ?? []).filter(
    ({ changes, errors }) => changes.length + errors.length > 0
  );
  const total = (count: (record: (typeof affected)[number]) => number) =>
    affected.reduce((sum, record) => sum + count(record), 0);
  const placeOf = (at: { attribute_id: string; locale: string; channel: string }) =>
    [
      attributes.find(({ id }) => id === at.attribute_id)?.label ?? at.attribute_id,
      ...placeLabels(at, locales, channels)
    ].join(' · ');
  const left = result?.problem === null ? result.action_problems : [];
  const without =
    input && affected.length > 0
      ? placesWithoutResult(
          placesWritten(
            input,
            writtenBy(
              input.actions
                .filter((_, index) => !left.some(({ action }) => action === index))
                .map(({ attribute_id }) => ({ attributeId: attribute_id })),
              attributes
            )
          ),
          affected
        )
          .map(place => placeLabels(place, locales, channels).join(' · '))
          // One that varies by neither has no place to name
          .filter(place => place !== '')
      : [];

  return (
    <section className={styles.preview} aria-label={t('rules.preview')}>
      <div className={styles.header}>
        <h2 className={styles.heading}>{t('rules.preview')}</h2>
        <Button
          type="button"
          variant="outline"
          size="sm"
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
      {left.length > 0 && (
        <p className={styles.error} role="alert">
          {t('rules.previewLeftOut', {
            actions: left.map(({ action }) => t('rules.action', { number: action + 1 })).join(', ')
          })}
        </p>
      )}
      {result && result.problem === null && affected.length === 0 && (
        <p className={styles.muted}>
          {result.records.length === 0 ? t('rules.previewNoRecords') : t('rules.previewNoChanges')}
        </p>
      )}
      {result?.problem === null && read && (
        <p className={styles.muted}>{t('rules.previewReadAt', read)}</p>
      )}
      {result?.truncated && (
        <p className={styles.muted}>{t('rules.previewTruncated', { count: RULE_PREVIEW_SCAN })}</p>
      )}
      {result && affected.length > 0 && (
        <>
          <p className={styles.muted}>
            {t('rules.previewSummary', {
              records: result.records.length,
              changes: total(({ changes }) => changes.length),
              errors: total(({ errors }) => errors.length)
            })}
          </p>
          {without.length > 0 && (
            <p className={styles.muted}>
              {t('rules.previewNothingFor', { places: without.join(', ') })}
            </p>
          )}
          <div className={styles.frame}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th scope="col">{t('common.attribute')}</th>
                  <th scope="col">{t('rules.previewNow')}</th>
                  <th scope="col">{t('rules.previewAfter')}</th>
                </tr>
              </thead>
              {affected.map(record => (
                <tbody key={record.entity_id}>
                  <tr>
                    <th scope="rowgroup" colSpan={3} className={styles.record}>
                      {record.name}
                    </th>
                  </tr>
                  {record.changes.map(change => (
                    <tr key={`${change.attribute_id}:${change.locale}:${change.channel}`}>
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
                    <tr key={`${error.attribute_id}:${error.locale}:${error.channel}`}>
                      <td>{placeOf(error)}</td>
                      <td colSpan={2} className={styles.error}>
                        {errorLabel(error.code)}: {error.message}
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </>
      )}
    </section>
  );
};
