import type { RecurringDefinition } from '@hyllahq/api-types/recurringContract';
import {
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogForm,
  DialogHeader,
  DialogTitle
} from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import channelStyles from '../channels/ChannelsPage.module.css';
import { RecurrenceFields } from './RecurrenceFields';
import { draftOf, newRecurrence, recurrenceOf } from './recurrenceTime';
import { useSaveRecurring } from './recurringQueries';

/** Sets when new versions of a publication are made. */
export const RecurringDialog = ({
  name,
  subject,
  definition,
  onClose
}: {
  name: string;
  subject: RecurringDefinition['subject'];
  /** Left out for a new schedule */
  definition?: RecurringDefinition;
  onClose: () => void;
}) => {
  const offset = format().utcOffset(new Date());
  const [recurrence, setRecurrence] = useState(() =>
    definition ? draftOf(definition.recurrence, offset) : newRecurrence()
  );
  const [runUnchanged, setRunUnchanged] = useState(definition?.run_unchanged ?? false);
  const save = useSaveRecurring(definition?.id, onClose);
  const incomplete = recurrence.type === 'weekdays' && recurrence.days.length === 0;

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent className={channelStyles.wide}>
        <DialogHeader>
          <DialogTitle>
            {definition ? t('recurring.editTitle', { name }) : t('recurring.addSchedule')}
          </DialogTitle>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            // The dialog may be shown over another one with a form
            event.stopPropagation();
            if (incomplete) return;
            save.mutate({
              subject,
              recurrence: recurrenceOf(recurrence, offset),
              run_unchanged: runUnchanged
            });
          }}
        >
          <DialogBody>
            {save.error && <p role="alert">{errorMessage(save.error)}</p>}
            <RecurrenceFields
              recurrence={recurrence}
              runUnchanged={runUnchanged}
              onChange={setRecurrence}
              onRunUnchangedChange={setRunUnchanged}
            />
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose} disabled={save.isPending}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm type="submit" disabled={incomplete || save.isPending}>
              {t('recurring.save')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
