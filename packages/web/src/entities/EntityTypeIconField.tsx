import { entityTypeIconIds, type EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { t } from '../i18n/i18n';
import { EntityTypeIcon } from './EntityTypeIcon';
import styles from './EntityTypesPage.module.css';

const DEFAULT = 'default';

export const EntityTypeIconField = ({
  icon,
  onChange,
  disabled,
  className
}: {
  icon: EntityTypeIconId | null;
  onChange: (icon: EntityTypeIconId | null) => void;
  disabled?: boolean;
  className?: string;
}) => {
  const items = ([DEFAULT, ...entityTypeIconIds] as const).map(value => ({
    value,
    label: (
      <span className={styles.iconOption}>
        <EntityTypeIcon icon={value === DEFAULT ? null : value} />
        {t(`entities.iconNames.${value}`)}
      </span>
    )
  }));
  return (
    <Field className={className} disabled={disabled}>
      <FieldLabel>{t('entities.icon')}</FieldLabel>
      <Select<EntityTypeIconId | typeof DEFAULT>
        items={items}
        value={icon ?? DEFAULT}
        onValueChange={value => onChange(value === DEFAULT ? null : value)}
      >
        <SelectTrigger />
        <SelectContent>
          {items.map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
};
