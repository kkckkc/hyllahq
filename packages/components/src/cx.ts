export type Size = 'sm' | 'md' | 'lg';
export type Tone = 'primary' | 'neutral' | 'danger';

/** Base UI also accepts a function as className; these components only take a string. */
export type StyledProps<T> = Omit<T, 'className'> & { className?: string | undefined };

export const cx = (...classes: (string | undefined)[]) => classes.filter(Boolean).join(' ');
