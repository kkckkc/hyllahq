import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';

const NONE = '__none__';

/** A dropdown over `{ value, label }` items; an empty-string value is allowed. */
export const ChoiceSelect = ({
  label,
  value,
  items,
  className,
  describedBy,
  onChange
}: {
  label: string;
  value: string;
  items: readonly { value: string; label: string }[];
  className?: string | undefined;
  /** The id of a text about it, when that is not the description of its field */
  describedBy?: string | undefined;
  onChange: (value: string) => void;
}) => {
  const options = items.map(item => ({ ...item, value: item.value === '' ? NONE : item.value }));
  return (
    <Select
      value={value === '' ? NONE : value}
      items={options}
      onValueChange={next => onChange(next === NONE ? '' : String(next))}
    >
      <SelectTrigger aria-label={label} aria-describedby={describedBy} className={className} />
      <SelectContent>
        {options.map(item => (
          <SelectItem key={item.value} value={item.value}>
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
