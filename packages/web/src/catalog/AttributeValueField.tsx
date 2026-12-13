import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ResolvedValue } from '@hyllahq/api-types/valuesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@hyllahq/components/Field';
import type { ReactNode } from 'react';
import styles from './EntityDetailPage.module.css';
import { ValueInput } from './ValueInput';
import { type ValueDraft, draftFromValue, valueCell } from './valueDraft';
import { sourceNotes } from './valueOwnership';
import { ValueProvenancePopover } from './ValueProvenancePopover';

const scopeLabel = (attribute: Attribute) =>
  [attribute.scopable && 'per channel', attribute.localizable && 'per locale']
    .filter(Boolean)
    .join(' · ');

/**
 * One attribute of a record for the selected locale and channel. It holds no state of its own: the
 * page keeps the unsaved edit and saves all of them together. A locked attribute belongs to
 * another level of a variant tree, so it is read-only here and `lock` says where it is edited. A
 * rejected value is shown on this attribute only.
 */
export const AttributeValueField = ({
  entityId,
  attribute,
  locale,
  channel,
  resolved,
  edit,
  error,
  disabled,
  lock,
  onChange,
  onDiscard,
  overridden = false,
  onOverride,
  onRemoveOverride,
  onMarkCurrent
}: {
  /** The record the field belongs to, so values held by a parent say so */
  entityId?: string;
  attribute: Attribute;
  locale: string;
  channel: string;
  resolved: ResolvedValue | undefined;
  /** The unsaved draft, when there is one */
  edit: { draft: ValueDraft } | undefined;
  error: string | undefined;
  disabled: boolean;
  /** Why the attribute cannot be edited on this record, when it cannot */
  lock: { label: string; note: ReactNode; canOverride?: boolean } | undefined;
  onChange: (draft: ValueDraft, stored: ValueDraft) => void;
  onDiscard: () => void;
  /** The record holds its own value for an attribute owned by a level above */
  overridden?: boolean;
  /** Starts an own value for an inherited attribute that may be overridden */
  onOverride?: () => void;
  /** Drops the own value of an overridden attribute, so the record inherits again */
  onRemoveOverride?: () => void;
  /** Confirms the translation still holds after its source changed */
  onMarkCurrent?: () => void;
}) => {
  const cell = valueCell(attribute, locale, channel);
  const stored = draftFromValue(attribute, resolved?.value);
  const draft = edit?.draft ?? stored;

  const locked = lock !== undefined;
  const sources = sourceNotes(resolved);
  const outdated = resolved?.outdated === true && !resolved.inherited;
  // A value that comes from another locale or channel by fallback is not edited in place
  const fallback =
    resolved !== undefined &&
    !resolved.inherited &&
    (resolved.fallback !== null || resolved.from.channel !== cell.channel);

  return (
    <Field className={styles.attribute} invalid={error !== undefined} name={attribute.code}>
      <div className={styles.fieldHead}>
        <FieldLabel optional={false}>{attribute.label}</FieldLabel>
        {scopeLabel(attribute) && <span className={styles.chip}>{scopeLabel(attribute)}</span>}
        {lock && <span className={styles.chip}>{lock.label}</span>}
        {sources.from && sources.from !== lock?.label && (
          <span className={styles.chip}>from {sources.from}</span>
        )}
        {sources.conflict && <span className={styles.chip}>{sources.conflict}</span>}
        {overridden && <span className={styles.chip}>overridden</span>}
        {fallback && <span className={styles.chip}>fallback</span>}
        {outdated && <span className={styles.chip}>outdated</span>}
        {edit && <span className={styles.chip}>unsaved</span>}
        {resolved && (
          <ValueProvenancePopover
            resolved={resolved}
            entityId={entityId ?? resolved.from.entity_id}
            canResolve={!disabled}
          />
        )}
      </div>
      <ValueInput
        attribute={attribute}
        draft={draft}
        disabled={disabled || locked}
        lang={attribute.localizable ? locale.replace('_', '-') : undefined}
        onChange={next => onChange(next, stored)}
      />
      {attribute.description !== '' && <FieldDescription>{attribute.description}</FieldDescription>}
      {fallback && (
        <FieldDescription>
          Shown from {resolved.fallback?.locale ?? resolved.from.locale} / {resolved.from.channel}.
          Saving sets a value here.
        </FieldDescription>
      )}
      {outdated && (
        <FieldDescription>
          The {resolved.source_locale} text has changed since this was translated.
        </FieldDescription>
      )}
      {lock && <FieldDescription>{lock.note}</FieldDescription>}
      {sources.conflicts.length > 0 && (
        <FieldDescription>Also set by {sources.conflicts.join('; ')}.</FieldDescription>
      )}
      <FieldError match={error !== undefined}>{error}</FieldError>
      {!disabled && lock?.canOverride && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onOverride}>
            Override
          </Button>
        </div>
      )}
      {!disabled && overridden && !edit && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onRemoveOverride}>
            Remove override
          </Button>
        </div>
      )}
      {!disabled && outdated && !edit && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onMarkCurrent}>
            Mark up to date
          </Button>
        </div>
      )}
      {!disabled && edit && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onDiscard}>
            Discard change
          </Button>
        </div>
      )}
    </Field>
  );
};
