import { Field as BaseField } from '@base-ui/react/field';
import type { ComponentProps } from 'react';
import { cx, type Size, type StyledProps } from './cx';
import { useLabels } from './LabelsProvider';
import styles from './Field.module.css';

export const Field = ({
  size = 'md',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseField.Root>> & { size?: Size }) => (
  <BaseField.Root {...props} className={cx(styles.field, className)} data-size={size} />
);

export const FieldLabel = ({
  optional = false,
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseField.Label>> & {
  /** Marks the field as optional. Fields are taken to be required otherwise. */
  optional?: boolean;
}) => {
  const labels = useLabels();
  return (
    <BaseField.Label {...props} className={cx(styles.label, className)}>
      {children}
      {optional && <span className={styles.optional}>{labels.optional}</span>}
    </BaseField.Label>
  );
};

export const FieldDescription = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseField.Description>>) => (
  <BaseField.Description {...props} className={cx(styles.description, className)} />
);

export const FieldError = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseField.Error>>) => (
  <BaseField.Error {...props} className={cx(styles.error, className)} />
);
