import type { CategoryRef } from '@hyllahq/api-types/taxonomiesContract';
import { Button } from '@hyllahq/components/Button';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { pathText } from './categoryPath';
import { CategoryPicker } from './CategoryPicker';
import styles from './MappingDialog.module.css';

/**
 * Edits where a category is placed in a tree of a channel: any number of places in a navigation
 * tree, or one category of an imported taxonomy. Nothing is saved until the dialog is.
 */
export const MappingDialog = ({
  title,
  description,
  tree,
  treeLabel,
  initial,
  inheritedFrom,
  multiple,
  pending,
  error,
  onSave,
  onClose
}: {
  title: string;
  description: string;
  tree: string;
  treeLabel: string;
  /** The places set on the category itself */
  initial: CategoryRef[];
  /** The category above whose places apply while none is set here */
  inheritedFrom: CategoryRef | null;
  /** Whether the tree takes several places, or only one */
  multiple: boolean;
  pending: boolean;
  error: unknown;
  onSave: (ids: string[]) => void;
  onClose: () => void;
}) => {
  const [places, setPlaces] = useState(initial);
  const unchanged =
    places.length === initial.length && places.every((place, i) => place.id === initial[i]?.id);

  const add = (place: CategoryRef) =>
    setPlaces(multiple ? [...places.filter(item => item.id !== place.id), place] : [place]);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    onSave(places.map(place => place.id));
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            {inheritedFrom && places.length === 0 && (
              <p className={styles.muted}>
                {t('categories.inheritedFrom', { category: pathText(inheritedFrom.path) })}
              </p>
            )}
            {places.length === 0 ? (
              <p className={styles.muted}>{t('categories.notMapped')}</p>
            ) : (
              <ul className={styles.places}>
                {places.map(place => (
                  <li key={place.id} className={styles.place}>
                    <span className={styles.text}>
                      <span>{pathText(place.path)}</span>
                      {place.external_id !== null && (
                        <span className={styles.mono}>{place.external_id}</span>
                      )}
                    </span>
                    <Button
                      variant="ghost"
                      tone="neutral"
                      size="sm"
                      aria-label={t('categories.removeMapping', { category: pathText(place.path) })}
                      onClick={() => setPlaces(places.filter(item => item.id !== place.id))}
                    >
                      {t('common.remove')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <CategoryPicker
              tree={tree}
              label={t('categories.mapTo', { tree: treeLabel })}
              onPick={add}
            />
            {error !== null && error !== undefined && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={pending || unchanged}>
              {t('common.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
