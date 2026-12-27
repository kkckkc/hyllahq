import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { Channel } from '@hyllahq/api-types/channelsContract';
import type { Locale } from '@hyllahq/api-types/localesContract';
import { FormulaError, parseFormula } from '@hyllahq/api-types/ruleFormula';
import { type RuleKind, ruleKinds } from '@hyllahq/api-types/rulesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { TrashIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { useId } from 'react';
import editorStyles from '../attributes/AttributeEditorPage.module.css';
import { draftFromValue } from '../catalog/valueDraft';
import { ValueInput } from '../catalog/ValueInput';
import { t } from '../i18n/i18n';
import { MoveButtons } from '../lib/MoveButtons';
import { TemplateLimitFields } from '../lib/TemplateLimitFields';
import { listsHint, placeholderOf, templateProblem } from '../lib/templateProblem';
import type { Direction } from '../lib/useRowMoves';
import { Choice, identified } from './Choice';
import type { ActionDraft } from './ruleDraft';
import styles from './RuleEditorPage.module.css';
import { conditionReads, scopeItems } from './ruleScopes';

const TARGET_TYPES: Partial<Record<RuleKind, string[]>> = {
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

/** Stands for the language or channel the rule runs for; no code has a * in it */
const SAME = '*same';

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

/** One thing a rule does: what it writes, and from what. */
export const RuleActionCard = ({
  action,
  number,
  count,
  attributes,
  taken,
  locales,
  channels,
  asked,
  varies,
  problem,
  onChange,
  onMove,
  onRemove
}: {
  action: ActionDraft;
  /** Its place in the rule, from 1 */
  number: number;
  count: number;
  attributes: readonly Attribute[];
  /** The attributes other actions of the rule write */
  taken: readonly string[];
  locales: readonly Locale[];
  channels: readonly Channel[];
  /** The attributes the conditions of the rule are about */
  asked: readonly (string | undefined)[];
  /** What some action of the rule varies by, which the others may not */
  varies: { byLocale: boolean; byChannel: boolean };
  /** Why the action cannot be applied */
  problem: string | null;
  onChange: (next: Partial<ActionDraft>) => void;
  onMove: (direction: Direction) => void;
  onRemove: () => void;
}) => {
  const problemId = useId();
  const usable = attributes.filter(attribute => !attribute.archived);
  const target = attributes.find(attribute => attribute.id === action.attributeId);
  const { unreadable } = conditionReads(asked, target, attributes);
  const targetTypes = TARGET_TYPES[action.kind];
  const targets = usable.filter(
    ({ id, type }) => (targetTypes?.includes(type) ?? true) && !taken.includes(id)
  );
  const accepted = currenciesOf(target);
  // One that is no longer accepted stays in the list, so that it can be seen and changed
  const currencies = [
    ...new Set(action.currency === '' ? accepted : [...accepted, action.currency])
  ];
  const sources = usable.filter(attribute => attribute.type === target?.type);
  const from = attributes.find(attribute => attribute.id === action.fromAttributeId);
  const placeholders = usable.flatMap(attribute => placeholderOf(attribute) ?? []);
  const unreadableTemplate =
    action.kind === 'derive' && action.template.trim() !== ''
      ? templateProblem(action.template, usable)
      : null;
  const formulaInputs = usable.flatMap(attribute => formulaInputOf(attribute) ?? []);
  const formulaProblem = action.kind === 'calculate' ? formulaError(action.formula) : null;
  const name = target
    ? t('rules.actionNamed', { number, name: target.label })
    : t('rules.action', { number });

  return (
    <fieldset
      aria-label={name}
      aria-describedby={problem ? problemId : undefined}
      data-move-id={action.key}
      className={styles.card}
    >
      {count > 1 && (
        <div className={styles.cardHead}>
          <span className={styles.cardTitle}>{t('rules.action', { number })}</span>
          <MoveButtons
            upLabel={t('rules.moveActionUp', { action: name })}
            downLabel={t('rules.moveActionDown', { action: name })}
            first={number === 1}
            last={number === count}
            onMove={onMove}
          />
          <Button
            type="button"
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label={t('rules.removeAction', { action: name })}
            onClick={onRemove}
          >
            <TrashIcon />
          </Button>
        </div>
      )}
      <div className={styles.sentence}>
        <Choice
          inline
          label={t('rules.kind')}
          items={ruleKinds.map(kind => ({ value: kind, label: kindLabel(kind) }))}
          value={action.kind}
          onChange={kind =>
            onChange({
              kind: kind as RuleKind,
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
          value={action.attributeId}
          onChange={attributeId =>
            onChange({
              attributeId,
              value: null,
              fromAttributeId: '',
              currency: currenciesOf(targets.find(({ id }) => id === attributeId))[0] ?? ''
            })
          }
        />
      </div>
      {action.kind === 'default' && target && (
        <Field>
          <FieldLabel>{t('rules.defaultValue')}</FieldLabel>
          <ValueInput
            key={target.id}
            attribute={target}
            draft={action.value ?? draftFromValue(target, undefined)}
            disabled={false}
            onChange={value => onChange({ value })}
          />
        </Field>
      )}
      {action.kind === 'copy' && target && (
        <>
          <Choice
            label={t('rules.copyFrom')}
            items={identified(sources)}
            value={action.fromAttributeId}
            onChange={fromAttributeId => onChange({ fromAttributeId })}
          />
          {from?.localizable && (
            <CopyScope
              label={t('rules.fromLocale')}
              items={scopeItems(locales, [])}
              value={action.fromLocale}
              follows={target.localizable}
              onChange={fromLocale => onChange({ fromLocale })}
            />
          )}
          {from?.scopable && (
            <CopyScope
              label={t('rules.fromChannel')}
              items={scopeItems(channels, [])}
              value={action.fromChannel}
              follows={target.scopable}
              onChange={fromChannel => onChange({ fromChannel })}
            />
          )}
        </>
      )}
      {action.kind === 'derive' && (
        <>
          <Field>
            <FieldLabel>{t('rules.template')}</FieldLabel>
            <Input
              className={styles.expression}
              value={action.template}
              aria-invalid={unreadableTemplate !== null}
              onChange={event => onChange({ template: event.target.value })}
            />
            <FieldDescription>
              {t('rules.templateHint', { codes: placeholders.join(' ') })} {listsHint()}
            </FieldDescription>
            {unreadableTemplate && (
              <p className={editorStyles.error} role="alert">
                {unreadableTemplate}
              </p>
            )}
          </Field>
          <TemplateLimitFields limit={action.limit} onChange={limit => onChange({ limit })} />
        </>
      )}
      {action.kind === 'calculate' && (
        <Field>
          <FieldLabel>{t('rules.formula')}</FieldLabel>
          <Input
            className={styles.expression}
            value={action.formula}
            aria-invalid={formulaProblem !== null}
            placeholder="round({cost:EUR} * 1.25, 2)"
            onChange={event => onChange({ formula: event.target.value })}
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
      {action.kind === 'calculate' && target?.type === 'price' && (
        <>
          {accepted.length > 0 ? (
            <Choice
              label={t('rules.currency')}
              items={currencies.map(currency => ({ value: currency, label: currency }))}
              value={action.currency}
              onChange={currency => onChange({ currency })}
            />
          ) : (
            <Field>
              <FieldLabel>{t('rules.currency')}</FieldLabel>
              <Input
                required
                pattern="[A-Z]{3}"
                maxLength={3}
                placeholder="EUR"
                value={action.currency}
                onChange={event => onChange({ currency: event.target.value.toUpperCase() })}
              />
            </Field>
          )}
          <p className={styles.note}>{t('rules.currencyHint')}</p>
        </>
      )}
      {action.kind !== 'default' && <p className={styles.note}>{t('rules.permissionNote')}</p>}
      {target && varies.byLocale && !target.localizable && (
        <p className={styles.note}>{t('rules.writtenOnceLocales', { name: target.label })}</p>
      )}
      {target && varies.byChannel && !target.scopable && (
        <p className={styles.note}>{t('rules.writtenOnceChannels', { name: target.label })}</p>
      )}
      {target && unreadable.length > 0 && (
        <p className={editorStyles.error} role="alert">
          {t('rules.conditionsUnreadable', {
            names: unreadable.map(({ label }) => label).join(', '),
            target: target.label
          })}
        </p>
      )}
      {problem && (
        <p id={problemId} className={editorStyles.error}>
          {problem}
        </p>
      )}
    </fieldset>
  );
};
