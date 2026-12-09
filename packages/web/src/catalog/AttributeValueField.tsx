import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ResolvedValue } from '@hyllahq/api-types/valuesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@hyllahq/components/Field';
import styles from './EntityDetailPage.module.css';
import { ValueInput } from './ValueInput';
import { type ValueDraft, draftFromValue, valueCell } from './valueDraft';

const scopeLabel = (attribute: Attribute) =>
  [attribute.scopable && 'per channel', attribute.localizable && 'per locale']
    .filter(Boolean)
    .join(' · ');

/**
 * One attribute of a record for the selected locale and channel. It holds no state of its own: the
 * page keeps the unsaved edit and saves all of them together. A value set on a parent is read-only
 * until it is overridden, and a rejected value is shown on this attribute only.
 */
export const AttributeValueField = ({
  attribute,
  locale,
  channel,
  resolved,
  edit,
  error,
  disabled,
  onChange,
  onOverride,
  onDiscard
}: {
  attribute: Attribute;
  locale: string;
  channel: string;
  resolved: ResolvedValue | undefined;
  /** The unsaved draft, when there is one */
  edit: { draft: ValueDraft } | undefined;
  error: string | undefined;
  disabled: boolean;
  onChange: (draft: ValueDraft, stored: ValueDraft) => void;
  onOverride: (stored: ValueDraft) => void;
  onDiscard: () => void;
}) => {
  const cell = valueCell(attribute, locale, channel);
  const stored = draftFromValue(attribute, resolved?.value);
  const draft = edit?.draft ?? stored;

  const inherited = resolved?.inherited === true && edit === undefined;
  // A value that comes from another locale or channel by fallback is not edited in place
  const fallback =
    resolved !== undefined &&
    !resolved.inherited &&
    (resolved.from.locale !== cell.locale || resolved.from.channel !== cell.channel);

  return (
    <Field className={styles.attribute} invalid={error !== undefined} name={attribute.code}>
      <div className={styles.fieldHead}>
        <FieldLabel optional={false}>{attribute.label}</FieldLabel>
        {scopeLabel(attribute) && <span className={styles.chip}>{scopeLabel(attribute)}</span>}
        {inherited && <span className={styles.chip}>inherited</span>}
        {fallback && <span className={styles.chip}>fallback</span>}
        {edit && <span className={styles.chip}>unsaved</span>}
      </div>
      <ValueInput
        attribute={attribute}
        draft={draft}
        disabled={disabled || inherited}
        onChange={next => onChange(next, stored)}
      />
      {attribute.description !== '' && <FieldDescription>{attribute.description}</FieldDescription>}
      {fallback && (
        <FieldDescription>
          Shown from {resolved.from.locale} / {resolved.from.channel}. Saving sets a value here.
        </FieldDescription>
      )}
      <FieldError match={error !== undefined}>{error}</FieldError>
      {!disabled && (inherited || edit) && (
        <div className={styles.actions}>
          {inherited ? (
            <Button variant="ghost" tone="neutral" size="sm" onClick={() => onOverride(stored)}>
              Override
            </Button>
          ) : (
            <Button variant="ghost" tone="neutral" size="sm" onClick={onDiscard}>
              Discard change
            </Button>
          )}
        </div>
      )}
    </Field>
  );
};
