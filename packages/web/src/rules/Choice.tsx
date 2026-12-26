import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';

/** A labelled select of one item. */
export const Choice = ({
  label,
  inline = false,
  items,
  value,
  disabled = false,
  onChange
}: {
  label: string;
  /** Without a visible label, for a select that is part of a line; it shows while none is chosen */
  inline?: boolean;
  items: { value: string; label: string }[];
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) => {
  const select = (
    <Select
      items={items}
      value={value === '' ? null : value}
      disabled={disabled}
      onValueChange={next => onChange(String(next))}
    >
      <SelectTrigger
        size={inline ? 'sm' : 'md'}
        aria-label={label}
        placeholder={inline ? label : undefined}
      />
      <SelectContent>
        {items.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  if (inline) return select;
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      {select}
    </Field>
  );
};

/** What to choose from by id. */
export const identified = (items: readonly { id: string; label: string }[] | undefined) =>
  (items ?? []).map(item => ({ value: item.id, label: item.label }));
