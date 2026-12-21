import type { StructuralChange } from '@hyllahq/api-types/structuralChangesContract';
import { t } from '../i18n/i18n';
import type { ChangeRequestItemInput } from '@hyllahq/api-types/changeRequestsContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useProposeChanges } from './changeRequestQueries';

/**
 * Sends the unsaved edits of a record as a change request instead of saving them: kept as a draft
 * for later, or submitted to the people who approve. The record is not changed.
 */
export const ProposeDialog = ({
  entityId,
  items,
  structuralChanges = [],
  expectedStructure,
  draft,
  onProposed,
  onClose
}: {
  entityId: string;
  items: ChangeRequestItemInput[];
  structuralChanges?: StructuralChange[];
  expectedStructure?: string | undefined;
  draft?: { id: string; title: string } | undefined;
  /** Called once the request is made, so the edits can be put away. */
  onProposed: () => void;
  onClose: () => void;
}) => {
  const toasts = useToast();
  const propose = useProposeChanges();
  const [title, setTitle] = useState(draft?.title ?? '');
  const [error, setError] = useState<unknown>(null);

  const send = (submit: boolean) => {
    setError(null);
    propose.mutate(
      {
        entity_id: entityId,
        title: title.trim(),
        items,
        structural_changes: structuralChanges,
        ...(expectedStructure ? { expected_structure: expectedStructure } : {}),
        submit,
        ...(draft ? { draftId: draft.id } : {})
      },
      {
        onSuccess: () => {
          toasts.add({
            title: submit ? t('changes.sentForApproval') : t('changes.draftSaved'),
            description: submit
              ? t('changes.theChangesGoLiveWhen')
              : t('changes.submitItFromTheChanges')
          });
          onProposed();
          onClose();
        },
        onError: setError
      }
    );
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (title.trim() !== '') send(true);
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('changes.proposeChanges')}</DialogTitle>
          <DialogDescription>
            {t('changes.heldBack', { count: items.length + structuralChanges.length })}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('changes.whatIsThisChangeFor')}</FieldLabel>
              <Input
                value={title}
                maxLength={200}
                autoFocus
                onChange={event => setTitle(event.target.value)}
              />
            </Field>
            {error !== null && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button
              type="button"
              variant="outline"
              tone="neutral"
              disabled={title.trim() === '' || propose.isPending}
              onClick={() => send(false)}
            >
              {t('changes.saveAsDraft')}
            </Button>
            <Button type="submit" disabled={title.trim() === '' || propose.isPending}>
              {propose.isPending ? t('changes.sending') : t('changes.submitForApproval')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
