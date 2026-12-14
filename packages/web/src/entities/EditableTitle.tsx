import { t } from '../i18n/i18n';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import styles from './EditableTitle.module.css';

/** A title that turns into a text field when clicked. Enter or leaving the field keeps the change. */
export const EditableTitle = ({
  value,
  label,
  editable,
  onChange
}: {
  value: string;
  /** What the field is called for assistive technology */
  label: string;
  editable: boolean;
  onChange: (value: string) => void;
}) => {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(value);

  if (!editable) return value;

  if (editing) {
    const commit = () => {
      if (text.trim() !== '') onChange(text);
      setEditing(false);
    };
    return (
      <Input
        autoFocus
        className={styles.input}
        aria-label={label}
        value={text}
        onChange={event => setText(event.target.value)}
        onBlur={commit}
        onKeyDown={event => {
          if (event.key === 'Enter') commit();
          if (event.key === 'Escape') setEditing(false);
        }}
      />
    );
  }

  return (
    <button
      type="button"
      className={styles.button}
      title={t('entities.clickToRename')}
      onClick={() => {
        setText(value);
        setEditing(true);
      }}
    >
      {value}
    </button>
  );
};
