import { Combobox as BaseCombobox } from '@base-ui/react/combobox';
import type { ComponentProps, ReactNode } from 'react';
import styles from './Combobox.module.css';
import { cx, type Size, type StyledProps } from './cx';
import { CheckIcon, ChevronDownIcon, CloseIcon } from './icons';

export const Combobox = BaseCombobox.Root;

type ControlProps = StyledProps<ComponentProps<typeof BaseCombobox.Input>> & { size?: Size };

const Trigger = () => (
  <BaseCombobox.Trigger className={styles.trigger} aria-label="Open">
    <ChevronDownIcon />
  </BaseCombobox.Trigger>
);

/** Control for a single selection. */
export const ComboboxInput = ({
  size = 'md',
  className,
  ...props
}: Omit<ControlProps, 'size'> & {
  size?: Size;
}) => (
  <BaseCombobox.InputGroup className={cx(styles.combobox, className)} data-size={size}>
    <BaseCombobox.Input {...props} className={styles.input} />
    <Trigger />
  </BaseCombobox.InputGroup>
);

/** Control for `multiple` comboboxes, showing each selected value as a removable chip. */
export const ComboboxChipsInput = <Value,>({
  size = 'md',
  className,
  getLabel = value => String(value),
  ...props
}: Omit<ControlProps, 'size'> & { size?: Size; getLabel?: (value: Value) => string }) => (
  <BaseCombobox.InputGroup className={cx(styles.combobox, className)} data-size={size}>
    <BaseCombobox.Chips className={styles.chips}>
      <BaseCombobox.Value>
        {(selected: Value[]) => (
          <>
            {selected.map(value => (
              <BaseCombobox.Chip key={getLabel(value)} className={styles.chip}>
                {getLabel(value)}
                <BaseCombobox.ChipRemove
                  className={styles.chipRemove}
                  aria-label={`Remove ${getLabel(value)}`}
                >
                  <CloseIcon />
                </BaseCombobox.ChipRemove>
              </BaseCombobox.Chip>
            ))}
            <BaseCombobox.Input {...props} className={styles.input} />
          </>
        )}
      </BaseCombobox.Value>
    </BaseCombobox.Chips>
    <Trigger />
  </BaseCombobox.InputGroup>
);

export const ComboboxContent = ({
  children,
  emptyMessage = 'No results'
}: {
  children: ComponentProps<typeof BaseCombobox.List>['children'];
  emptyMessage?: ReactNode;
}) => (
  <BaseCombobox.Portal>
    <BaseCombobox.Positioner className={styles.positioner} sideOffset={4}>
      <BaseCombobox.Popup className={styles.popup}>
        <BaseCombobox.Empty className={styles.empty}>{emptyMessage}</BaseCombobox.Empty>
        <BaseCombobox.List>{children}</BaseCombobox.List>
      </BaseCombobox.Popup>
    </BaseCombobox.Positioner>
  </BaseCombobox.Portal>
);

export const ComboboxItem = ({
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseCombobox.Item>>) => (
  <BaseCombobox.Item {...props} className={cx(styles.item, className)}>
    {children}
    <BaseCombobox.ItemIndicator className={styles.indicator}>
      <CheckIcon />
    </BaseCombobox.ItemIndicator>
  </BaseCombobox.Item>
);
