import { ARCHIVE_NOTE_LENGTH, type ArchiveTiming } from '@hyllahq/api-types/archiveContract';
import { type ArchiveReason, archiveReasons } from '@hyllahq/api-types/entitiesContract';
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
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Radio, RadioGroup } from '@hyllahq/components/RadioGroup';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { api } from '../lib/apiClient';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** Shows what archiving a record does to channels and other work, then does it. */
export const ArchiveDialog = ({
  entityId,
  title,
  onClose,
  onArchived
}: {
  entityId: string;
  title: string;
  onClose: () => void;
  onArchived: () => Promise<void>;
}) => {
  const workspace = useWorkspaceId();
  const client = useQueryClient();
  const canPublish = useCan('schema.edit');
  const impact = useQuery({
    queryKey: ['archive-impact', workspace, entityId],
    queryFn: () => api.archive.impact({ workspace, id: entityId }),
    gcTime: 0
  });
  const [when, setWhen] = useState<ArchiveTiming>('next');
  const [reason, setReason] = useState<ArchiveReason>('discontinued');
  const [note, setNote] = useState('');
  const [redirect, setRedirect] = useState('');
  const reasons = archiveReasons.map(value => ({ value, label: t(`archive.reason_${value}`) }));

  const archive = useMutation({
    mutationFn: () =>
      api.archive.archive({
        workspace,
        id: entityId,
        when,
        reason,
        ...(note.trim() === '' ? {} : { note }),
        ...(redirect.trim() === '' ? {} : { redirect_url: redirect.trim() })
      }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['archived', workspace] });
      await onArchived();
      onClose();
    }
  });

  const affected = impact.data
    ? [
        ...impact.data.bundles.map(bundle =>
          t('archive.bundle', { type: bundle.type_label, title: bundle.title })
        ),
        ...impact.data.relations.map(relation =>
          t('archive.relation', { type: relation.type_label, title: relation.title })
        ),
        ...(impact.data.change_requests > 0
          ? [t('archive.reviews', { count: impact.data.change_requests })]
          : []),
        ...(impact.data.translations > 0
          ? [t('archive.translationValues', { count: impact.data.translations })]
          : []),
        ...impact.data.releases.map(release => t('archive.release', { name: release.name }))
      ]
    : [];
  const failure = impact.error ?? archive.error;

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('archive.title', { title })}</DialogTitle>
          <DialogDescription>
            {t('archive.description')}{' '}
            {impact.data && impact.data.variants > 0
              ? t('archive.variants', { count: impact.data.variants })
              : null}
          </DialogDescription>
        </DialogHeader>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            archive.mutate();
          }}
        >
          <DialogBody>
            {canPublish && (
              <Field>
                <FieldLabel>{t('archive.when')}</FieldLabel>
                <RadioGroup
                  aria-label={t('archive.when')}
                  value={when}
                  onValueChange={value => setWhen(value as ArchiveTiming)}
                >
                  <Radio value="next">{t('archive.next')}</Radio>
                  <Radio value="now">{t('archive.now')}</Radio>
                </RadioGroup>
                <FieldDescription>
                  {when === 'now' ? t('archive.nowHint') : t('archive.nextHint')}
                </FieldDescription>
              </Field>
            )}
            {impact.data && (
              <>
                <h3>{t('archive.channels')}</h3>
                {impact.data.targets.length === 0 ? (
                  <p>{t('archive.noTargets')}</p>
                ) : (
                  <ul>
                    {impact.data.targets.map(target => (
                      <li key={target.target_id}>
                        {target.channel_label} · {target.target_name}:{' '}
                        {t(`archive.${target.outcome}`)}
                        {!target.enabled && target.outcome !== 'not_listed'
                          ? ` ${t('archive.disabled')}`
                          : ''}
                      </li>
                    ))}
                  </ul>
                )}
                <h3>{t('archive.affected')}</h3>
                {affected.length === 0 ? (
                  <p>{t('archive.nothingAffected')}</p>
                ) : (
                  <ul>
                    {affected.map((line, index) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: two relations may read alike
                      <li key={index}>{line}</li>
                    ))}
                  </ul>
                )}
              </>
            )}
            <Field>
              <FieldLabel>{t('archive.reason')}</FieldLabel>
              <Select
                items={reasons}
                value={reason}
                onValueChange={value => setReason(value as ArchiveReason)}
              >
                <SelectTrigger aria-label={t('archive.reason')} />
                <SelectContent>
                  {reasons.map(item => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>{t('archive.note')}</FieldLabel>
              <Input
                value={note}
                maxLength={ARCHIVE_NOTE_LENGTH}
                onChange={event => setNote(event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel>{t('archive.redirect')}</FieldLabel>
              <Input
                type="url"
                pattern="https?://.+"
                value={redirect}
                onChange={event => setRedirect(event.target.value)}
              />
              <FieldDescription>{t('archive.redirectHint')}</FieldDescription>
            </Field>
            {failure && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(failure)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <Button type="button" variant="ghost" tone="neutral" onClick={onClose}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={impact.isPending || archive.isPending}>
              {archive.isPending ? t('archive.archiving') : t('archive.confirm')}
            </Button>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
