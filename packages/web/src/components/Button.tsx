import type { ComponentProps } from 'react';
import styles from './Button.module.css';

export const Button = ({ type = 'button', ...props }: ComponentProps<'button'>) => (
  <button type={type} className={styles.button} {...props} />
);
