import { type ContentScope, scopeId, scopeName } from './contentScope';
import { t } from '../i18n/i18n';
import type { Attribute } from '@hyllahq/api-types/attributesContract';
import type { ResolvedValue } from '@hyllahq/api-types/valuesContract';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldError, FieldLabel } from '@hyllahq/components/Field';
import type { ReactNode } from 'react';
import { CommentMarker } from '../comments/CommentButton';
import { AiFieldSuggestions } from '../ai/AiFieldSuggestions';
import styles from './EntityDetailPage.module.css';
import { ValueInput } from './ValueInput';
import { type ValueDraft, draftFromValue, valueCell } from './valueDraft';
import { sourceNotes } from './valueOwnership';
import { ValueProvenancePopover } from './ValueProvenancePopover';

const scopeLabel = (attribute: Attribute) =>
  [
    attribute.scopable && t('attributes.perChannel'),
    attribute.localizable && t('catalog.perLocale')
  ]
    .filter(Boolean)
    .join(' · ');

/** Whether a key pressed on the element types a character into it. */
const isTextEntry = (target: EventTarget) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.getAttribute('role') === 'combobox' ||
    (target instanceof HTMLInputElement &&
      !['checkbox', 'radio', 'button', 'submit'].includes(target.type)));

/**
 * One attribute of a record for the selected locale and scope. It holds no state of its own: the
 * page keeps the unsaved edit and saves all of them together. A locked attribute belongs to
 * another level of a variant tree, so it is read-only here and `lock` says where it is edited. A
 * rejected value is shown on this attribute only.
 */
export const AttributeValueField = ({
  entityId,
  attribute,
  locale,
  scope,
  catalogs,
  channels,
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
  onMarkCurrent,
  comments,
  selected = false,
  onSelect,
  proposed = false,
  missing = false
}: {
  /** The record the field belongs to, so values held by a parent say so */
  entityId?: string;
  attribute: Attribute;
  locale: string;
  /** Whose content is edited */
  scope: ContentScope;
  /** To name where a value comes from */
  catalogs?: readonly { code: string; label: string }[];
  channels?: readonly { code: string; label: string }[];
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
  /** The open comment threads on this value, and how to show them */
  comments?: { open: number; onShow: () => void; onStart: () => void } | undefined;
  /** The field the inspector shows */
  selected?: boolean;
  onSelect?: () => void;
  /** An AI proposal for the value waits for review */
  proposed?: boolean;
  /** A required value is missing */
  missing?: boolean;
}) => {
  const cell = valueCell(attribute, locale, scope);
  const stored = draftFromValue(attribute, resolved?.value);
  const draft = edit?.draft ?? stored;

  const locked = lock !== undefined;
  const sources = sourceNotes(resolved);
  const outdated = resolved?.outdated === true && !resolved.inherited;
  // A value that comes from another locale or scope by fallback is not edited in place
  const fallback =
    resolved !== undefined &&
    !resolved.inherited &&
    (resolved.fallback !== null || scopeId(resolved.from) !== scopeId(cell));

  return (
    <Field
      className={styles.attribute}
      invalid={error !== undefined}
      name={attribute.code}
      data-attribute={attribute.id}
      data-selected={selected || undefined}
      data-proposed={proposed || undefined}
      data-review={sources.review || undefined}
      data-missing={missing || undefined}
      onFocus={onSelect}
      onClick={onSelect}
      onKeyDown={event => {
        if (!comments || event.key.toLowerCase() !== 'c') return;
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        if (isTextEntry(event.target)) return;
        // Keys pressed in a dialog opened from the field also arrive here
        if (!event.currentTarget.contains(event.target as Node)) return;
        event.preventDefault();
        comments.onStart();
      }}
    >
      <div className={styles.fieldHead}>
        <FieldLabel optional={false}>{attribute.label}</FieldLabel>
        {scopeLabel(attribute) && <span className={styles.chip}>{scopeLabel(attribute)}</span>}
        {lock && <span className={styles.chip}>{lock.label}</span>}
        {sources.from && sources.from !== lock?.label && (
          <span className={styles.chip}>{t('catalog.from', { from: sources.from })}</span>
        )}
        {proposed && <span className={styles.chipAi}>{t('catalog.aiProposalPending')}</span>}
        {missing && <span className={styles.chipWarn}>{t('catalog.requiredMissing')}</span>}
        {sources.conflict && (
          <span className={sources.review ? styles.chipWarn : styles.chip}>{sources.conflict}</span>
        )}
        {overridden && <span className={styles.chip}>{t('catalog.overridden')}</span>}
        {fallback && <span className={styles.chip}>{t('catalog.fallback')}</span>}
        {outdated && <span className={styles.chip}>{t('catalog.outdated')}</span>}
        {edit && <span className={styles.chip}>{t('catalog.unsaved')}</span>}
        {resolved && (
          <ValueProvenancePopover
            resolved={resolved}
            entityId={entityId ?? resolved.from.entity_id}
            canResolve={!disabled}
          />
        )}
        {comments && (
          <CommentMarker label={attribute.label} open={comments.open} onShow={comments.onShow} />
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
          {t('catalog.shownFrom', {
            place: [
              ...(resolved.from.locale === '*' ? [] : [resolved.from.locale]),
              scopeName(resolved.from, catalogs, channels)
            ].join(' · ')
          })}{' '}
          {!disabled && !locked && t('catalog.savingSetsAValueHere')}
        </FieldDescription>
      )}
      {outdated && (
        <FieldDescription>
          {t('catalog.theTextHasChangedSince', { source_locale: resolved.source_locale })}
        </FieldDescription>
      )}
      {lock && <FieldDescription>{lock.note}</FieldDescription>}
      {sources.conflicts.length > 0 && (
        <FieldDescription>
          {t('catalog.alsoSetBy', { join: sources.conflicts.join('; ') })}
        </FieldDescription>
      )}
      <FieldError match={error !== undefined}>{error}</FieldError>
      {entityId !== undefined && (
        <AiFieldSuggestions
          entityId={entityId}
          attribute={attribute}
          locale={cell.locale}
          scope={cell}
          canSuggest={!disabled && !locked}
          hasEdit={edit !== undefined}
        />
      )}
      {!disabled && lock?.canOverride && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onOverride}>
            {t('catalog.override')}
          </Button>
        </div>
      )}
      {!disabled && overridden && !edit && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onRemoveOverride}>
            {t('catalog.removeOverride')}
          </Button>
        </div>
      )}
      {!disabled && outdated && !edit && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onMarkCurrent}>
            {t('catalog.markUpToDate')}
          </Button>
        </div>
      )}
      {!disabled && edit && (
        <div className={styles.actions}>
          <Button variant="ghost" tone="neutral" size="sm" onClick={onDiscard}>
            {t('catalog.discardChange')}
          </Button>
        </div>
      )}
    </Field>
  );
};
