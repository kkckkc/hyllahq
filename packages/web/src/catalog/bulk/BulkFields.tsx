import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { t } from '../../i18n/i18n';
import styles from './BulkActionDialog.module.css';

export const isEmpty = (value: unknown) => value === null || value === undefined || value === '';

export const textOf = (value: unknown) => {
  if (isEmpty(value)) return '—';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
};

export const Choice = ({
  label,
  value,
  items,
  onChange
}: {
  label: string;
  value: string;
  items: { value: string; label: string }[];
  onChange: (value: string) => void;
}) => (
  <div className={styles.field}>
    <span>{label}</span>
    <Select value={value} onValueChange={next => onChange(String(next))} items={items}>
      <SelectTrigger aria-label={label} placeholder={t('catalog.choose')} />
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  </div>
);
