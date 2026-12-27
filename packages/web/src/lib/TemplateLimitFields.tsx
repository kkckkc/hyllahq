import { TEMPLATE_LIMIT_MAX, type TemplateLimitUnit } from '@hyllahq/api-types/templateLimit';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { t } from '../i18n/i18n';
import { type LimitDraft, limitOf } from './templateLimitDraft';
import styles from './TemplateLimitFields.module.css';

/** The most the text of a template can hold, in characters or bytes. */
export const TemplateLimitFields = ({
  limit,
  onChange
}: {
  limit: LimitDraft;
  onChange: (limit: LimitDraft) => void;
}) => {
  const units = [
    { value: 'characters', label: t('templates.characters') },
    { value: 'bytes', label: t('templates.bytes') }
  ];
  const invalid = limitOf(limit) === null;
  return (
    <div className={styles.limit}>
      <Field className={styles.max}>
        <FieldLabel optional>{t('templates.limit')}</FieldLabel>
        <Input
          inputMode="numeric"
          value={limit.max}
          aria-invalid={invalid}
          onChange={event => onChange({ ...limit, max: event.target.value })}
        />
        <FieldDescription>{t('templates.limitHint')}</FieldDescription>
        {invalid && (
          <p className={styles.error} role="alert">
            {t('templates.limitInvalid', { max: TEMPLATE_LIMIT_MAX })}
          </p>
        )}
      </Field>
      <Field>
        <FieldLabel>{t('templates.limitUnit')}</FieldLabel>
        <Select
          items={units}
          value={limit.unit}
          onValueChange={unit => onChange({ ...limit, unit: unit as TemplateLimitUnit })}
        >
          <SelectTrigger />
          <SelectContent>
            {units.map(({ value, label }) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  );
};
