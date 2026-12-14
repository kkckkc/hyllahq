import { NumberField as BaseNumberField } from '@base-ui/react/number-field';
import { type ComponentProps, type ReactNode, useId } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import { MinusIcon, PlusIcon } from './icons';
import { useLabels } from './LabelsProvider';
import styles from './NumberField.module.css';

export type NumberFieldProps = StyledProps<ComponentProps<typeof BaseNumberField.Root>> & {
  label?: ReactNode;
  size?: Size;
};

export const NumberField = ({ label, size = 'md', className, id, ...props }: NumberFieldProps) => {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const { numberLocale } = useLabels();

  return (
    <BaseNumberField.Root
      locale={numberLocale}
      {...props}
      id={inputId}
      className={cx(styles.numberField, className)}
      data-size={size}
    >
      {label && (
        <BaseNumberField.ScrubArea>
          <label className={styles.label} htmlFor={inputId}>
            {label}
          </label>
        </BaseNumberField.ScrubArea>
      )}
      <BaseNumberField.Group className={styles.group}>
        <BaseNumberField.Decrement className={styles.step}>
          <MinusIcon />
        </BaseNumberField.Decrement>
        <BaseNumberField.Input className={styles.input} />
        <BaseNumberField.Increment className={styles.step}>
          <PlusIcon />
        </BaseNumberField.Increment>
      </BaseNumberField.Group>
    </BaseNumberField.Root>
  );
};
