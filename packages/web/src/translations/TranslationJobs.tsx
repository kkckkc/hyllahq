import {
  AI_TRANSLATION_SERVICE,
  MAX_AI_TRANSLATION_JOB_VALUES,
  type TranslationJob,
  type TranslationJobStatus,
  type TranslationLanguage
} from '@hyllahq/api-types/translationsContract';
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
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useToast } from '@hyllahq/components/Toast';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { relativeTime } from '../catalog/relativeTime';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import {
  translationJobsQuery,
  translationServicesQuery,
  useSendTranslationJob,
  useTranslationJobAction
} from './translationQueries';
import styles from './TranslationsPage.module.css';

const statusLabel = (status: TranslationJobStatus) =>
  ({
    sending: t('translations.jobSending'),
    in_progress: t('translations.jobInProgress'),
    completed: t('translations.jobCompleted'),
    failed: t('translations.jobFailed'),
    cancelled: t('translations.jobCancelled')
  })[status];

const isOpen = (job: TranslationJob) => job.status === 'sending' || job.status === 'in_progress';

/** Sends what is left to translate into a language to a translation service. */
const SendDialog = ({
  language,
  onClose
}: {
  language: TranslationLanguage;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const toasts = useToast();
  const services = useQuery(translationServicesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const [service, setService] = useState('');
  const [name, setName] = useState('');
  const [entityType, setEntityType] = useState('');
  const send = useSendTranslationJob();
  const chosen = service === '' ? services.data?.[0]?.code : service;
  const count = language.missing + language.outdated;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (chosen === undefined) return;
    send.mutate(
      {
        locale: language.locale,
        service: chosen,
        ...(name.trim() === '' ? {} : { name: name.trim() }),
        ...(entityType === '' ? {} : { entity_type_id: entityType })
      },
      {
        onSuccess: job => {
          toasts.add({ title: t('translations.jobSent', { count: job.items.total }) });
          onClose();
        }
      }
    );
  };

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('translations.sendToService')}</DialogTitle>
          <DialogDescription>
            {t('translations.sendDescription', { count, locale: language.label })}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('translations.service')}</FieldLabel>
              <select
                className={styles.select}
                aria-label={t('translations.service')}
                value={chosen ?? ''}
                onChange={event => setService(event.target.value)}
              >
                {services.data?.map(candidate => (
                  <option key={candidate.code} value={candidate.code}>
                    {candidate.label}
                  </option>
                ))}
              </select>
            </Field>
            {chosen === AI_TRANSLATION_SERVICE && (
              <p className={styles.muted}>
                {t('translations.aiNote', { count: MAX_AI_TRANSLATION_JOB_VALUES })}
              </p>
            )}
            <Field>
              <FieldLabel>{t('translations.onlyEntityType')}</FieldLabel>
              <select
                className={styles.select}
                aria-label={t('translations.onlyEntityType')}
                value={entityType}
                onChange={event => setEntityType(event.target.value)}
              >
                <option value="">{t('translations.everyEntityType')}</option>
                {entityTypes.data?.map(candidate => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('translations.jobName')}</FieldLabel>
              <Input
                value={name}
                maxLength={200}
                placeholder={t('translations.jobNamePlaceholder', { locale: language.label })}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            {send.error && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(send.error)}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.cancel')}</DialogCancel>
            <DialogConfirm
              type="submit"
              disabled={send.isPending || chosen === undefined || count === 0}
            >
              {t('translations.send')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};

/** One job: where its values stand, and what can still be done with it. */
const JobRow = ({ job }: { job: TranslationJob }) => {
  const toasts = useToast();
  const act = useTranslationJobAction();
  const run = (action: 'check' | 'cancel') =>
    act.mutate(
      { id: job.id, action },
      {
        onSuccess: () =>
          toasts.add({
            title: action === 'check' ? t('translations.jobChecking') : t('translations.jobStopped')
          }),
        onError: error =>
          toasts.add({
            title: t('translations.couldNotUpdateJob'),
            description: errorMessage(error),
            type: 'danger'
          })
      }
    );
  const { items } = job;
  return (
    <li className={styles.job}>
      <div className={styles.jobTop}>
        <span className={styles.jobName}>{job.name}</span>
        <span className={styles.tag} data-status={`job-${job.status}`}>
          {statusLabel(job.status)}
        </span>
      </div>
      <div className={styles.jobMeta}>
        {job.service_label ?? job.service} ·{' '}
        <span title={format().dateTime(job.created_at)}>{relativeTime(job.created_at)}</span>
        {job.created_by && <> · {job.created_by.name}</>}
      </div>
      <div className={styles.jobMeta}>
        {t('translations.jobCounts', {
          total: items.total,
          returned: items.applied + items.submitted,
          waiting: items.sent
        })}
        {items.submitted > 0 && <> · {t('translations.jobInReview', { count: items.submitted })}</>}
        {items.failed > 0 && <> · {t('translations.jobRefused', { count: items.failed })}</>}
      </div>
      {job.message && <p className={styles.jobMessage}>{job.message}</p>}
      {isOpen(job) && (
        <div className={styles.jobActions}>
          {job.status === 'in_progress' && job.service !== AI_TRANSLATION_SERVICE && (
            <Button
              variant="ghost"
              tone="neutral"
              size="sm"
              disabled={act.isPending}
              onClick={() => run('check')}
            >
              {t('translations.checkNow')}
            </Button>
          )}
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            disabled={act.isPending}
            onClick={() => run('cancel')}
          >
            {t('translations.cancelJob')}
          </Button>
        </div>
      )}
    </li>
  );
};

/**
 * The jobs a language was sent to translation services in, and a way to send another. Shown only
 * when there is an AI model or a plugin adds a service.
 */
export const TranslationJobs = ({ language }: { language: TranslationLanguage }) => {
  const workspace = useWorkspaceId();
  const services = useQuery(translationServicesQuery(workspace));
  const jobs = useQuery(translationJobsQuery(workspace, language.locale));
  const [sending, setSending] = useState(false);
  if (!services.data?.length) return null;
  return (
    <section aria-labelledby="translation-jobs" className={styles.jobs}>
      <div className={styles.jobsHeader}>
        <h2 id="translation-jobs" className={styles.jobsTitle}>
          {t('translations.serviceJobs')}
        </h2>
        <Button
          size="sm"
          variant="outline"
          tone="neutral"
          disabled={language.missing + language.outdated === 0}
          onClick={() => setSending(true)}
        >
          {t('translations.sendToService')}
        </Button>
      </div>
      {jobs.error && <p role="alert">{errorMessage(jobs.error)}</p>}
      {jobs.data?.items.length === 0 && (
        <p className={styles.muted}>{t('translations.noJobs', { locale: language.label })}</p>
      )}
      {jobs.data && jobs.data.items.length > 0 && (
        <ul className={styles.jobList}>
          {jobs.data.items.map(job => (
            <JobRow key={job.id} job={job} />
          ))}
        </ul>
      )}
      {sending && <SendDialog language={language} onClose={() => setSending(false)} />}
    </section>
  );
};
