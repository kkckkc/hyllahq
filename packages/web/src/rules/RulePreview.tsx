import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { RULE_PREVIEW_SCAN, type RulePreview as Preview } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { RecordPicker } from '../search/RecordPicker';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './RulePreview.module.css';
import { type NewRuleInput, writtenBy } from './ruleDraft';
import { RuleCheckRecords } from './RuleCheckRecords';
import { RulePreviewRecords } from './RulePreviewRecords';
import {
  conditionReads,
  labelOf,
  type Named,
  placeLabels,
  placesWithoutResult,
  placesWritten
} from './ruleScopes';
import { RuleTotalsSummary } from './RuleTotalsSummary';
import { RuleUnmet } from './RuleUnmet';
import { RuleUnpaired } from './RuleUnpaired';
import { useRuleTotals } from './useRuleTotals';

/** Why one of the actions of a rule, by its place from 0, cannot be applied. */
export type ActionProblem = Preview['action_problems'][number];

/**
 * The attributes of the conditions that vary by language or channel, and where they are read: only
 * where the rule runs, so a value that a record shows from another language does not count.
 */
const readAt = (
  rule: NewRuleInput,
  attributes: readonly Attribute[],
  locales: readonly Named[],
  channels: readonly Named[],
  catalogs: readonly Named[]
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
    ...(byChannel.length === 0
      ? []
      : rule.catalogs?.length
        ? rule.catalogs.map(code => labelOf(catalogs, code))
        : rule.channels.map(code => labelOf(channels, code)))
  ];
  return { names: varying.map(({ label }) => label).join(', '), places: places.join(', ') };
};

/**
 * Tries the rule as it stands in the form on some records, without saving anything, and shows
 * what it would change, what it leaves alone and where it cannot work out a value. Then counts the
 * same for all records. A record can be chosen to try instead. Of a check it shows the records that
 * fail.
 */
export const RulePreview = ({
  input,
  checks,
  entityTypeId,
  ruleId,
  code,
  attributes,
  locales,
  channels,
  catalogs,
  onProblems,
  onAddPairs
}: {
  input: NewRuleInput | null;
  /** Whether it is a check, also while it is unfinished */
  checks: boolean;
  entityTypeId: string;
  ruleId: string | undefined;
  code: string;
  attributes: readonly Attribute[];
  locales: readonly Named[];
  channels: readonly Named[];
  catalogs: readonly Named[];
  /** Told which actions could not be tried */
  onProblems: (problems: ActionProblem[]) => void;
  /** Adds values to the table that writes the attribute, to say what is written for them */
  onAddPairs: (attributeId: string, values: unknown[]) => void;
}) => {
  const workspace = useWorkspaceId();
  const [picking, setPicking] = useState(false);
  const request = () => ({
    workspace,
    entity_type_id: entityTypeId,
    rule: { ...input!, status: 'active' as const },
    ...(ruleId === undefined ? {} : { id: ruleId }),
    ...(/^[a-z][a-z0-9_]*$/.test(code) ? { code } : {})
  });
  const totals = useRuleTotals((after, signal) =>
    api.rules.previewTotals({ ...request(), ...(after === undefined ? {} : { after }) }, { signal })
  );
  const preview = useMutation({
    /** With a record, only that one is tried */
    mutationFn: (record: { id: string; title: string } | null) =>
      api.rules.preview({ ...request(), ...(record ? { entity_ids: [record.id] } : {}) }),
    onSuccess: ({ problem, action_problems }, record) => {
      onProblems(action_problems);
      if (record === null && problem === null) void totals.start();
    }
  });
  const chosen = preview.data ? preview.variables : null;
  const disabled = input === null || entityTypeId === '' || preview.isPending;
  const result = preview.data;
  const check = input?.check;
  const read =
    result?.records.length === 0 && input && !check && !chosen
      ? readAt(input, attributes, locales, channels, catalogs)
      : null;
  // Records there is nothing to say about are only counted
  const affected = (result?.records ?? []).filter(
    ({ changes, errors, skipped, failures }) =>
      changes.length + errors.length + skipped.length + failures.length > 0
  );
  const total = (count: (record: (typeof affected)[number]) => number) =>
    affected.reduce((sum, record) => sum + count(record), 0);
  const placeOf = (at: {
    attribute_id: string;
    locale: string;
    channel: string;
    catalog: string;
  }) =>
    [
      attributes.find(({ id }) => id === at.attribute_id)?.label ?? at.attribute_id,
      ...placeLabels(at, locales, channels, catalogs)
    ].join(' · ');
  const left = result?.problem === null ? result.action_problems : [];
  const without =
    input && !check && !chosen && affected.length > 0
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
          .map(place => placeLabels(place, locales, channels, catalogs).join(' · '))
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
          disabled={disabled}
          onClick={() => preview.mutate(null)}
        >
          {preview.isPending ? t('rules.previewRunning') : t('rules.previewRun')}
        </Button>
      </div>
      <p className={styles.muted}>
        {checks ? t('rules.checkPreviewHint') : t('rules.previewHint')}
      </p>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-expanded={picking}
          disabled={disabled}
          onClick={() => setPicking(!picking)}
        >
          {t('rules.recordChoose')}
        </Button>
      </div>
      {picking && !disabled && (
        <RecordPicker
          label={t('rules.recordToTry')}
          offers={record => record.entity_type_id === entityTypeId}
          onPick={({ id, title }) => {
            setPicking(false);
            preview.mutate({ id, title });
          }}
        />
      )}
      <RuleTotalsSummary
        status={totals.status}
        sum={totals.sum}
        error={totals.error}
        isCheck={check !== undefined}
        onCancel={totals.cancel}
      />
      {input && totals.sum && (
        <RuleUnpaired
          sum={totals.sum}
          actions={input.actions}
          attributes={attributes}
          onAdd={onAddPairs}
        />
      )}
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
      {result?.problem === null && chosen && (
        <>
          <h3 className={styles.subheading}>{t('rules.recordTried', { name: chosen.title })}</h3>
          {result.records.length === 0 && (
            <p className={styles.muted}>{t('rules.recordNotFound')}</p>
          )}
          {input &&
            result.records.map(record => (
              <RuleUnmet
                key={record.entity_id}
                record={record}
                filter={input.record_filter}
                entityTypeId={entityTypeId}
                locales={locales}
                channels={channels}
                catalogs={catalogs}
                forCatalogs={(input.catalogs?.length ?? 0) > 0}
              />
            ))}
          {result.records.some(({ matches }) => matches) && affected.length === 0 && (
            <p className={styles.muted}>
              {check ? t('rules.recordPasses') : t('rules.recordNoChanges')}
            </p>
          )}
        </>
      )}
      {result?.restricted && <p className={styles.muted}>{t('rules.previewRestricted')}</p>}
      {result?.problem === null && !chosen && affected.length === 0 && (
        <p className={styles.muted}>
          {check
            ? t('rules.checkNoFailures')
            : result.records.length === 0
              ? t('rules.previewNoRecords')
              : t('rules.previewNoChanges')}
        </p>
      )}
      {result?.problem === null && read && (
        <p className={styles.muted}>{t('rules.previewReadAt', read)}</p>
      )}
      {result?.truncated && (
        <p className={styles.muted}>{t('rules.previewTruncated', { count: RULE_PREVIEW_SCAN })}</p>
      )}
      {check && affected.length > 0 && (
        <RuleCheckRecords
          records={affected}
          requirement={check.requirement}
          entityTypeId={entityTypeId}
          locales={locales}
          channels={channels}
        />
      )}
      {result && !check && affected.length > 0 && (
        <>
          {!chosen && (
            <p className={styles.muted}>
              {t('rules.previewSummary', {
                records: result.records.length,
                changes: total(({ changes }) => changes.length),
                errors: total(({ errors }) => errors.length),
                skipped: total(({ skipped }) => skipped.length)
              })}
            </p>
          )}
          {without.length > 0 && (
            <p className={styles.muted}>
              {t('rules.previewNothingFor', { places: without.join(', ') })}
            </p>
          )}
          <RulePreviewRecords records={affected} placeOf={placeOf} />
        </>
      )}
    </section>
  );
};
