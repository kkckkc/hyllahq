import type { Category } from '@hyllahq/api-types/categoriesContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './CategoryDialog.module.css';
import { CategoryDialogHeader, FormError } from './CategoryDialogParts';
import { type Kind, KindPicker } from './KindPicker';
import { draftOf, newRuleDraft, type RuleDraft, ruleOf } from './ruleDraft';
import { RuleEditor } from './RuleEditor';
import { RuleMatches } from './RuleMatches';
import { useSave } from './useCategorySave';

/** Changes the rules of a category, or whether it has any, beside the records they match. */
export const CategoryCriteriaDialog = ({
  category,
  onClose
}: {
  category: Category;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const types = useQuery(entityTypesQuery(workspace)).data ?? [];
  const [kind, setKind] = useState<Kind>(category.rule === null ? 'manual' : 'smart');
  const [changed, setDraft] = useState<RuleDraft | null>(
    category.rule ? draftOf(category.rule) : null
  );
  const draft = changed ?? newRuleDraft(types.find(type => type.can_be_categorized)?.id ?? '');
  const smart = kind === 'smart';

  const { save, error } = useSave(
    () => api.categories.update({ workspace, id: category.id, rule: smart ? ruleOf(draft) : null }),
    onClose
  );

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    save.mutate();
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent className={styles.dialog}>
        <CategoryDialogHeader
          title={t('categories.criteriaOf', { category: category.label })}
          description={t('categories.categoriesAreForNavigationMoving')}
        />
        <DialogForm onSubmit={submit}>
          <DialogBody className={styles.split}>
            <div className={styles.setup}>
              <KindPicker autoFocus kind={kind} onChange={setKind} />
              {smart && (
                <section aria-label={t('categories.rulesHeading')} className={styles.rules}>
                  <RuleEditor draft={draft} onChange={setDraft} />
                </section>
              )}
              <FormError error={error} />
            </div>
            <section aria-label={t('categories.matchingProducts')} className={styles.preview}>
              {smart ? (
                draft.entityTypeId !== '' && (
                  <RuleMatches draft={draft} note={t('categories.membershipUpdatesExisting')} />
                )
              ) : (
                <div className={styles.empty}>
                  <span className={styles.muted}>{t('categories.manualHolds')}</span>
                </div>
              )}
            </section>
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={save.isPending || (smart && draft.entityTypeId === '')}
            >
              {t('common.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
