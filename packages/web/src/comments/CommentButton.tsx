import { Button } from '@hyllahq/components/Button';
import { format, t } from '../i18n/i18n';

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
