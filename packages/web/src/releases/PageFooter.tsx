import { Button } from '@hyllahq/components/Button';
import { format, t } from '../i18n/i18n';
import styles from './Releases.module.css';

/** Which part of a list is shown, and the ways to the parts beside it. */
export const PageFooter = ({
  offset,
  shown,
  total,
  size,
  onChange
}: {
  offset: number;
  /** How many are on this page */
  shown: number;
  total: number;
  /** How many a page holds at most */
  size: number;
  onChange: (offset: number) => void;
}) => (
  <div className={styles.pages}>
    <span className={styles.hint}>
      {t('releases.shown', {
        from: format().number(offset + 1),
        to: format().number(offset + shown),
        total: format().number(Math.max(total, offset + shown))
      })}
    </span>
    <Button
      size="sm"
      tone="neutral"
      disabled={offset === 0}
      onClick={() => onChange(Math.max(0, offset - size))}
    >
      {t('channels.publicationPreviousPage')}
    </Button>
    <Button
      size="sm"
      tone="neutral"
      disabled={offset + size >= total}
      onClick={() => onChange(offset + size)}
    >
      {t('channels.publicationNextPage')}
    </Button>
  </div>
);
