import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Catalog } from '@hyllahq/api-types/catalogsContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import {
  NIGHTLY_RULES_TIME,
  type Rule,
  RULE_CODE_MAX,
  type RuleMode,
  type RuleRunTime,
  ruleRunTimes
} from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import editorStyles from '../attributes/AttributeEditorPage.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { catalogsQuery } from '../catalogs/catalogQueries';
import { channelsQuery, entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { relativeTime } from '../catalog/relativeTime';
import { format, t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { Choice, identified } from './Choice';
import {
  type CatalogDefaultStart,
  draftOf,
  fitsCatalogs,
  newDraft,
  readByCheck,
  type RuleDraft,
  ruleOf,
  unfinishedOf,
  withStart,
  withValuesToPair,
  writtenBy
} from './ruleDraft';
import styles from './RuleEditorPage.module.css';
import { type ActionProblem, RulePreview } from './RulePreview';
import { isUnderWay, ruleActivityQuery, rulesKey, rulesQuery } from './ruleQueries';
import { RuleActions } from './RuleActions';
import { RuleConditions } from './RuleConditions';
import { isCheck, runsLabel } from './ruleLabels';
import { RuleOutcome } from './RuleOutcome';
import { precedenceNotes } from './rulePrecedence';
import { RuleLastRun } from './RuleLastRun';
import { RulePrecedenceNotes } from './RulePrecedenceNotes';
import { conditionReads, scopeItems, startingScopes } from './ruleScopes';
import statusStyles from './RuleStatus.module.css';
import { RuleStatusBadge } from './RuleStatusBadge';
import { Segments } from './Segments';
import { useRuleStatus } from './useRuleStatus';

const modeLabel = (mode: RuleMode) =>
  ({
    fill_once: t('rules.modeFillOnce'),
    fill_empty: t('rules.modeFillEmpty'),
    overwrite: t('rules.modeOverwrite'),
    keep_in_sync: t('rules.modeKeepInSync')
  })[mode];

const modeHint = (mode: RuleMode, runs: RuleRunTime) =>
  ({
    fill_once: t('rules.modeFillOnceHint'),
    fill_empty: t('rules.modeFillEmptyHint'),
    overwrite: t(runs === 'on_change' ? 'rules.modeOverwriteHint' : 'rules.modeOverwriteLaterHint'),
    keep_in_sync: t('rules.modeKeepInSyncHint')
  })[mode];

/** When the rules run tonight, to be shown in the time zone of the user */
const nightlyAt = () => `${new Date().toISOString().slice(0, 10)}T${NIGHTLY_RULES_TIME}:00Z`;

const runsHint = (runs: RuleRunTime) =>
  ({
    on_change: t('rules.runsOnChangeHint'),
    nightly: t('rules.runsNightlyHint', { time: format().time(nightlyAt()) }),
    manual: t('rules.runsManualHint')
  })[runs];

/** What saving a rule that writes does to the records there are. */
const savedHint = (runs: RuleRunTime) =>
  ({
    on_change: t('rules.updatedInBackground'),
    nightly: t('rules.savedNightly'),
    manual: t('rules.savedManual')
  })[runs];

/** What a rule can overwrite; keeping in sync is only for rules that already do. */
const modesFor = (saved: RuleMode | undefined, isAdmin: boolean): RuleMode[] => [
  'fill_once',
  'fill_empty',
  ...(isAdmin || saved === 'overwrite' ? (['overwrite'] as const) : []),
  ...(saved === 'keep_in_sync' ? (['keep_in_sync'] as const) : [])
];

const labels = (attributes: readonly Attribute[]) =>
  attributes.map(({ label }) => label).join(', ');

const Choices = ({
  legend,
  items,
  chosen,
  onChange
}: {
  legend: string;
  items: { value: string; label: string }[];
  chosen: string[];
  onChange: (chosen: string[]) => void;
}) => (
  <Fieldset className={styles.scopes}>
    <FieldsetLegend className={styles.scopesLegend}>{legend}</FieldsetLegend>
    {items.map(item => (
      <Checkbox
        key={item.value}
        checked={chosen.includes(item.value)}
        onCheckedChange={checked =>
          onChange(checked ? [...chosen, item.value] : chosen.filter(value => value !== item.value))
        }
      >
        {item.label}
      </Checkbox>
    ))}
    {items.length > 1 && (
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() =>
          onChange(chosen.length === items.length ? [] : items.map(({ value }) => value))
        }
      >
        {chosen.length === items.length ? t('rules.selectNone') : t('rules.selectAll')}
      </Button>
    )}
  </Fieldset>
);

/** Where a saved rule is in its life, who changed it, and what it holds and last did. */
const RuleFacts = ({ rule }: { rule: Rule }) => {
  const workspace = useWorkspaceId();
  const activity = useQuery(ruleActivityQuery(workspace));
  const held = activity.data?.find(({ rule_id }) => rule_id === rule.id);
  const when = relativeTime(rule.updated_at);
  return (
    <div className={statusStyles.facts}>
      <RuleStatusBadge status={rule.status} />
      <span>
        {rule.updated_by
          ? t('rules.changedBy', { name: rule.updated_by.name, when })
          : t('rules.changed', { when })}
      </span>
      {held && rule.status !== 'draft' && !isCheck(rule) && (
        <span>{t('rules.valuesHeld', { count: held.values })}</span>
      )}
      {held?.last_run && (
        <span title={t('rules.lastRunHint')}>
          {t('rules.lastRun')}: <RuleLastRun rule={rule} run={held.last_run} />
        </span>
      )}
    </div>
  );
};

const Editor = ({
  rule,
  attributes,
  entityTypes,
  locales,
  channels,
  catalogs,
  start
}: {
  /** Null to create a new rule */
  rule: Rule | null;
  attributes: Attribute[];
  entityTypes: EntityType[];
  locales: Locale[];
  channels: Channel[];
  catalogs: Catalog[];
  /** What a new rule was asked for */
  start: CatalogDefaultStart;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // The form as it was opened
  const [opened] = useState<RuleDraft>(() => {
    const starting = startingScopes(locales, channels);
    return rule ? draftOf(rule, attributes, starting) : withStart(newDraft(starting), start);
  });
  const [draft, setDraft] = useState(opened);
  const { code: wholeCode, setCode, locked } = useCodeDraft(draft.name, rule?.code);
  // One suggested from a long name can be longer than a rule allows
  const code = wholeCode.slice(0, RULE_CODE_MAX);
  const change = (next: Partial<RuleDraft>) => {
    setDraft(current => ({ ...current, ...next }));
    // What was refused is no longer what the form says
    if (save.isError) save.reset();
  };
  const families = useQuery({
    ...familiesQuery(workspace, draft.entityTypeId),
    enabled: draft.entityTypeId !== ''
  });
  const input = ruleOf(draft, attributes);
  const isAdmin = useCan('members.manage');
  // The server refuses any change to it, also to another mode
  const adminOnly = rule?.mode === 'overwrite' && !isAdmin;
  const unfinished = unfinishedOf(draft, attributes);
  // Only a rule that was never activated is a draft
  const isDraft = rule === null || rule.status === 'draft';
  const isPaused = rule?.status === 'paused';
  const { setStatus, removeValues, run } = useRuleStatus();
  const [emptying, setEmptying] = useState(false);
  const activity = useQuery({ ...ruleActivityQuery(workspace), enabled: rule !== null });
  const held = activity.data?.find(({ rule_id }) => rule_id === rule?.id);
  const holdsValues = (held?.values ?? 0) > 0;
  const underWay = held !== undefined && isUnderWay(held);
  const placed = !adminOnly && draft.entityTypeId !== '' && code !== '';
  const complete = !adminOnly && input !== null && draft.entityTypeId !== '' && code !== '';

  const written = writtenBy(draft.actions, attributes);
  // One that has nothing chosen yet can still get an attribute that varies
  const open = written.length < draft.actions.length;
  const { checks } = draft;
  // A check is for channels, and is judged once for all languages unless something it reads varies
  const byLocale = checks
    ? readByCheck(draft, attributes).some(({ localizable }) => localizable)
    : open || written.some(({ localizable }) => localizable);
  const byChannel = checks || open || written.some(({ scopable }) => scopable);
  const asked = draft.conditions.map(({ attributeId }) => attributeId);
  const { fixed } = conditionReads(asked, undefined, attributes);
  const localeItems = scopeItems(locales, draft.locales);
  const catalogItems = scopeItems(catalogs, draft.catalogs);
  // Once it is for catalogs, that can always be taken back
  const { forCatalogs } = draft;
  const canBeForCatalogs = forCatalogs || fitsCatalogs(draft.actions, attributes);
  const channelItems = scopeItems(channels, draft.channels);
  const hasDefault = draft.actions.some(({ kind }) => kind === 'default');
  const onlyDefaults = draft.actions.every(({ kind }) => kind === 'default');

  const precedence = precedenceNotes(
    code,
    draft.mode,
    draft.actions.flatMap(({ kind, attributeId }) => {
      const attribute = attributes.find(({ id }) => id === attributeId);
      return attribute ? [{ attribute, isDefault: kind === 'default' }] : [];
    })
  ).filter(
    // The same attribute may be chosen twice while the rule is being filled in
    (note, index, all) => all.findIndex(other => other.attribute === note.attribute) === index
  );

  const inputKey = JSON.stringify(input);
  const isChanged = inputKey !== JSON.stringify(ruleOf(opened, attributes));
  // What the server said of the actions, for as long as the rule is as it was then
  const [refused, setRefused] = useState<{ input: string; problems: ActionProblem[] } | null>(null);
  const refuse = (problems: ActionProblem[]) => setRefused({ input: inputKey, problems });
  // Said on the action when it is the reason nothing of the rule can be applied
  const problem = rule?.actions.some(action => action.problem === rule.problem)
    ? null
    : rule?.problem;

  const leave = () => navigate({ to: '/$workspace/rules', params: { workspace } });

  const save = useMutation({
    mutationFn: (status: Rule['status']) => {
      const place = { workspace, code, entity_type_id: draft.entityTypeId };
      if (status === 'draft') {
        return rule
          ? api.rules.updateDraft({ workspace, id: rule.id, draft: unfinished! })
          : api.rules.createDraft({ ...place, draft: unfinished! });
      }
      const whole = { ...input!, status };
      return rule
        ? api.rules.update({ workspace, id: rule.id, rule: whole })
        : api.rules.create({ ...place, rule: whole });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: rulesKey(workspace) });
      await leave();
    },
    onError: error =>
      refuse(
        (error as { data?: { action_problems?: ActionProblem[] } }).data?.action_problems ?? []
      )
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // A draft becomes active; another rule stays what it is
    if (complete) save.mutate(isPaused ? 'paused' : 'active');
  };

  return (
    <form className={`${editorStyles.page} ${styles.page}`} onSubmit={submit}>
      <header className={editorStyles.head}>
        <div className={editorStyles.eyebrow}>
          <Link to="/$workspace/rules" params={{ workspace }}>
            {t('rules.title')}
          </Link>{' '}
          / {rule ? rule.name : t('rules.new')}
        </div>
        <h1 className={editorStyles.title}>{rule ? rule.name : t('rules.newRule')}</h1>
        <p className={editorStyles.subtitle}>
          {checks
            ? isPaused
              ? t('rules.checkPausedHint')
              : t('rules.checkedInBackground')
            : isPaused
              ? t('rules.pausedHint')
              : savedHint(draft.runs)}
        </p>
        {rule && <RuleFacts rule={rule} />}
      </header>

      <div className={styles.body}>
        <div className={styles.definition}>
          {problem && <p className={editorStyles.error}>{problem}</p>}
          {adminOnly && <p className={styles.note}>{t('rules.adminOnly')}</p>}
          <div className={styles.identity}>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                maxLength={100}
                value={draft.name}
                onChange={event => change({ name: event.target.value })}
              />
            </Field>
            <CodeField
              code={code}
              locked={locked}
              lockedHint={false}
              maxLength={RULE_CODE_MAX}
              onChange={setCode}
            />
          </div>

          <section aria-label={t('rules.rowType')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowType')}</h2>
            <div className={styles.content}>
              <Segments
                label={t('rules.rowType')}
                options={[
                  { value: 'write', label: t('rules.doesWrite') },
                  { value: 'check', label: t('rules.doesCheck') }
                ]}
                value={checks ? 'check' : 'write'}
                disabled={!isDraft}
                onChange={does => change({ checks: does === 'check' })}
              />
              <p className={styles.note}>
                {checks ? t('rules.doesCheckHint') : t('rules.doesWriteHint')}{' '}
                {t('rules.doesFixed')}
              </p>
            </div>
          </section>

          <section aria-label={t('rules.rowFor')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowFor')}</h2>
            <div className={styles.content}>
              {!byLocale ? (
                <p className={styles.note}>
                  {checks
                    ? t('rules.checkWithoutLocales')
                    : written.length === 1
                      ? t('rules.targetWithoutLocales', { name: labels(written) })
                      : t('rules.targetsWithoutLocales')}
                </p>
              ) : (
                localeItems.length > 0 && (
                  <Choices
                    legend={t('rules.locales')}
                    items={localeItems}
                    chosen={draft.locales}
                    onChange={codes => change({ locales: codes })}
                  />
                )
              )}
              {!checks && catalogItems.length > 0 && (
                <>
                  <Segments
                    label={t('rules.forWhat')}
                    options={[
                      { value: 'channels', label: t('rules.channels') },
                      { value: 'catalogs', label: t('rules.catalogs') }
                    ]}
                    value={forCatalogs ? 'catalogs' : 'channels'}
                    disabled={!canBeForCatalogs}
                    onChange={next => change({ forCatalogs: next === 'catalogs' })}
                  />
                  {!canBeForCatalogs && (
                    <p className={styles.note}>{t('rules.catalogsOnlyDefaults')}</p>
                  )}
                </>
              )}
              {forCatalogs && !checks ? (
                <Choices
                  legend={t('rules.catalogs')}
                  items={catalogItems}
                  chosen={draft.catalogs}
                  onChange={codes => change({ catalogs: codes })}
                />
              ) : !byChannel ? (
                <p className={styles.note}>
                  {written.length === 1
                    ? t('rules.targetWithoutChannels', { name: labels(written) })
                    : t('rules.targetsWithoutChannels')}
                </p>
              ) : (
                channelItems.length > 0 && (
                  <Choices
                    legend={t('rules.channels')}
                    items={channelItems}
                    chosen={draft.channels}
                    onChange={codes => change({ channels: codes })}
                  />
                )
              )}
              {(byLocale || byChannel) && (
                <p className={styles.note}>
                  {checks
                    ? t('rules.checkForHint')
                    : forCatalogs
                      ? t('rules.forCatalogsHint')
                      : t('rules.forHint')}
                </p>
              )}
            </div>
          </section>

          <section aria-label={t('rules.rowWhen')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowWhen')}</h2>
            <div className={styles.content}>
              <RuleConditions
                lead={
                  <>
                    <span>{t('rules.recordsOfType')}</span>
                    <Choice
                      inline
                      label={t('rules.entityType')}
                      items={identified(entityTypes)}
                      value={draft.entityTypeId}
                      disabled={rule !== null}
                      onChange={entityTypeId => {
                        // Another type has other families
                        const kept = (rows: RuleDraft['conditions']) =>
                          rows.filter(({ field }) => field !== 'family');
                        change({
                          entityTypeId,
                          conditions: kept(draft.conditions),
                          requirement: {
                            ...draft.requirement,
                            conditions: kept(draft.requirement.conditions)
                          }
                        });
                      }}
                    />
                    <span>{t('rules.thatMatch')}</span>
                  </>
                }
                filter={draft}
                noneText={t('rules.conditionsNone')}
                entityTypeId={draft.entityTypeId}
                families={families.data ?? []}
                attributes={attributes}
                onChange={change}
              />
              {!checks && fixed.length > 0 && (byLocale || byChannel) && (
                <p className={styles.note}>
                  {t('rules.conditionsFixed', { names: labels(fixed) })}
                </p>
              )}
              {!checks && (
                <p className={styles.note}>
                  {t('rules.conditionsJudged')}{' '}
                  {draft.runs === 'on_change'
                    ? t(
                        draft.output === 'propose'
                          ? 'rules.unmatchedProposes'
                          : 'rules.unmatchedLoses'
                      )
                    : t(
                        draft.output === 'propose'
                          ? 'rules.unmatchedProposesLater'
                          : 'rules.unmatchedLosesLater'
                      )}
                </p>
              )}
            </div>
          </section>

          {checks ? (
            <>
              <section aria-label={t('rules.rowMustHold')} className={styles.section}>
                <h2 className={styles.heading}>{t('rules.rowMustHold')}</h2>
                <div className={styles.content}>
                  <RuleConditions
                    lead={<span>{t('rules.theyMeet')}</span>}
                    filter={draft.requirement}
                    noneText={t('rules.requirementNone')}
                    entityTypeId={draft.entityTypeId}
                    families={families.data ?? []}
                    attributes={attributes}
                    onChange={next => change({ requirement: { ...draft.requirement, ...next } })}
                  />
                  <p className={styles.note}>{t('rules.checkJudged')}</p>
                </div>
              </section>
              <section aria-label={t('rules.rowOtherwise')} className={styles.section}>
                <h2 className={styles.heading}>{t('rules.rowOtherwise')}</h2>
                <div className={styles.content}>
                  <RuleOutcome
                    severity={draft.severity}
                    message={draft.message}
                    onChange={change}
                  />
                </div>
              </section>
            </>
          ) : (
            <>
              <section aria-label={t('rules.rowThen')} className={styles.section}>
                <h2 className={styles.heading}>{t('rules.rowThen')}</h2>
                <div className={styles.content}>
                  <RuleActions
                    actions={draft.actions}
                    attributes={attributes}
                    locales={locales}
                    channels={channels}
                    ruleLocales={draft.locales}
                    forCatalogs={forCatalogs}
                    asked={asked}
                    problemOf={index =>
                      refused?.input === inputKey
                        ? refused.problems.find(({ action }) => action === index)?.message
                        : undefined
                    }
                    onChange={actions => change({ actions })}
                  />
                </div>
              </section>

              <section aria-label={t('rules.rowOverwrite')} className={styles.section}>
                <h2 className={styles.heading}>{t('rules.rowOverwrite')}</h2>
                <div className={styles.content}>
                  {!onlyDefaults && (
                    <>
                      <Segments
                        label={t('rules.rowOverwrite')}
                        options={modesFor(rule?.mode, isAdmin).map(mode => ({
                          value: mode,
                          label: modeLabel(mode)
                        }))}
                        value={draft.mode}
                        onChange={mode => change({ mode })}
                      />
                      <p className={styles.note}>{modeHint(draft.mode, draft.runs)}</p>
                    </>
                  )}
                  {hasDefault && <p className={styles.note}>{t('rules.modeDefaultHint')}</p>}
                  <RulePrecedenceNotes notes={precedence} />
                </div>
              </section>

              <section aria-label={t('rules.rowOutput')} className={styles.section}>
                <h2 className={styles.heading}>{t('rules.rowOutput')}</h2>
                <div className={styles.content}>
                  <Segments
                    label={t('rules.rowOutput')}
                    options={[
                      { value: 'write', label: t('rules.outputWrite') },
                      { value: 'propose', label: t('rules.outputPropose') }
                    ]}
                    value={draft.output}
                    onChange={output => change({ output })}
                  />
                  <p className={styles.note}>
                    {draft.runs === 'on_change'
                      ? t(
                          draft.output === 'propose'
                            ? 'rules.outputProposeHint'
                            : 'rules.outputWriteHint'
                        )
                      : t(
                          draft.output === 'propose'
                            ? 'rules.outputProposeLaterHint'
                            : 'rules.outputWriteLaterHint'
                        )}
                  </p>
                </div>
              </section>

              <section aria-label={t('rules.rowRuns')} className={styles.section}>
                <h2 className={styles.heading}>{t('rules.rowRuns')}</h2>
                <div className={styles.content}>
                  <Segments
                    label={t('rules.rowRuns')}
                    options={ruleRunTimes.map(runs => ({ value: runs, label: runsLabel(runs) }))}
                    value={draft.runs}
                    onChange={runs => change({ runs })}
                  />
                  <p className={styles.note}>
                    {runsHint(draft.runs)}
                    {draft.runs !== 'on_change' &&
                      draft.output === 'write' &&
                      (hasDefault || draft.mode === 'fill_once' || draft.mode === 'fill_empty') &&
                      ` ${t('rules.runsGivesWay')}`}
                  </p>
                </div>
              </section>
            </>
          )}
        </div>

        <div className={styles.preview}>
          <RulePreview
            key={inputKey}
            input={adminOnly ? null : input}
            checks={checks}
            entityTypeId={draft.entityTypeId}
            ruleId={rule?.id}
            code={code}
            attributes={attributes}
            locales={locales}
            channels={channels}
            catalogs={catalogs}
            onProblems={refuse}
            onAddPairs={(attributeId, values) =>
              change({ actions: withValuesToPair(draft.actions, attributeId, values, attributes) })
            }
          />
        </div>
      </div>

      <footer className={editorStyles.footer}>
        <div className={editorStyles.summary}>
          {save.error && (
            <p className={editorStyles.error} role="alert">
              {errorMessage(save.error)}
            </p>
          )}
          {setStatus.error && (
            <p className={editorStyles.error} role="alert">
              {errorMessage(setStatus.error)}
            </p>
          )}
          {run.error && (
            <p className={editorStyles.error} role="alert">
              {errorMessage(run.error)}
            </p>
          )}
          {isDraft && placed && draft.name.trim() !== '' && !unfinished && (
            <p className={editorStyles.error}>{t('rules.draftUnreadable')}</p>
          )}
        </div>
        <Button type="button" variant="ghost" tone="neutral" onClick={() => leave()}>
          {t('common.cancel')}
        </Button>
        {isDraft && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            disabled={!placed || !unfinished || save.isPending}
            onClick={() => save.mutate('draft')}
          >
            {t('rules.saveDraft')}
          </Button>
        )}
        {rule?.status === 'active' && !checks && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            disabled={
              adminOnly || isChanged || !held || underWay || run.isPending || save.isPending
            }
            title={
              isChanged
                ? t('rules.runNowUnsaved')
                : underWay
                  ? t('rules.runNowBusy')
                  : t('rules.runNowHint')
            }
            onClick={() => run.mutate(rule.id)}
          >
            {t('rules.runNow')}
          </Button>
        )}
        {rule?.status === 'active' && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            disabled={adminOnly || setStatus.isPending || save.isPending}
            title={checks ? t('rules.checkPauseHint') : t('rules.pauseHint')}
            onClick={() => setStatus.mutate({ id: rule.id, status: 'paused' })}
          >
            {t('rules.pause')}
          </Button>
        )}
        {isPaused && holdsValues && (
          <Button
            type="button"
            variant="outline"
            tone="danger"
            disabled={adminOnly || save.isPending}
            onClick={() => {
              removeValues.reset();
              setEmptying(true);
            }}
          >
            {t('rules.removeValues')}
          </Button>
        )}
        {isPaused && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            disabled={!complete || save.isPending}
            onClick={() => save.mutate('active')}
          >
            {t('rules.resume')}
          </Button>
        )}
        <Button type="submit" disabled={!complete || save.isPending || setStatus.isPending}>
          {isDraft ? t('rules.activate') : t('common.save')}
        </Button>
      </footer>
      <ConfirmDialog
        open={emptying}
        title={t('rules.removeValuesOf', { name: rule?.name })}
        description={t('rules.removeValuesWarning')}
        error={removeValues.error ? errorMessage(removeValues.error) : undefined}
        pending={removeValues.isPending}
        confirmLabel={t('rules.removeValues')}
        onConfirm={() =>
          rule && removeValues.mutate(rule.id, { onSuccess: () => setEmptying(false) })
        }
        onClose={() => setEmptying(false)}
      />
    </form>
  );
};

/** Creates a rule, or shows and edits the one with `code`. */
export const RuleEditorPage = ({
  code,
  start = {}
}: {
  code?: string;
  /** What a new rule was asked for */
  start?: CatalogDefaultStart;
}) => {
  const workspace = useWorkspaceId();
  const rules = useQuery(rulesQuery(workspace));
  // The draft of a rule is read with its attribute, so the form waits for them
  const attributes = useQuery(attributesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  // A new rule starts with every language and channel
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const catalogs = useQuery(catalogsQuery(workspace));
  const failure =
    rules.error ??
    attributes.error ??
    entityTypes.error ??
    locales.error ??
    channels.error ??
    catalogs.error;
  if (failure) {
    return (
      <p className={editorStyles.message} role="alert">
        {errorMessage(failure)}
      </p>
    );
  }
  if (
    !rules.data ||
    !attributes.data ||
    !entityTypes.data ||
    !locales.data ||
    !channels.data ||
    !catalogs.data
  ) {
    return null;
  }
  const rule = rules.data.find(candidate => candidate.code === code) ?? null;
  if (code !== undefined && !rule) {
    return (
      <p className={editorStyles.message}>
        {t('rules.doesNotExist')}{' '}
        <Link to="/$workspace/rules" params={{ workspace }}>
          {t('rules.backToRules')}
        </Link>
      </p>
    );
  }
  // A fresh form for each rule
  return (
    <Editor
      key={code ?? ''}
      rule={rule}
      attributes={attributes.data}
      entityTypes={entityTypes.data}
      locales={locales.data}
      channels={channels.data}
      catalogs={catalogs.data}
      start={start}
    />
  );
};
