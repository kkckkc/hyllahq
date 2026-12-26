import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { NON_TEMPLATE_TYPES } from '@hyllahq/api-types/channelMappings';
import { FormulaError, parseFormula } from '@hyllahq/api-types/ruleFormula';
import {
  type Rule,
  RULE_CODE_MAX,
  ruleKinds,
  type RuleMode,
  ruleModes
} from '@hyllahq/api-types/rulesContract';
import { MAX_FILTER_CONDITIONS } from '@hyllahq/api-types/recordFilter';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { type FormEvent, useState } from 'react';
import editorStyles from '../attributes/AttributeEditorPage.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { draftFromValue } from '../catalog/valueDraft';
import { ValueInput } from '../catalog/ValueInput';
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
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { Choice } from './Choice';
import { draftOf, newDraft, type RuleDraft, ruleOf, testsOf, withAttribute } from './ruleDraft';
import styles from './RuleEditorPage.module.css';
import { RulePreview } from './RulePreview';
import { rulesQuery } from './ruleQueries';
import { conditionReads, scopeItems, startingScopes } from './ruleScopes';
import { Segments } from './Segments';

const TARGET_TYPES: Partial<Record<RuleDraft['kind'], string[]>> = {
  derive: ['text', 'rich_text'],
  calculate: ['number', 'measurement', 'price']
};

/** The currencies a price attribute accepts; none when it accepts any, or is not a price */
const currenciesOf = (attribute: Attribute | undefined) =>
  attribute?.type === 'price' ? (attribute.config.currencies ?? []) : [];

/** How a formula reads each attribute it can use */
const formulaInputOf = (attribute: Attribute) => {
  if (attribute.type === 'number') return `{${attribute.code}}`;
  if (attribute.type === 'measurement') {
    const unit = (attribute.config as { default_unit?: string }).default_unit;
    return unit === undefined ? `{${attribute.code}}` : `{${attribute.code}:${unit}}`;
  }
  if (attribute.type === 'price') {
    return `{${attribute.code}:${currenciesOf(attribute)[0] ?? 'EUR'}}`;
  }
  return null;
};

/** Where the formula cannot be read, or null when it can */
const formulaError = (formula: string) => {
  if (formula.trim() === '') return null;
  try {
    parseFormula(formula);
    return null;
  } catch (error) {
    if (error instanceof FormulaError) {
      return t('rules.formulaInvalid', { position: error.position + 1 });
    }
    throw error;
  }
};

const kindLabel = (kind: (typeof ruleKinds)[number]) =>
  ({
    default: t('rules.kindDefault'),
    copy: t('rules.kindCopy'),
    derive: t('rules.kindDerive'),
    calculate: t('rules.kindCalculate')
  })[kind];

const modeLabel = (mode: RuleMode) =>
  ({ fill_empty: t('rules.modeFillEmpty'), keep_in_sync: t('rules.modeKeepInSync') })[mode];

const modeHint = (mode: RuleMode) =>
  ({
    fill_empty: t('rules.modeFillEmptyHint'),
    keep_in_sync: t('rules.modeKeepInSyncHint')
  })[mode];

/** Stands for the language or channel the rule runs for; no code has a * in it */
const SAME = '*same';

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

/** Which one language or channel a copy reads, or the one the rule runs for. */
const CopyScope = ({
  label,
  items,
  value,
  follows,
  onChange
}: {
  label: string;
  items: { value: string; label: string }[];
  value: string | null;
  /** Whether what is written varies by it, so that each can be copied from itself */
  follows: boolean;
  onChange: (value: string | null) => void;
}) => (
  <Choice
    label={label}
    items={follows ? [{ value: SAME, label: t('rules.sameAsRule') }, ...items] : items}
    value={value ?? (follows ? SAME : '')}
    onChange={next => onChange(next === SAME ? null : next)}
  />
);

const identified = (items: readonly { id: string; label: string }[] | undefined) =>
  (items ?? []).map(item => ({ value: item.id, label: item.label }));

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
  const change = (next: Partial<RuleDraft>) => setDraft(current => ({ ...current, ...next }));
  const families = useQuery({
    ...familiesQuery(workspace, draft.entityTypeId),
    enabled: draft.entityTypeId !== ''
  });
  const input = ruleOf(draft, attributes);
  const complete = input !== null && draft.entityTypeId !== '' && code !== '';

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
  const target = attributes.find(attribute => attribute.id === draft.attributeId);
  const reads = conditionReads(
    draft.conditions.map(({ attributeId }) => attributeId),
    target,
    attributes
  );
  const localeItems = scopeItems(locales, draft.locales);
  const channelItems = scopeItems(channels, draft.channels);
  const targetTypes = TARGET_TYPES[draft.kind];
  const targets = targetTypes
    ? usable.filter(attribute => targetTypes.includes(attribute.type))
    : usable;
  const accepted = currenciesOf(target);
  // One that is no longer accepted stays in the list, so that it can be seen and changed
  const currencies = [...new Set(draft.currency === '' ? accepted : [...accepted, draft.currency])];
  const sources = usable.filter(attribute => attribute.type === target?.type);
  const from = attributes.find(attribute => attribute.id === draft.fromAttributeId);
  const placeholders = usable
    .filter(attribute => !NON_TEMPLATE_TYPES.includes(attribute.type))
    .map(attribute => `{${attribute.code}}`);
  const formulaInputs = usable.flatMap(attribute => formulaInputOf(attribute) ?? []);
  const formulaProblem = draft.kind === 'calculate' ? formulaError(draft.formula) : null;

  const leave = () => navigate({ to: '/$workspace/rules', params: { workspace } });

  const save = useMutation({
    mutationFn: () =>
      rule
        ? api.rules.update({ workspace, id: rule.id, rule: input! })
        : api.rules.create({
            workspace,
            code,
            entity_type_id: draft.entityTypeId,
            rule: input!
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['rules', workspace] });
      await leave();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (complete) save.mutate();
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
        <p className={editorStyles.subtitle}>{t('rules.updatedInBackground')}</p>
      </header>

      <div className={styles.body}>
        <div className={styles.definition}>
          {rule?.problem && <p className={editorStyles.error}>{rule.problem}</p>}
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
          <Switch
            size="sm"
            checked={draft.enabled}
            onCheckedChange={enabled => change({ enabled })}
          >
            {t('rules.enabled')}
          </Switch>

          <section aria-label={t('rules.rowFor')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowFor')}</h2>
            <div className={styles.content}>
              {target && !target.localizable ? (
                <p className={styles.note}>
                  {t('rules.targetWithoutLocales', { name: target.label })}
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
              {target && !target.scopable ? (
                <p className={styles.note}>
                  {t('rules.targetWithoutChannels', { name: target.label })}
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
              {(!target || target.localizable || target.scopable) && (
                <p className={styles.note}>{t('rules.forHint')}</p>
              )}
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
              {target && reads.unreadable.length > 0 && (
                <p className={editorStyles.error} role="alert">
                  {t('rules.conditionsUnreadable', {
                    names: labels(reads.unreadable),
                    target: target.label
                  })}
                </p>
              )}
              {reads.fixed.length > 0 && (!target || target.localizable || target.scopable) && (
                <p className={styles.note}>
                  {t('rules.conditionsFixed', { names: labels(reads.fixed) })}
                </p>
              )}
              <p className={styles.note}>{t('rules.conditionsJudged')}</p>
            </div>
          </section>

          <section aria-label={t('rules.rowThen')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowThen')}</h2>
            <div className={styles.card}>
              <div className={styles.sentence}>
                <Choice
                  inline
                  label={t('rules.kind')}
                  items={ruleKinds.map(kind => ({ value: kind, label: kindLabel(kind) }))}
                  value={draft.kind}
                  onChange={kind =>
                    change({
                      kind: kind as RuleDraft['kind'],
                      attributeId: '',
                      value: null,
                      fromAttributeId: '',
                      currency: ''
                    })
                  }
                />
                <span>{t('rules.inAttribute')}</span>
                <Choice
                  inline
                  label={t('rules.target')}
                  items={identified(targets)}
                  value={draft.attributeId}
                  onChange={attributeId =>
                    change({
                      attributeId,
                      value: null,
                      fromAttributeId: '',
                      currency: currenciesOf(targets.find(({ id }) => id === attributeId))[0] ?? ''
                    })
                  }
                />
              </div>
              {draft.kind === 'default' && target && (
                <Field>
                  <FieldLabel>{t('rules.defaultValue')}</FieldLabel>
                  <ValueInput
                    key={target.id}
                    attribute={target}
                    draft={draft.value ?? draftFromValue(target, undefined)}
                    disabled={false}
                    onChange={value => change({ value })}
                  />
                </Field>
              )}
              {draft.kind === 'copy' && target && (
                <>
                  <Choice
                    label={t('rules.copyFrom')}
                    items={identified(sources)}
                    value={draft.fromAttributeId}
                    onChange={fromAttributeId => change({ fromAttributeId })}
                  />
                  {from?.localizable && (
                    <CopyScope
                      label={t('rules.fromLocale')}
                      items={scopeItems(locales, [])}
                      value={draft.fromLocale}
                      follows={target.localizable}
                      onChange={fromLocale => change({ fromLocale })}
                    />
                  )}
                  {from?.scopable && (
                    <CopyScope
                      label={t('rules.fromChannel')}
                      items={scopeItems(channels, [])}
                      value={draft.fromChannel}
                      follows={target.scopable}
                      onChange={fromChannel => change({ fromChannel })}
                    />
                  )}
                </>
              )}
              {draft.kind === 'derive' && (
                <Field>
                  <FieldLabel>{t('rules.template')}</FieldLabel>
                  <Input
                    className={styles.expression}
                    value={draft.template}
                    onChange={event => change({ template: event.target.value })}
                  />
                  <FieldDescription>
                    {t('rules.templateHint', { codes: placeholders.join(' ') })}
                  </FieldDescription>
                </Field>
              )}
              {draft.kind === 'calculate' && (
                <Field>
                  <FieldLabel>{t('rules.formula')}</FieldLabel>
                  <Input
                    className={styles.expression}
                    value={draft.formula}
                    aria-invalid={formulaProblem !== null}
                    placeholder="round({cost:EUR} * 1.25, 2)"
                    onChange={event => change({ formula: event.target.value })}
                  />
                  <FieldDescription>
                    {t('rules.formulaHint', { codes: formulaInputs.join(' ') })}
                  </FieldDescription>
                  {formulaProblem && (
                    <p className={editorStyles.error} role="alert">
                      {formulaProblem}
                    </p>
                  )}
                </Field>
              )}
              {draft.kind === 'calculate' && target?.type === 'price' && (
                <>
                  {accepted.length > 0 ? (
                    <Choice
                      label={t('rules.currency')}
                      items={currencies.map(currency => ({ value: currency, label: currency }))}
                      value={draft.currency}
                      onChange={currency => change({ currency })}
                    />
                  ) : (
                    <Field>
                      <FieldLabel>{t('rules.currency')}</FieldLabel>
                      <Input
                        required
                        pattern="[A-Z]{3}"
                        maxLength={3}
                        placeholder="EUR"
                        value={draft.currency}
                        onChange={event => change({ currency: event.target.value.toUpperCase() })}
                      />
                    </Field>
                  )}
                  <p className={styles.note}>{t('rules.currencyHint')}</p>
                </>
              )}
              {draft.kind !== 'default' && (
                <p className={styles.note}>{t('rules.permissionNote')}</p>
              )}
            </div>
          </section>

          <section aria-label={t('rules.rowOverwrite')} className={styles.section}>
            <h2 className={styles.heading}>{t('rules.rowOverwrite')}</h2>
            <div className={styles.content}>
              {draft.kind !== 'default' && (
                <Segments
                  label={t('rules.rowOverwrite')}
                  options={ruleModes.map(mode => ({ value: mode, label: modeLabel(mode) }))}
                  value={draft.mode}
                  onChange={mode => change({ mode })}
                />
              )}
              <p className={styles.note}>
                {draft.kind === 'default' ? t('rules.modeDefaultHint') : modeHint(draft.mode)}
              </p>
            </div>
          </section>
        </div>

        <div className={styles.preview}>
          <RulePreview
            key={JSON.stringify(input)}
            input={input}
            entityTypeId={draft.entityTypeId}
            ruleId={rule?.id}
            code={code}
            attributes={attributes}
            locales={locales}
            channels={channels}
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
        </div>
        <Button type="button" variant="ghost" tone="neutral" onClick={() => leave()}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={!complete || save.isPending}>
          {rule ? t('common.save') : t('rules.createRule')}
        </Button>
      </footer>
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
