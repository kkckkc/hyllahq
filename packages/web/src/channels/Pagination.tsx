import { Button } from '@hyllahq/components/Button';
import { t } from '../i18n/i18n';

export const PAGE = 25;

export const Pagination = ({
  offset,
  total,
  onChange
}: {
  offset: number;
  total: number;
  onChange: (offset: number) => void;
}) => (
  <div>
    {offset > 0 && (
      <Button variant="ghost" onClick={() => onChange(Math.max(0, offset - PAGE))}>
        {t('channels.publicationPreviousPage')}
      </Button>
    )}
    {offset + PAGE < total && (
      <Button variant="ghost" onClick={() => onChange(offset + PAGE)}>
        {t('channels.publicationNextPage')}
      </Button>
    )}
  </div>
);
