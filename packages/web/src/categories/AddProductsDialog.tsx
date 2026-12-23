import type { Category } from '@hyllahq/api-types/categoriesContract';
import { isSearchable } from '@hyllahq/api-types/entitiesContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { keepPreviousData, useMutation, useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './SmartCategoryProducts.module.css';

const SEARCH_DELAY_MS = 300;

/** Searches the records of a smart category's type and adds the chosen ones to it. */
export const AddProductsDialog = ({
  category,
  entityTypeId,
  onAdded,
  onClose
}: {
  category: Category;
  entityTypeId: string;
  /** Called when at least one was added, before closing */
  onAdded: () => Promise<unknown>;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQ(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<{ count: number; message: string } | null>(null);

  const query = isSearchable(q) ? q : undefined;
  const search = useQuery({
    queryKey: ['entities', 'categoryCandidates', workspace, entityTypeId, query ?? ''],
    queryFn: () =>
      api.entities.search({
        workspace,
        entity_type_id: entityTypeId,
        q: query,
        limit: 25,
        offset: 0
      }),
    placeholderData: keepPreviousData
  });
  const items = search.data?.items ?? [];

  const add = useMutation({
    mutationFn: async () => {
      const failures = new Map<string, unknown>();
      for (const id of chosen) {
        try {
          await api.classification.add({ workspace, id, category_id: category.id });
        } catch (error) {
          failures.set(id, error);
        }
      }
      if (failures.size < chosen.size) await onAdded();
      return failures;
    },
    onSuccess: failures => {
      if (failures.size === 0) {
        onClose();
        return;
      }
      // Those that failed stay chosen, to try again
      setChosen(new Set(failures.keys()));
      setFailed({ count: failures.size, message: errorMessage([...failures.values()][0]) });
    }
  });

  const toggle = (id: string, on: boolean) => {
    const next = new Set(chosen);
    if (on) next.add(id);
    else next.delete(id);
    setChosen(next);
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (chosen.size === 0) return;
    setFailed(null);
    add.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('categories.addProductsTo', { category: category.label })}</DialogTitle>
          <DialogDescription>{t('categories.addProductsHint')}</DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('categories.searchProducts')}</FieldLabel>
              <Input
                type="search"
                autoComplete="off"
                value={text}
                onChange={event => setText(event.target.value)}
                // Enter must not submit the dialog's form
                onKeyDown={event => event.key === 'Enter' && event.preventDefault()}
              />
            </Field>
            <ul className={styles.results} aria-label={t('categories.matchingProducts')}>
              {items.map(({ entity, title, family_label }) => (
                <li key={entity.id}>
                  <Checkbox
                    checked={chosen.has(entity.id)}
                    onCheckedChange={on => toggle(entity.id, on)}
                  >
                    <span>
                      {title ?? entity.id} <span className={styles.family}>{family_label}</span>
                    </span>
                  </Checkbox>
                </li>
              ))}
            </ul>
            <p className={styles.family} role="status">
              {search.data && items.length === 0 ? t('categories.noProductsMatch') : ''}
            </p>
            {(search.error || failed) && (
              <p className={styles.error} role="alert">
                {failed ? t('categories.couldntAddSome', failed) : errorMessage(search.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm type="submit" disabled={chosen.size === 0 || add.isPending}>
              {chosen.size === 0
                ? t('categories.addProducts')
                : t('categories.addSelected', { count: chosen.size })}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
