import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { NON_TEMPLATE_TYPES } from '@hyllahq/api-types/channelMappings';
import { FormulaError, parseFormula } from '@hyllahq/api-types/ruleFormula';
import { type Rule, ruleKinds, type RuleMode, ruleModes } from '@hyllahq/api-types/rulesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Fieldset, FieldsetLegend } from '@hyllahq/components/Fieldset';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { draftFromValue } from '../catalog/valueDraft';
import { ValueInput } from '../catalog/ValueInput';
import { channelsQuery, entityTypesQuery, familiesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { draftOf, emptyDraft, type RuleDraft, ruleOf } from './ruleDraft';
import { RulePreview } from './RulePreview';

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

const Choice = ({
  label,
  items,
  value,
  disabled = false,
  onChange
}: {
  label: string;
  items: { value: string; label: string }[];
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) => (
  <Field>
    <FieldLabel>{label}</FieldLabel>
    <Select
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={next => onChange(String(next))}
    >
      <SelectTrigger aria-label={label} />
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </Field>
);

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
  <Fieldset>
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
  </Fieldset>
);

const named = (items: readonly { code: string; label: string }[] | undefined) =>
  (items ?? []).map(item => ({ value: item.code, label: item.label }));

const identified = (items: readonly { id: string; label: string }[] | undefined) =>
  (items ?? []).map(item => ({ value: item.id, label: item.label }));

const RuleForm = ({
  rule,
  attributes,
  onClose
}: {
  rule: Rule | null;
  attributes: Attribute[];
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<RuleDraft>(() =>
    rule ? draftOf(rule, attributes) : emptyDraft
  );
  const change = (next: Partial<RuleDraft>) => setDraft(current => ({ ...current, ...next }));
  const types = useQuery(entityTypesQuery(workspace));
  const families = useQuery({
    ...familiesQuery(workspace, draft.entityTypeId),
    enabled: draft.entityTypeId !== ''
  });
  const locales = useQuery(localesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const input = ruleOf(draft, attributes);
  const complete = input !== null && draft.entityTypeId !== '' && draft.code !== '';

  const usable = attributes.filter(attribute => !attribute.archived);
  const target = attributes.find(attribute => attribute.id === draft.attributeId);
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

  const save = useMutation({
    mutationFn: () =>
      rule
        ? api.rules.update({ workspace, id: rule.id, rule: input! })
        : api.rules.create({
            workspace,
            code: draft.code,
            entity_type_id: draft.entityTypeId,
            rule: input!
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['rules', workspace] });
      onClose();
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (complete) save.mutate();
  };

  return (
    <DialogForm onSubmit={submit}>
      <DialogBody>
        <Field>
          <FieldLabel>{t('common.name')}</FieldLabel>
          <Input
            required
            value={draft.name}
            onChange={event => change({ name: event.target.value })}
          />
        </Field>
        {!rule && (
          <Field>
            <FieldLabel>{t('common.code')}</FieldLabel>
            <Input
              required
              pattern="[a-z][a-z0-9_]*"
              maxLength={48}
              value={draft.code}
              onChange={event => change({ code: event.target.value })}
            />
            <FieldDescription>{t('rules.codeHint')}</FieldDescription>
          </Field>
        )}
        <Choice
          label={t('rules.entityType')}
          items={identified(types.data)}
          value={draft.entityTypeId}
          disabled={rule !== null}
          onChange={entityTypeId => change({ entityTypeId, familyIds: [] })}
        />
        {(families.data?.length ?? 0) > 1 && (
          <Choices
            legend={t('rules.families')}
            items={identified(families.data)}
            chosen={draft.familyIds}
            onChange={familyIds => change({ familyIds })}
          />
        )}
        <Choice
          label={t('rules.action')}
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
        <Choice
          label={t('rules.target')}
          items={identified(targets)}
          value={draft.attributeId}
          onChange={attributeId =>
            change({
              attributeId,
              value: null,
              fromAttributeId: '',
              locales: [],
              channels: [],
              currency: currenciesOf(targets.find(({ id }) => id === attributeId))[0] ?? ''
            })
          }
        />
        {target?.localizable && (
          <Choices
            legend={t('rules.locales')}
            items={named(locales.data)}
            chosen={draft.locales}
            onChange={codes => change({ locales: codes })}
          />
        )}
        {target?.scopable && (
          <Choices
            legend={t('rules.channels')}
            items={named(channels.data)}
            chosen={draft.channels}
            onChange={codes => change({ channels: codes })}
          />
        )}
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
              <Choice
                label={t('rules.fromLocale')}
                items={named(locales.data)}
                value={draft.fromLocale}
                onChange={fromLocale => change({ fromLocale })}
              />
            )}
            {from?.scopable && (
              <Choice
                label={t('rules.fromChannel')}
                items={named(channels.data)}
                value={draft.fromChannel}
                onChange={fromChannel => change({ fromChannel })}
              />
            )}
          </>
        )}
        {draft.kind === 'derive' && (
          <Field>
            <FieldLabel>{t('rules.template')}</FieldLabel>
            <Input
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
              value={draft.formula}
              aria-invalid={formulaProblem !== null}
              placeholder="round({cost:EUR} * 1.25, 2)"
              onChange={event => change({ formula: event.target.value })}
            />
            <FieldDescription>
              {t('rules.formulaHint', { codes: formulaInputs.join(' ') })}
            </FieldDescription>
            {formulaProblem && (
              <p className={dialogStyles.error} role="alert">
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
            <p>{t('rules.currencyHint')}</p>
          </>
        )}
        {draft.kind !== 'default' && (
          <Choice
            label={t('rules.when')}
            items={ruleModes.map(mode => ({ value: mode, label: modeLabel(mode) }))}
            value={draft.mode}
            onChange={mode => change({ mode: mode as RuleMode })}
          />
        )}
        <Checkbox checked={draft.enabled} onCheckedChange={enabled => change({ enabled })}>
          {t('rules.enabled')}
        </Checkbox>
        {draft.kind !== 'default' && <p>{t('rules.permissionNote')}</p>}
        <RulePreview
          key={JSON.stringify(input)}
          input={input}
          entityTypeId={draft.entityTypeId}
          ruleId={rule?.id}
          code={draft.code}
          attributes={attributes}
        />
        {save.error && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(save.error)}
          </p>
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
        <DialogConfirm type="submit" disabled={!complete || save.isPending}>
          {save.isPending ? t('common.saving') : t('common.save')}
        </DialogConfirm>
      </DialogActions>
    </DialogForm>
  );
};

/** Adds a rule, or changes one. */
export const RuleDialog = ({ rule, onClose }: { rule: Rule | null; onClose: () => void }) => {
  const workspace = useWorkspaceId();
  // The draft of a rule is read with its attribute, so the form waits for them
  const attributes = useQuery(attributesQuery(workspace));
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{rule ? rule.name : t('rules.newRule')}</DialogTitle>
          <DialogDescription>{t('rules.dialogDescription')}</DialogDescription>
        </DialogHeader>
        {attributes.data && <RuleForm rule={rule} attributes={attributes.data} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
};
