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
  disabled = false,
  unmapped = false,
  onChange
}: {
  label: string;
  value: string;
  items: readonly {
    value: string;
    label: string;
    /** What it is called once chosen, when the list says it shorter */
    fullLabel?: string;
    /** Belongs to the item above */
    nested?: boolean;
    disabled?: boolean;
  }[];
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
  disabled?: boolean;
  /** Marks that a choice is still to be made */
  unmapped?: boolean;
  onChange: (value: string) => void;
}) => {
  const options = items.map(item => ({ ...item, value: item.value === '' ? NONE : item.value }));
  const none = required === undefined && items.some(item => item.value === '') ? NONE : null;
  return (
    <Select
      disabled={disabled}
      name={required?.name}
      required={required !== undefined}
      value={value !== '' ? value : none}
      items={options.map(item => ({ value: item.value, label: item.fullLabel ?? item.label }))}
      onValueChange={next => {
        if (next !== null) onChange(next === NONE ? '' : next);
      }}
    >
      <SelectTrigger
        aria-label={label}
        aria-describedby={describedBy}
        data-unmapped={unmapped ? '' : undefined}
        className={className}
        placeholder={required?.placeholder}
      />
      <SelectContent>
        {options.map(item => (
          <SelectItem
            key={item.value}
            value={item.value}
            nested={item.nested ?? false}
            disabled={item.disabled ?? false}
            aria-label={item.fullLabel}
          >
            {item.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
};
