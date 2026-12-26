import type { RecurringDefinition } from '@hyllahq/api-types/recurringContract';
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
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { PublicationTargetsField } from '../channels/PublicationPanel';
import { EditableReleaseCriteria } from '../channels/ReleaseCriteria';
import { useCriteria } from '../criteria/useCriteria';
import { format, t } from '../i18n/i18n';
import channelStyles from '../channels/ChannelsPage.module.css';
import { RecurrenceFields } from './RecurrenceFields';
import { draftOf, newRecurrence, recurrenceOf } from './recurrenceTime';
import { useSaveRecurring } from './recurringQueries';

/** Sets when something is repeated, and for a release what it is called and where it goes. */
export const RecurringDialog = ({
  name,
  subject: initial,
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
  const [subject, setSubject] = useState(initial);
  const [recurrence, setRecurrence] = useState(() =>
    definition ? draftOf(definition.recurrence, offset) : newRecurrence()
  );
  const [runUnchanged, setRunUnchanged] = useState(definition?.run_unchanged ?? false);
  const save = useSaveRecurring(definition?.id, onClose);
  // A saved view stays followed until a copy of its criteria is edited
  const criteria = useCriteria({
    of: definition?.id ?? '',
    filter: definition?.criteria?.record_filter ?? null,
    own:
      subject.kind === 'release' ? { channel: subject.channel, locale: subject.locale } : undefined
  });
  const incomplete =
    criteria.unfinished ||
    (recurrence.type === 'weekdays' && recurrence.days.length === 0) ||
    (subject.kind === 'release' && (subject.name.trim() === '' || subject.targets.length === 0));

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent className={channelStyles.wide}>
        <DialogHeader>
          <DialogTitle>
            {definition ? t('recurring.editTitle', { name }) : t('recurring.addSchedule')}
          </DialogTitle>
          {definition?.subject.kind === 'release' && (
            <DialogDescription>{t('recurring.editHelp')}</DialogDescription>
          )}
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            // The dialog may be shown over another one with a form
            event.stopPropagation();
            if (incomplete) return;
            save.mutate({
              subject:
                subject.kind === 'release' && criteria.draft !== null
                  ? {
                      ...subject,
                      selection: {
                        entity_type_id: subject.selection.entity_type_id,
                        record_filter: criteria.filter,
                        ready: subject.selection.ready
                      }
                    }
                  : subject,
              recurrence: recurrenceOf(recurrence, offset),
              run_unchanged: runUnchanged
            });
          }}
        >
          <DialogBody>
            {save.error && <p role="alert">{errorMessage(save.error)}</p>}
            {subject.kind === 'release' && (
              <Field>
                <FieldLabel>{t('common.name')}</FieldLabel>
                <Input
                  required
                  maxLength={100}
                  value={subject.name}
                  onChange={event => setSubject({ ...subject, name: event.target.value })}
                />
              </Field>
            )}
            {subject.kind === 'release' && definition?.criteria && (
              <EditableReleaseCriteria
                entityTypeId={subject.selection.entity_type_id}
                criteria={criteria}
                view={definition.criteria.view}
                own={{ channel: subject.channel, locale: subject.locale }}
              />
            )}
            <RecurrenceFields
              recurrence={recurrence}
              runUnchanged={runUnchanged}
              onChange={setRecurrence}
              onRunUnchangedChange={setRunUnchanged}
            />
            {subject.kind === 'release' && (
              <PublicationTargetsField
                channel={subject.channel}
                locale={subject.locale}
                selected={subject.targets}
                onChange={targets => setSubject({ ...subject, targets })}
              />
            )}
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
