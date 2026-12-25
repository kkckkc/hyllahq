import type { Category } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import {
  DialogClose,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { type ReactNode, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import styles from './CategoryDialog.module.css';

/**
 * The title, the description and a button that closes the dialog. The button comes first in the tab
 * order, so the dialog must say which of its fields has `autoFocus`.
 */
export const CategoryDialogHeader = ({
  title,
  description
}: {
  title: string;
  description: string;
}) => (
  <DialogHeader>
    <div className={styles.head}>
      <div className={styles.headText}>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </div>
      <DialogClose
        render={<Button variant="ghost" tone="neutral" size="sm" aria-label={t('common.close')} />}
      >
        <CloseIcon />
      </DialogClose>
    </div>
  </DialogHeader>
);

/** A control below its label, which is tied to it by the id that the control is given. */
export const DialogField = ({
  label,
  children
}: {
  label: string;
  children: (id: string) => ReactNode;
}) => {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      {children(id)}
    </div>
  );
};

/** Chooses the category that another one is below, or the top level as ''. */
export const ParentField = ({
  value,
  options,
  autoFocus = false,
  onChange
}: {
  value: string;
  options: { category: Category; depth: number }[];
  autoFocus?: boolean;
  onChange: (parentId: string) => void;
}) => (
  <DialogField label={t('categories.parent')}>
    {id => (
      <select
        id={id}
        // biome-ignore lint/a11y/noAutofocus: otherwise the close button of the dialog has the focus
        autoFocus={autoFocus}
        className={styles.select}
        value={value}
        onChange={event => onChange(event.target.value)}
      >
        <option value="">{t('categories.topLevel')}</option>
        {options.map(({ category, depth }) => (
          <option key={category.id} value={category.id}>
            {'  '.repeat(depth)}
            {category.label}
          </option>
        ))}
      </select>
    )}
  </DialogField>
);

/** The code in a line of its own: that of a new item can be edited, an existing one keeps its. */
export const CodeLine = ({
  code,
  locked,
  onChange
}: {
  code: string;
  locked: boolean;
  onChange?: (code: string) => void;
}) => {
  const [editing, setEditing] = useState(false);
  return (
    <div className={styles.codeLine}>
      <span className={styles.muted}>{t('common.code')}</span>
      {editing ? (
        <Input
          required
          className={styles.codeInput}
          aria-label={t('common.code')}
          pattern="[a-z][a-z0-9_]*"
          maxLength={64}
          value={code}
          onChange={event => onChange?.(event.target.value)}
        />
      ) : (
        <>
          <span className={styles.mono}>{code}</span>
          {!locked && (
            <button type="button" className={styles.link} onClick={() => setEditing(true)}>
              {t('common.edit')}
            </button>
          )}
        </>
      )}
      <span className={styles.muted}>
        · {locked ? t('lib.theCodeCannotBeChanged') : t('categories.codeUsedBy')}
      </span>
    </div>
  );
};

/** Why saving failed, if it did. */
export const FormError = ({ error }: { error: unknown }) =>
  error !== null &&
  error !== undefined && (
    <p className={styles.error} role="alert">
      {errorMessage(error)}
    </p>
  );
