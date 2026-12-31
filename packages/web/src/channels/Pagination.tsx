import { Button } from '@hyllahq/components/Button';
import { t } from '../i18n/i18n';

export const PAGE = 25;

export const Pagination = ({
  offset,
  total,
  size = PAGE,
  onChange
}: {
  offset: number;
  total: number;
  /** How many are shown at a time */
  size?: number;
  onChange: (offset: number) => void;
}) => (
  <div>
    {offset > 0 && (
      <Button variant="ghost" onClick={() => onChange(Math.max(0, offset - size))}>
        {t('channels.publicationPreviousPage')}
      </Button>
    )}
    {offset + size < total && (
      <Button variant="ghost" onClick={() => onChange(offset + size)}>
        {t('channels.publicationNextPage')}
      </Button>
    )}
  </div>
);
