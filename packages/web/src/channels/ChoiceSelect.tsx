import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';

const NONE = '__none__';

/** A dropdown over `{ value, label }` items; an empty-string value is allowed. */
export const ChoiceSelect = ({
  label,
  value,
  items,
  className,
  describedBy,
  required,
  onChange
}: {
  label: string;
  value: string;
  items: readonly { value: string; label: string }[];
  className?: string | undefined;
  /** The id of a text about it, when that is not the description of its field */
  describedBy?: string | undefined;
  /** Has one chosen before the form around it is sent */
  required?:
    | {
        /** Of its own in the form, as the browser leaves out what has no name when it checks it */
        name: string;
        placeholder: string;
      }
    | undefined;
  onChange: (value: string) => void;
}) => {
  const options = items.map(item => ({ ...item, value: item.value === '' ? NONE : item.value }));
  return (
    <Select
      name={required?.name}
      required={required !== undefined}
      value={value !== '' ? value : required ? null : NONE}
      items={options}
      onValueChange={next => {
        if (next !== null) onChange(next === NONE ? '' : next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        aria-describedby={describedBy}
        className={className}
        placeholder={required?.placeholder}
      />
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
