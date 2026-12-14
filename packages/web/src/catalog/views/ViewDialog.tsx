import { t } from '../../i18n/i18n';
import type { SavedViewVisibility } from '@hyllahq/api-types/savedViewsContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { Input } from '@hyllahq/components/Input';
import { useState } from 'react';
import { errorMessage } from '../../attributes/attributeQueries';
import styles from './SavedViews.module.css';

/** Names a view and says who sees it. Mounted while open, so it starts from what it is given. */
export const ViewDialog = ({
  title,
  initial,
  error,
  pending,
  onSave,
  onClose
}: {
  title: string;
  initial: { name: string; visibility: SavedViewVisibility };
  error: Error | null;
  pending: boolean;
  onSave: (fields: { name: string; visibility: SavedViewVisibility }) => void;
  onClose: () => void;
}) => {
  const [name, setName] = useState(initial.name);
  const [shared, setShared] = useState(initial.visibility === 'workspace');
  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={event => {
            event.preventDefault();
            if (name.trim() !== '') {
              onSave({ name, visibility: shared ? 'workspace' : 'private' });
            }
          }}
        >
          <DialogBody>
            <div className={styles.form}>
              <Input
                aria-label={t('common.name')}
                placeholder={t('catalog.nameOfTheView')}
                maxLength={100}
                value={name}
                onChange={event => setName(event.target.value)}
              />
              <Checkbox checked={shared} onCheckedChange={checked => setShared(checked === true)}>
                {t('catalog.shareWithEveryoneInThis')}
              </Checkbox>
              {error && <p role="alert">{errorMessage(error)}</p>}
            </div>
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={pending || name.trim() === ''}>
              {t('common.save')}
            </Button>
          </DialogActions>
        </form>
      </DialogContent>
    </Dialog>
  );
};
