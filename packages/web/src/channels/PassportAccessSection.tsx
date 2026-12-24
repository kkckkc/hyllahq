import type { Channel } from '@hyllahq/api-types/channelsContract';
import {
  AUDIENCE_ACCESS,
  needsRecords,
  PASSPORT_AUDIENCES,
  type PassportAudience
} from '@hyllahq/api-types/passportAccess';
import type { PassportGrant } from '@hyllahq/api-types/passportContract';
import { Button } from '@hyllahq/components/Button';
import { DialogActions, DialogBody, DialogForm } from '@hyllahq/components/Dialog';
import { DialogCancel, DialogConfirm, DialogSecondary } from '@hyllahq/components/DialogButtons';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useId, useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { errorMessage } from '../attributes/attributeQueries';
import { format, t } from '../i18n/i18n';
import { ago } from '../lib/ago';
import { RecordPicker } from '../search/RecordPicker';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import { accessLevelLabel, audienceLabel } from './passportLabels';
import { passportGrantsQuery, useCreateGrant, useRevokeGrant } from './passportQueries';

const statusOf = (grant: PassportGrant) => {
  if (grant.revoked_at !== null) return t('settings.revoked');
  if (new Date(grant.expires_at) <= new Date()) return t('common.expired');
  return null;
};

/** The code, which is shown this once. */
const CreatedCode = ({
  name,
  code,
  onDone
}: {
  name: string;
  code: string;
  onDone: () => void;
}) => (
  <>
    <DialogBody>
      <Field>
        <FieldLabel>{t('channels.accessCodeFor', { name })}</FieldLabel>
        <Input readOnly value={code} onFocus={event => event.target.select()} />
      </Field>
      <p className={styles.muted}>{t('channels.accessCodeOnce')}</p>
    </DialogBody>
    <DialogActions>
      <DialogSecondary onClick={() => void navigator.clipboard.writeText(code)}>
        {t('common.copy')}
      </DialogSecondary>
      <DialogConfirm onClick={onDone}>{t('common.done')}</DialogConfirm>
    </DialogActions>
  </>
);

const NewCode = ({
  channel,
  onCreated,
  onCancel
}: {
  channel: string;
  onCreated: (created: { name: string; code: string }) => void;
  onCancel: () => void;
}) => {
  const workspace = useWorkspaceId();
  const id = useId();
  const create = useCreateGrant(workspace, channel);
  const [name, setName] = useState('');
  const [audience, setAudience] = useState<PassportAudience>('repair');
  const [records, setRecords] = useState<{ id: string; title: string }[]>([]);
  const [expires, setExpires] = useState('');

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    create.mutate(
      {
        name,
        audience,
        records: records.map(record => record.id),
        // The date picker gives a day; the code works through the end of it
        expires_at: format().endOfDay(expires).toISOString()
      },
      { onSuccess: onCreated }
    );
  };

  return (
    <DialogForm onSubmit={submit}>
      <DialogBody>
        <Field>
          <FieldLabel>{t('channels.accessCodeGivenTo')}</FieldLabel>
          <Input
            required
            maxLength={200}
            value={name}
            onChange={event => setName(event.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-audience`}>{t('channels.accessCodeReader')}</FieldLabel>
          <select
            id={`${id}-audience`}
            aria-describedby={`${id}-opens`}
            className={styles.select}
            value={audience}
            onChange={event => setAudience(event.target.value as PassportAudience)}
          >
            {PASSPORT_AUDIENCES.map(option => (
              <option key={option} value={option}>
                {audienceLabel(option)}
              </option>
            ))}
          </select>
          <span id={`${id}-opens`} className={styles.muted}>
            {t('channels.accessCodeOpens', {
              data: AUDIENCE_ACCESS[audience].map(accessLevelLabel).join('; ')
            })}
          </span>
        </Field>
        <p className={styles.muted}>{t('channels.accessCodeVerify')}</p>
        <RecordPicker
          label={
            needsRecords(audience)
              ? t('channels.accessCodeRecordsRequired')
              : t('channels.accessCodeRecords')
          }
          offers={record => !records.some(chosen => chosen.id === record.id)}
          onPick={({ id, title }) => setRecords([...records, { id, title }])}
        />
        {records.map(record => (
          <div key={record.id} className={styles.link}>
            <span className={styles.value}>{record.title}</span>
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              size="sm"
              aria-label={t('channels.accessCodeRemoveRecord', { record: record.title })}
              onClick={() => setRecords(records.filter(other => other.id !== record.id))}
            >
              {t('common.remove')}
            </Button>
          </div>
        ))}
        <Field>
          <FieldLabel>{t('channels.accessCodeExpires')}</FieldLabel>
          <Input
            type="date"
            required
            value={expires}
            min={format().dayKey(new Date())}
            onChange={event => setExpires(event.target.value)}
          />
        </Field>
        {create.error && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(create.error)}
          </p>
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onCancel}>{t('common.cancel')}</DialogCancel>
        <DialogConfirm
          type="submit"
          disabled={
            create.isPending ||
            name.trim() === '' ||
            expires === '' ||
            (needsRecords(audience) && records.length === 0)
          }
        >
          {t('channels.accessCodeCreate')}
        </DialogConfirm>
      </DialogActions>
    </DialogForm>
  );
};

/** The codes that open the restricted data of the channel's passports, and making and revoking them. */
export const PassportAccessSection = ({
  channel,
  onBack
}: {
  channel: Channel;
  onBack: () => void;
}) => {
  const workspace = useWorkspaceId();
  const grants = useQuery(passportGrantsQuery(workspace, channel.code));
  const revoke = useRevokeGrant(workspace, channel.code);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<{ name: string; code: string } | null>(null);

  if (created !== null) return <CreatedCode {...created} onDone={() => setCreated(null)} />;
  if (creating) {
    return (
      <NewCode
        channel={channel.code}
        onCreated={({ name, code }) => {
          setCreating(false);
          setCreated({ name, code });
        }}
        onCancel={() => setCreating(false)}
      />
    );
  }

  const failure = grants.error ?? revoke.error;
  return (
    <>
      <DialogBody>
        <p className={styles.muted}>{t('channels.accessCodesHint')}</p>
        {failure && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(failure)}
          </p>
        )}
        {grants.data?.length === 0 && (
          <p className={styles.muted}>{t('channels.accessCodesNone')}</p>
        )}
        {grants.data && grants.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('channels.accessCodeGivenTo')}</TableHead>
                <TableHead>{t('channels.accessCodeReader')}</TableHead>
                <TableHead>{t('settings.lastUsed')}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {grants.data.map(grant => {
                const status = statusOf(grant);
                return (
                  <TableRow key={grant.id}>
                    <TableCell>
                      {grant.name}
                      <br />
                      <code className={styles.code}>
                        {grant.prefix}…
                        {t('settings.expires', { day: format().date(grant.expires_at) })}
                      </code>
                    </TableCell>
                    <TableCell>
                      {audienceLabel(grant.audience)}
                      {grant.records.length > 0 && (
                        <>
                          <br />
                          <span className={styles.muted}>
                            {t('channels.accessCodeLimited', { count: grant.records.length })}
                          </span>
                        </>
                      )}
                    </TableCell>
                    <TableCell>
                      {grant.last_used_at === null
                        ? t('settings.neverUsed')
                        : t('settings.used', { ago: ago(grant.last_used_at) })}
                    </TableCell>
                    <TableCell>
                      {status === null ? (
                        <Button
                          variant="ghost"
                          tone="danger"
                          size="sm"
                          disabled={revoke.isPending}
                          onClick={() => revoke.mutate(grant.id)}
                        >
                          {t('common.revoke')}
                        </Button>
                      ) : (
                        <span className={styles.muted}>{status}</span>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </DialogBody>
      <DialogActions>
        <DialogCancel onClick={onBack}>{t('channels.accessCodesBack')}</DialogCancel>
        <DialogConfirm onClick={() => setCreating(true)}>
          {t('channels.accessCodeNew')}
        </DialogConfirm>
      </DialogActions>
    </>
  );
};
