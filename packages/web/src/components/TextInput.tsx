import type { ComponentProps } from 'react';
import styles from './TextInput.module.css';

type Props = ComponentProps<'input'> & { label: string };

export const TextInput = ({ label, ...props }: Props) => (
  <label className={styles.field}>
    {label}
    <input className={styles.input} {...props} />
  </label>
);
