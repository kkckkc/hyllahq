import { Autocomplete } from '@base-ui/react/autocomplete';
import { type ComponentProps, useState } from 'react';
import styles from './Combobox.module.css';
import { cx, type Size, type StyledProps } from './cx';
import { ChevronDownIcon } from './icons';
import { useLabels } from './LabelsProvider';

export type Suggestion = {
  value: string;
  /** Tells more than the value does */
  label?: string;
};

/**
 * A text input that suggests values and takes any other. Opened, it lists every suggestion whatever
 * it holds, unlike a `datalist`; they are narrowed down once something is typed.
 */
export const SuggestInput = ({
  suggestions,
  value,
  onValueChange,
  size = 'md',
  className,
  ...props
}: StyledProps<
  Omit<ComponentProps<typeof Autocomplete.Input>, 'size' | 'value' | 'defaultValue' | 'list'>
> & {
  suggestions: readonly Suggestion[];
  value: string;
  onValueChange: (value: string) => void;
  size?: Size;
}) => {
  const labels = useLabels();
  const [typed, setTyped] = useState(false);
  const query = typed ? value.trim().toLowerCase() : '';
  const shown = suggestions.filter(item =>
    [item.value, item.label].some(text => text?.toLowerCase().includes(query))
  );
  return (
    <Autocomplete.Root
      items={suggestions}
      filteredItems={shown}
      value={value}
      itemToStringValue={(item: Suggestion) => item.value}
      openOnInputClick
      onValueChange={(next, { reason }) => {
        setTyped(reason === 'input-change');
        onValueChange(next);
      }}
      onOpenChangeComplete={open => {
        if (!open) setTyped(false);
      }}
    >
      <Autocomplete.InputGroup className={cx(styles.combobox, className)} data-size={size}>
        <Autocomplete.Input {...props} className={styles.input} />
        <Autocomplete.Trigger className={styles.trigger} aria-label={labels.open}>
          <ChevronDownIcon />
        </Autocomplete.Trigger>
      </Autocomplete.InputGroup>
      <Autocomplete.Portal>
        <Autocomplete.Positioner className={styles.positioner} sideOffset={4}>
          <Autocomplete.Popup className={styles.popup} hidden={shown.length === 0}>
            <Autocomplete.List>
              {(item: Suggestion) => (
                <Autocomplete.Item key={item.value} value={item} className={styles.item}>
                  <span>{item.value}</span>
                  {item.label !== undefined && (
                    <span className={styles.itemLabel}>{item.label}</span>
                  )}
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
};
