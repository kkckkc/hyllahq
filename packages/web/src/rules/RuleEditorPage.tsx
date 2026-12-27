import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { type Rule, RULE_CODE_MAX, type RuleMode } from '@hyllahq/api-types/rulesContract';
import { MAX_FILTER_CONDITIONS } from '@hyllahq/api-types/recordFilter';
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
import { ConditionEditor } from '../criteria/ConditionEditor';
import {
  type ConditionRow,
  replaceRow,
  rowAbout,
  testsFor,
  withEmptyRow,
  withoutRow,
  withTest
} from '../criteria/conditionRows';
import { fieldLabel } from '../criteria/ConditionControls';
import { channelsQuery, entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { relativeTime } from '../catalog/relativeTime';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { ConfirmDialog } from '../lib/ConfirmDialog';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { Choice, identified } from './Choice';
import {
  draftOf,
  newDraft,
  type RuleDraft,
  ruleOf,
  testsOf,
  unfinishedOf,
  withAttribute,
  writtenBy
} from './ruleDraft';
import styles from './RuleEditorPage.module.css';
import { type ActionProblem, RulePreview } from './RulePreview';
import { ruleActivityQuery, rulesKey, rulesQuery } from './ruleQueries';
import { RuleActions } from './RuleActions';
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

const modeHint = (mode: RuleMode) =>
  ({
    fill_once: t('rules.modeFillOnceHint'),
    fill_empty: t('rules.modeFillEmptyHint'),
    overwrite: t('rules.modeOverwriteHint'),
    keep_in_sync: t('rules.modeKeepInSyncHint')
  })[mode];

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
    <FieldsetLegend>{legend}</FieldsetLegend>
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
      {held && rule.status !== 'draft' && (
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
  channels
}: {
  /** Null to create a new rule */
  rule: Rule | null;
  attributes: Attribute[];
  entityTypes: EntityType[];
  locales: Locale[];
  channels: Channel[];
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useState<RuleDraft>(() => {
    const starting = startingScopes(locales, channels);
    return rule ? draftOf(rule, attributes, starting) : newDraft(starting);
  });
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
  const { setStatus, removeValues } = useRuleStatus();
  const [emptying, setEmptying] = useState(false);
  const activity = useQuery({ ...ruleActivityQuery(workspace), enabled: isPaused });
  const holdsValues = (activity.data?.find(({ rule_id }) => rule_id === rule?.id)?.values ?? 0) > 0;
  const placed = !adminOnly && draft.entityTypeId !== '' && code !== '';
  const complete = !adminOnly && input !== null && draft.entityTypeId !== '' && code !== '';

  const usable = attributes.filter(attribute => !attribute.archived);
  const conditionFields = [
    {
      label: t('conditions.groupProduct'),
      choices:
        (families.data?.length ?? 0) > 1
          ? [{ field: 'family' as const, label: fieldLabel('family') }]
          : []
    },
    {
      label: t('conditions.groupAttributes'),
      choices: usable.map(({ id, label }) => ({
        field: 'attribute' as const,
        attributeId: id,
        label
      }))
    }
  ];
  const changeCondition = (key: number, next: (row: ConditionRow) => ConditionRow) => {
    const row = draft.conditions.find(one => one.key === key);
    if (row) change({ conditions: replaceRow(draft.conditions, next(row)) });
  };
  const written = writtenBy(draft.actions, attributes);
  // One that has nothing chosen yet can still get an attribute that varies
  const open = written.length < draft.actions.length;
  const byLocale = open || written.some(({ localizable }) => localizable);
  const byChannel = open || written.some(({ scopable }) => scopable);
  const asked = draft.conditions.map(({ attributeId }) => attributeId);
  const { fixed } = conditionReads(asked, undefined, attributes);
  const localeItems = scopeItems(locales, draft.locales);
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
          {isPaused ? t('rules.pausedHint') : t('rules.updatedInBackground')}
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

          <section aria-label={t('rules.rowFor')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowFor')}</h2>
            <div className={styles.content}>
              {!byLocale ? (
                <p className={styles.note}>
                  {written.length === 1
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
              {!byChannel ? (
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
              {(byLocale || byChannel) && <p className={styles.note}>{t('rules.forHint')}</p>}
            </div>
          </section>

          <section aria-label={t('rules.rowWhen')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowWhen')}</h2>
            <div className={styles.content}>
              <div className={styles.sentence}>
                <span>{t('rules.recordsOfType')}</span>
                <Choice
                  inline
                  label={t('rules.entityType')}
                  items={identified(entityTypes)}
                  value={draft.entityTypeId}
                  disabled={rule !== null}
                  onChange={entityTypeId =>
                    change({
                      entityTypeId,
                      // Another type has other families
                      conditions: draft.conditions.filter(({ field }) => field !== 'family')
                    })
                  }
                />
                <span>{t('rules.thatMatch')}</span>
                <Segments
                  label={t('conditions.match')}
                  options={[
                    { value: 'all', label: t('conditions.matchAll') },
                    { value: 'any', label: t('conditions.matchAny') }
                  ]}
                  value={draft.match}
                  onChange={match => change({ match })}
                />
                <span>{t('conditions.matchOf')}</span>
              </div>
              <ConditionEditor
                inline
                rows={draft.conditions}
                noneText={t('rules.conditionsNone')}
                maxRows={MAX_FILTER_CONDITIONS}
                attributes={attributes}
                // The values to choose from are those of the entity type
                groupsOf={() => (draft.entityTypeId === '' ? [] : conditionFields)}
                testsOf={(row, attribute) => (attribute ? testsOf(attribute) : testsFor(row.field))}
                contextOf={() => ({
                  entityTypeId: draft.entityTypeId,
                  families: families.data ?? [],
                  facetFilter: {},
                  countValues: false,
                  placed: false
                })}
                onAdd={() => change({ conditions: withEmptyRow(draft.conditions) })}
                onRemove={key => change({ conditions: withoutRow(draft.conditions, key) })}
                onField={(key, { field, attributeId }) => {
                  const attribute = attributes.find(({ id }) => id === attributeId);
                  changeCondition(key, row =>
                    attribute ? withAttribute(row, attribute) : rowAbout(key, field)
                  );
                }}
                onTest={(key, test) => changeCondition(key, row => withTest(row, test))}
                onAsked={(key, asked) =>
                  changeCondition(key, row => ({ ...row, asked: { ...row.asked, ...asked } }))
                }
                onValue={(key, value) => changeCondition(key, row => ({ ...row, value }))}
              />
              {fixed.length > 0 && (byLocale || byChannel) && (
                <p className={styles.note}>
                  {t('rules.conditionsFixed', { names: labels(fixed) })}
                </p>
              )}
              <p className={styles.note}>
                {t('rules.conditionsJudged')}{' '}
                {t(draft.output === 'propose' ? 'rules.unmatchedProposes' : 'rules.unmatchedLoses')}
              </p>
            </div>
          </section>

          <section aria-label={t('rules.rowThen')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowThen')}</h2>
            <div className={styles.content}>
              <RuleActions
                actions={draft.actions}
                attributes={attributes}
                locales={locales}
                channels={channels}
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
                  <p className={styles.note}>{modeHint(draft.mode)}</p>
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
                {t(
                  draft.output === 'propose' ? 'rules.outputProposeHint' : 'rules.outputWriteHint'
                )}
              </p>
            </div>
          </section>
        </div>

        <div className={styles.preview}>
          <RulePreview
            key={inputKey}
            input={adminOnly ? null : input}
            entityTypeId={draft.entityTypeId}
            ruleId={rule?.id}
            code={code}
            attributes={attributes}
            locales={locales}
            channels={channels}
            onProblems={refuse}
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
        {rule?.status === 'active' && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            disabled={adminOnly || setStatus.isPending || save.isPending}
            title={t('rules.pauseHint')}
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
export const RuleEditorPage = ({ code }: { code?: string }) => {
  const workspace = useWorkspaceId();
  const rules = useQuery(rulesQuery(workspace));
  // The draft of a rule is read with its attribute, so the form waits for them
  const attributes = useQuery(attributesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  // A new rule starts with every language and channel
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const failure =
    rules.error ?? attributes.error ?? entityTypes.error ?? locales.error ?? channels.error;
  if (failure) {
    return (
      <p className={editorStyles.message} role="alert">
        {errorMessage(failure)}
      </p>
    );
  }
  if (!rules.data || !attributes.data || !entityTypes.data || !locales.data || !channels.data) {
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
    />
  );
};
