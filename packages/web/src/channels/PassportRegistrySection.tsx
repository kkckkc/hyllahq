import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  REGISTRATION_STATUSES,
  REGISTRY_ENVIRONMENTS,
  type RegistryEnvironment,
  type RegistrySettings
} from '@hyllahq/api-types/passportRegistry';
import { Button } from '@hyllahq/components/Button';
import { DialogActions, DialogBody, DialogForm } from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { Textarea } from '@hyllahq/components/Textarea';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { RegisterDialog } from './RegisterDialog';
import { environmentLabel, problemText, registrationStatusLabel } from './registryLabels';
import {
  registrationsQuery,
  registryQuery,
  useCreateRegistryKey,
  useRegisterPassports,
  useSaveRegistry,
  useTestRegistry
} from './registryQueries';

/** The public key to add in the portal of the registry, and the test that puts it in use. */
const Connection = ({ channel, settings }: { channel: string; settings: RegistrySettings }) => {
  const workspace = useWorkspaceId();
  const id = useId();
  const createKey = useCreateRegistryKey(workspace, channel);
  const test = useTestRegistry(workspace, channel);
  const shown = settings.next_key ?? settings.key;
  const failure = test.error ?? createKey.error;
  const refused = test.data?.ok === false ? test.data.message : settings.connection_error;
  return (
    <fieldset className={styles.fieldset}>
      <legend>{t('channels.registryConnection')}</legend>
      <span className={styles.muted}>
        {settings.next_key === null
          ? t('channels.registryKeyInUse', {
              day: format().date(settings.key?.created_at ?? new Date())
            })
          : t('channels.registryKeyHint')}
      </span>
      {shown && (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-key`}>{t('channels.registryPublicKey')}</FieldLabel>
            <Textarea
              id={`${id}-key`}
              readOnly
              rows={5}
              spellCheck={false}
              value={shown.public_key}
              onFocus={event => event.target.select()}
            />
          </Field>
          <code className={styles.code}>{t('channels.registryKeyId', { id: shown.id })}</code>
        </>
      )}
      <div className={styles.link}>
        {shown && (
          <Button
            type="button"
            variant="outline"
            tone="neutral"
            size="sm"
            onClick={() => void navigator.clipboard.writeText(shown.public_key)}
          >
            {t('channels.registryCopyKey')}
          </Button>
        )}
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          disabled={test.isPending || settings.client_id === null}
          onClick={() => test.mutate()}
        >
          {t('channels.registryTest')}
        </Button>
        {settings.next_key === null && (
          <Button
            type="button"
            variant="ghost"
            tone="neutral"
            size="sm"
            disabled={createKey.isPending}
            onClick={() => createKey.mutate()}
          >
            {t('channels.registryNewKey')}
          </Button>
        )}
      </div>
      <span role="status">
        {test.isPending
          ? t('channels.registryTesting')
          : refused === null && settings.connected_at !== null
            ? t('channels.registryConnected', { time: format().dateTime(settings.connected_at) })
            : ''}
      </span>
      {(failure ?? refused) && (
        <p className={dialogStyles.error} role="alert">
          {failure ? errorMessage(failure) : refused}
        </p>
      )}
    </fieldset>
  );
};

/** How many registrations have each status, why some did not go through, and registering the rest. */
const Registrations = ({ channel, settings }: { channel: string; settings: RegistrySettings }) => {
  const workspace = useWorkspaceId();
  const register = useRegisterPassports(workspace, channel);
  const [confirming, setConfirming] = useState(false);
  const { counts, environment } = settings;
  const notReady = useQuery(registrationsQuery(workspace, channel, 'not_ready', counts.not_ready));
  const failed = useQuery(registrationsQuery(workspace, channel, 'failed', counts.failed));
  const problems = [
    ...(counts.failed > 0 ? (failed.data?.registrations ?? []) : []),
    ...(counts.not_ready > 0 ? (notReady.data?.registrations ?? []) : [])
  ];
  const ready = settings.key !== null && settings.connection_error === null;
  return (
    <fieldset className={styles.fieldset}>
      <legend>{t('channels.registrations')}</legend>
      <ul className={styles.checks}>
        {REGISTRATION_STATUSES.map(status => (
          <li key={status}>
            {t('channels.registrationCount', {
              status: registrationStatusLabel(status),
              count: counts[status]
            })}
          </li>
        ))}
      </ul>
      <div>
        <Button
          type="button"
          variant="outline"
          tone="neutral"
          size="sm"
          disabled={!ready || register.isPending}
          onClick={() => setConfirming(true)}
        >
          {t('channels.registerAll')}
        </Button>
      </div>
      <span role="status">{register.isSuccess ? t('channels.registerStarted') : ''}</span>
      {register.error && (
        <p className={dialogStyles.error} role="alert">
          {errorMessage(register.error)}
        </p>
      )}
      {problems.length > 0 && (
        <Table size="sm">
          <TableCaption>{t('channels.registrationProblems')}</TableCaption>
          <TableHeader>
            <TableRow>
              <TableHead>{t('catalog.itemsSerial')}</TableHead>
              <TableHead>{t('channels.registrationProblem')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {problems.map(({ id, serial, problems: found }) => (
              <TableRow key={id}>
                <TableHead scope="row">{serial}</TableHead>
                <TableCell>{found.map(problemText).join('; ')}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {confirming && (
        <RegisterDialog
          title={t('channels.registerAllTitle')}
          environment={environment}
          onConfirm={() => register.mutate({})}
          onClose={() => setConfirming(false)}
        />
      )}
    </fieldset>
  );
};

type Draft = Pick<RegistrySettings, 'environment' | 'registrant' | 'client_id' | 'auto'>;

const FIRST: Draft = { environment: 'acceptance', registrant: '', client_id: null, auto: false };

/** Registering the channel's battery passports in the EU registry. */
export const PassportRegistrySection = ({
  channel,
  onBack
}: {
  channel: Channel;
  onBack: () => void;
}) => {
  const workspace = useWorkspaceId();
  const id = useId();
  const registry = useQuery(registryQuery(workspace, channel.code));
  const save = useSaveRegistry(workspace, channel.code);
  const [draft, setDraft] = useState<Draft | null>(null);
  const settings = registry.data ?? null;
  const current = draft ?? settings ?? FIRST;
  const change = (part: Partial<Draft>) => setDraft({ ...current, ...part });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const { environment, registrant, client_id, auto } = current;
    save.mutate(
      { environment, registrant, client_id: client_id?.trim() || null, auto },
      { onSuccess: () => setDraft(null) }
    );
  };

  if (registry.data === undefined) {
    return (
      <>
        <DialogBody>
          {registry.error ? (
            <p className={dialogStyles.error} role="alert">
              {errorMessage(registry.error)}
            </p>
          ) : (
            t('common.loading')
          )}
        </DialogBody>
        <DialogActions>
          <DialogCancel onClick={onBack}>{t('channels.accessCodesBack')}</DialogCancel>
        </DialogActions>
      </>
    );
  }

  return (
    <DialogForm onSubmit={submit}>
      <DialogBody>
        <Field>
          <FieldLabel htmlFor={`${id}-environment`}>{t('channels.registryEnvironment')}</FieldLabel>
          <select
            id={`${id}-environment`}
            className={styles.select}
            value={current.environment}
            onChange={event => change({ environment: event.target.value as RegistryEnvironment })}
          >
            {REGISTRY_ENVIRONMENTS.map(option => (
              <option key={option} value={option}>
                {environmentLabel(option)}
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <FieldLabel>{t('channels.registryRegistrant')}</FieldLabel>
          <Input
            required
            maxLength={500}
            autoComplete="organization"
            value={current.registrant}
            onChange={event => change({ registrant: event.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel optional>{t('channels.registryClientId')}</FieldLabel>
          <Input
            maxLength={200}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={current.client_id ?? ''}
            onChange={event => change({ client_id: event.target.value })}
          />
        </Field>
        <label className={styles.inline}>
          <input
            type="checkbox"
            checked={current.auto}
            aria-describedby={`${id}-auto`}
            onChange={event => change({ auto: event.target.checked })}
          />
          {t('channels.registryAuto')}
        </label>
        <span id={`${id}-auto`} className={styles.muted}>
          {t('channels.registryAutoHint')}
        </span>
        {save.error && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(save.error)}
          </p>
        )}
        {settings && draft === null && (
          <>
            <Connection channel={channel.code} settings={settings} />
            <Registrations channel={channel.code} settings={settings} />
          </>
        )}
        {draft !== null && settings && (
          <p className={styles.muted}>{t('channels.registrySaveFirst')}</p>
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onBack}>{t('channels.accessCodesBack')}</DialogCancel>
        <DialogConfirm type="submit" disabled={save.isPending || draft === null}>
          {t('common.save')}
        </DialogConfirm>
      </DialogActions>
    </DialogForm>
  );
};
