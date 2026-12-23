import { Button } from '@hyllahq/components/Button';
import { CommentIcon } from '@hyllahq/components/icons';
import { format, t } from '../i18n/i18n';
import styles from './Comments.module.css';

/** Opens the comments on something, showing how many threads on it are open. */
export const CommentButton = ({
  label,
  open,
  onShow,
  text
}: {
  /** What is commented on, to tell the buttons apart for screen readers */
  label: string;
  open: number;
  onShow: () => void;
  text?: string;
}) => (
  <Button
    type="button"
    size="sm"
    variant="ghost"
    tone="neutral"
    aria-label={`${text ?? t('comments.comment')}: ${label}. ${t('comments.count', { count: open })}`}
    onClick={onShow}
  >
    {text ?? t('comments.comment')}
    {open > 0 && ` (${format().number(open)})`}
  </Button>
);

/**
 * A comment icon for the corner of a field, lit with the number of open threads when there are
 * some. Opens the comments on the field.
 */
export const CommentMarker = ({
  label,
  open,
  onShow
}: {
  /** What is commented on, to tell the markers apart for screen readers */
  label: string;
  open: number;
  onShow: () => void;
}) => (
  <button
    type="button"
    className={styles.marker}
    data-active={open > 0 || undefined}
    aria-label={`${t('comments.comment')}: ${label}. ${t('comments.count', { count: open })}`}
    title={`${t('comments.count', { count: open })} · ${t('comments.shortcut')}`}
    onClick={onShow}
  >
    <CommentIcon />
    {open > 0 && format().number(open)}
  </button>
);
