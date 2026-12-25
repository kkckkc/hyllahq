import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import type { ReactNode } from 'react';
import styles from './SettingsGrid.module.css';

/** The settings of a type as rows: the label to the left, the control to the right. */
export const SettingsGrid = ({ children }: { children: ReactNode }) => (
  <div className={styles.grid}>{children}</div>
);

export const SettingRow = ({
  label,
  optional,
  description,
  descriptionIn = 'control',
  children
}: {
  label: ReactNode;
  optional?: boolean;
  /** Help text */
  description?: ReactNode;
  /** Under the control, or under the label; the latter suits a switch, which is a single line */
  descriptionIn?: 'control' | 'label';
  children: ReactNode;
}) => (
  <Field className={styles.row}>
    <div className={styles.caption}>
      <FieldLabel optional={optional} className={styles.label}>
        {label}
      </FieldLabel>
      {description && descriptionIn === 'label' && (
        <FieldDescription>{description}</FieldDescription>
      )}
    </div>
    <div className={styles.control}>
      {children}
      {description && descriptionIn === 'control' && (
        <FieldDescription>{description}</FieldDescription>
      )}
    </div>
  </Field>
);
