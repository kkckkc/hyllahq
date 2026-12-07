import { Fieldset as BaseFieldset } from '@base-ui/react/fieldset';
import type { ComponentProps, ReactNode } from 'react';
import { cx, type StyledProps } from './cx';
import styles from './Fieldset.module.css';

/**
 * A titled group of controls. `section` rules the heading off from the content, and can hold a
 * `FieldsetAction` at the end of the heading.
 */
export const Fieldset = ({
  variant = 'plain',
  className,
  ...props
}: StyledProps<ComponentProps<typeof BaseFieldset.Root>> & {
  variant?: 'plain' | 'boxed' | 'section';
}) => (
  <BaseFieldset.Root {...props} className={cx(styles.fieldset, className)} data-variant={variant} />
);

export const FieldsetLegend = ({
  icon,
  supplementary,
  className,
  children,
  ...props
}: StyledProps<ComponentProps<typeof BaseFieldset.Legend>> & {
  /** An icon, or a string or number for a numbered step. Section variant only. */
  icon?: ReactNode;
  /** Lighter text after the title. Section variant only. */
  supplementary?: string;
}) => (
  <BaseFieldset.Legend {...props} className={cx(styles.legend, className)}>
    {icon !== undefined && icon !== null && icon !== false && (
      <span
        aria-hidden="true"
        className={typeof icon === 'string' || typeof icon === 'number' ? styles.step : styles.icon}
      >
        {icon}
      </span>
    )}
    {children}
    {supplementary && <span className={styles.supplementary}>{supplementary}</span>}
  </BaseFieldset.Legend>
);

/** Controls at the end of a section heading, such as a button. Kept out of the legend text. */
export const FieldsetAction = ({ className, ...props }: ComponentProps<'div'>) => (
  <div {...props} className={cx(styles.action, className)} />
);
