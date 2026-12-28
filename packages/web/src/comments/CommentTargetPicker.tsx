import type { Attribute } from '@hyllahq/api-types/attributesContract';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { type NamedChannel, scopeChoices } from '../catalog/contentScope';
import { ScopeSelect } from '../catalog/ScopeSelect';
import { t } from '../i18n/i18n';
import styles from './Comments.module.css';
import { type CommentTarget, fieldTarget, withKind } from './commentTarget';

type Named = { code: string; label: string };

/** A record of the variant tree that a comment can be about. */
export type TargetRecord = { id: string; label: string };

type Choice = { value: string; label: string };

const Pick = ({
  label,
  value,
  choices,
  onPick
}: {
  label: string;
  value: string;
  choices: readonly Choice[];
  onPick: (value: string) => void;
}) => (
  <Select items={[...choices]} value={value} onValueChange={next => onPick(String(next))}>
    <SelectTrigger size="sm" aria-label={label} label={label} />
    <SelectContent>
      {choices.map(choice => (
        <SelectItem key={choice.value} value={choice.value}>
          {choice.label}
        </SelectItem>
      ))}
    </SelectContent>
  </Select>
);

/**
 * Chooses what a new comment is about: the record, a variant of it, or a field with the record it
 * is set on, its locale and its channel or catalog.
 */
export const CommentTargetPicker = ({
  target,
  entityId,
  records,
  fieldAttributes,
  locales,
  catalogs,
  channels,
  defaultLocale,
  lead,
  onChange
}: {
  target: CommentTarget;
  /** The record whose tab it is */
  entityId: string;
  /** The record and the variants below it; just the record outside a variant tree */
  records: readonly TargetRecord[];
  fieldAttributes: readonly Attribute[];
  locales: readonly Named[];
  catalogs: readonly Named[];
  channels: readonly NamedChannel[];
  /** The locale a field starts at */
  defaultLocale: string;
  /** A caption before the choices */
  lead?: string;
  onChange: (target: CommentTarget) => void;
}) => {
  const hasVariants = records.length > 1;
  const attribute = fieldAttributes.find(candidate => candidate.id === target.attributeId);
  const recordChoices = records.map(record => ({ value: record.id, label: record.label }));
  const variantChoices = recordChoices.filter(choice => choice.value !== entityId);

  const pickField = (attributeId: string, on = target.entityId) => {
    const next = fieldAttributes.find(candidate => candidate.id === attributeId);
    if (next === undefined) return;
    const locale = target.locale === '*' ? defaultLocale : target.locale;
    const created = fieldTarget(on, next, {
      locale,
      catalog: target.catalog,
      channel: target.channel
    });
    onChange(created);
  };

  const kinds: { value: CommentTarget['kind']; label: string }[] = [
    { value: 'record', label: t('comments.kindRecord') },
    ...(hasVariants ? [{ value: 'variant' as const, label: t('comments.kindVariant') }] : []),
    ...(fieldAttributes.length > 0
      ? [{ value: 'field' as const, label: t('comments.kindField') }]
      : [])
  ];

  const pickKind = (kind: CommentTarget['kind']) => {
    if (kind === 'field') {
      const first = attribute ?? fieldAttributes[0];
      if (first === undefined) return;
      pickField(first.id, target.kind === 'variant' ? target.entityId : entityId);
      return;
    }
    const entity = kind === 'variant' ? (variantChoices[0]?.value ?? entityId) : entityId;
    onChange({ ...withKind({ ...target, entityId: entity }, kind, null) });
  };

  return (
    <div className={styles.targetPicker}>
      {lead !== undefined && <span className={styles.heading}>{lead}</span>}
      <fieldset className={styles.segments} aria-label={t('comments.about')}>
        {kinds.map(item => (
          <button
            key={item.value}
            type="button"
            aria-pressed={target.kind === item.value}
            onClick={() => pickKind(item.value)}
          >
            {item.label}
          </button>
        ))}
      </fieldset>
      {target.kind === 'variant' && (
        <Pick
          label={t('comments.kindVariant')}
          value={target.entityId}
          choices={variantChoices}
          onPick={value => onChange({ ...target, entityId: value })}
        />
      )}
      {target.kind === 'field' && (
        <>
          <Pick
            label={t('comments.kindField')}
            value={target.attributeId ?? ''}
            choices={fieldAttributes.map(item => ({ value: item.id, label: item.label }))}
            onPick={value => pickField(value)}
          />
          {hasVariants && (
            <Pick
              label={t('comments.setOn')}
              value={target.entityId}
              choices={recordChoices}
              onPick={value => onChange({ ...target, entityId: value })}
            />
          )}
          {attribute?.localizable === true && (
            <Pick
              label={t('common.locale')}
              value={target.locale}
              choices={locales.map(item => ({ value: item.code, label: item.label }))}
              onPick={value => onChange({ ...target, locale: value })}
            />
          )}
          {attribute?.scopable === true && (
            <ScopeSelect
              choices={scopeChoices(catalogs, channels)}
              scope={target}
              size="sm"
              onChange={scope => onChange({ ...target, ...scope })}
            />
          )}
        </>
      )}
    </div>
  );
};
