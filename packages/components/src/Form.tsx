import { Form as BaseForm } from '@base-ui/react/form';
import type { ComponentProps } from 'react';
import { cx, type StyledProps } from './cx';
import styles from './Form.module.css';

export const Form = ({
  spacing = 'relaxed',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseForm>> & { spacing?: 'compact' | 'relaxed' }) => (
  <BaseForm {...props} className={cx(styles.form, className)} data-spacing={spacing} />
);

export const FormActions = ({ className, ...props }: ComponentProps<'div'>) => (
  <div {...props} className={cx(styles.actions, className)} />
);
