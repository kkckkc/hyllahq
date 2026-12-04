import { Fieldset as BaseFieldset } from '@base-ui/react/fieldset';
import type { ComponentProps } from 'react';
import { cx, type StyledProps } from './cx';
import styles from './Fieldset.module.css';

export const Fieldset = ({
  variant = 'plain',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseFieldset.Root>> & { variant?: 'plain' | 'boxed' }) => (
  <BaseFieldset.Root {...props} className={cx(styles.fieldset, className)} data-variant={variant} />
);

export const FieldsetLegend = ({
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseFieldset.Legend>>) => (
  <BaseFieldset.Legend {...props} className={cx(styles.legend, className)} />
);
