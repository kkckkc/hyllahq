import type { Category } from '@hyllahq/api-types/categoriesContract';
import { Button } from '@hyllahq/components/Button';
import { Checkbox } from '@hyllahq/components/Checkbox';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { CloseIcon } from '@hyllahq/components/icons';
import { Input } from '@hyllahq/components/Input';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { shownIdentifier } from '../catalog/shownIdentifier';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useQuickSearch } from '../search/quickSearchQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import dialogStyles from './CategoryDialog.module.css';
import { CategoryDialogHeader } from './CategoryDialogParts';
import styles from './CategoryProducts.module.css';

type Failure = { id: string; title: string; message: string };

/** Finds records and places those ticked in the category. */
export const AddProductsDialog = ({
  category,
  onAdded,
  onClose
}: {
  category: Category;
  /** Called when at least one record was added, also when others failed */
  onAdded: () => Promise<void>;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  /** Titles by record id, kept while searching for more */
  const [picked, setPicked] = useState<ReadonlyMap<string, string>>(new Map());
  const [failures, setFailures] = useState<Failure[]>([]);
  const search = useQuickSearch(workspace, text.trim(), true);

  const pick = (id: string, title: string, on: boolean) =>
    setPicked(current => {
      const next = new Map(current);
      if (on) next.set(id, title);
      else next.delete(id);
      return next;
    });

  const add = useMutation({
    mutationFn: async (records: ReadonlyMap<string, string>) => {
      const failed: Failure[] = [];
      for (const [id, title] of records) {
        try {
          await api.classification.add({ workspace, id, category_id: category.id });
        } catch (error) {
          failed.push({ id, title, message: errorMessage(error) });
        }
      }
      if (failed.length < records.size) await onAdded();
      return failed;
    },
    onSuccess: failed => {
      if (failed.length === 0) {
        onClose();
        return;
      }
      setFailures(failed);
      setPicked(new Map(failed.map(({ id, title }) => [id, title])));
    }
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (picked.size === 0 || add.isPending) return;
    setFailures([]);
    add.mutate(picked);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <CategoryDialogHeader
          title={t('categories.addProductsTo', { category: category.label })}
          description={`${t('categories.addProductsHint')}${
            category.criteria === null ? '' : ` ${t('categories.addProductsPins')}`
          }`}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={dialogStyles.body}>
            <Input
              type="search"
              autoFocus
              autoComplete="off"
              spellCheck={false}
              aria-label={t('categories.findProducts')}
              placeholder={t('categories.findProductsPlaceholder')}
              value={text}
              onChange={event => setText(event.target.value)}
              // Enter is for the search here, not for adding what is ticked so far
              onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
            />
            {search.items.length > 0 && (
              <ul className={styles.results} aria-label={t('categories.matchingProducts')}>
                {search.items.map(item => (
                  <li key={item.id} className={styles.result}>
                    <Checkbox
                      checked={picked.has(item.id)}
                      disabled={add.isPending}
                      onCheckedChange={checked => pick(item.id, item.title, checked === true)}
                    >
                      <span>
                        {item.title}{' '}
                        <span className={styles.mono}>
                          {shownIdentifier(
                            {
                              id: item.id,
                              ...(item.identifier === undefined
                                ? {}
                                : { identifier: item.identifier })
                            },
                            item.title
                          )}
                        </span>
                        {item.variant && (
                          <span className={styles.variant}>{t('categories.variant')}</span>
                        )}
                      </span>
                    </Checkbox>
                  </li>
                ))}
              </ul>
            )}
            <p className={styles.muted} role="status">
              {search.failed
                ? t('categories.productSearchFailed')
                : text.trim() !== '' && !search.searching && search.items.length === 0
                  ? t('categories.noProductsMatch')
                  : search.more
                    ? t('categories.moreProductsMatch')
                    : ''}
            </p>
            {picked.size > 0 && (
              <ul className={styles.selected} aria-label={t('categories.selectedProducts')}>
                {[...picked].map(([id, title]) => (
                  <li key={id}>
                    <Button
                      variant="outline"
                      tone="neutral"
                      size="sm"
                      aria-label={t('categories.unselectProduct', { product: title })}
                      disabled={add.isPending}
                      onClick={() => pick(id, title, false)}
                    >
                      {title}
                      <CloseIcon />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {failures.length > 0 && (
              <div role="alert" className={dialogStyles.error}>
                {t('categories.productsNotAdded')}
                <ul>
                  {failures.map(({ id, title, message }) => (
                    <li key={id}>
                      {title}: {message}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={picked.size === 0 || add.isPending}>
              {add.isPending
                ? t('common.adding')
                : picked.size === 0
                  ? t('common.add')
                  : t('categories.addCount', { count: picked.size })}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
