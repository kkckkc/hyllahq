import type { Channel } from '@hyllahq/api-types/channelsContract';
import type {
  SignalAlertCondition,
  SignalAlertRule
} from '@hyllahq/api-types/signalAlertsContract';
import {
  isHigherWorse,
  LISTING_STATUSES,
  type ListingStatus,
  SIGNAL_KINDS,
  type SignalKind
} from '@hyllahq/api-types/signalsContract';
import { Button } from '@hyllahq/components/Button';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@hyllahq/components/Table';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { formatSignal, kindLabel, statusLabel } from '../catalog/signalFormat';
import { t } from '../i18n/i18n';
import { localesQuery } from '../locales/localeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelsPage.module.css';
import {
  signalAlertRecipientsQuery,
  signalAlertsQuery,
  useSignalAlertMutations
} from './signalAlertQueries';

/** A return rate is entered as a percentage and kept as a share. */
const toStored = (kind: SignalKind, entered: number) =>
  kind === 'return_rate' ? entered / 100 : entered;

const describeCondition = (kind: SignalKind, condition: SignalAlertCondition) =>
  condition.type === 'statuses'
    ? t('signals.alertWhenStatus', { statuses: condition.statuses.map(statusLabel).join(', ') })
    : t(isHigherWorse(kind) ? 'signals.alertWhenAbove' : 'signals.alertWhenBelow', {
        value: formatSignal(kind, condition.value)
      });

const toggled = <T,>(list: readonly T[], item: T, on: boolean) =>
  on ? [...list, item] : list.filter(candidate => candidate !== item);

export const SignalAlertsDialog = ({
  channel,
  onClose
}: {
  channel: Channel;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const rules = useQuery(signalAlertsQuery(workspace, channel.code));
  const recipients = useQuery(signalAlertRecipientsQuery(workspace, channel.code));
  const locales = useQuery(localesQuery(workspace));
  const { create, update, remove } = useSignalAlertMutations(workspace, channel.code);

  const [kind, setKind] = useState<SignalKind>('rating');
  const [locale, setLocale] = useState('');
  const [threshold, setThreshold] = useState('');
  const [statuses, setStatuses] = useState<ListingStatus[]>(['suppressed']);
  const [users, setUsers] = useState<string[]>([]);

  const isStatus = kind === 'listing_status';
  const ready = users.length > 0 && (isStatus ? statuses.length > 0 : threshold.trim() !== '');
  const failure = rules.error ?? recipients.error ?? create.error ?? update.error ?? remove.error;
  const nameOf = (id: string) =>
    recipients.data?.find(person => person.id === id)?.display_name ?? id;
  const marketOf = (rule: SignalAlertRule) =>
    rule.locale === null
      ? t('signals.alertEveryMarket')
      : ((locales.data ?? []).find(item => item.code === rule.locale)?.label ?? rule.locale);

  const toRule = (rule: SignalAlertRule, enabled: boolean) => ({
    kind: rule.kind,
    locale: rule.locale,
    condition: rule.condition,
    user_ids: rule.user_ids,
    enabled
  });

  return (
    <Dialog open onOpenChange={open => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('signals.alertsTitle', { channel: channel.label })}</DialogTitle>
          <DialogDescription>{t('signals.alertsIntro')}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {failure && <p role="alert">{errorMessage(failure)}</p>}
          {rules.isSuccess && rules.data.length === 0 && <p>{t('signals.alertsNone')}</p>}
          {rules.isSuccess && rules.data.length > 0 && (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('signals.kind')}</TableHead>
                  <TableHead>{t('signals.locale')}</TableHead>
                  <TableHead>{t('signals.alertCondition')}</TableHead>
                  <TableHead>{t('signals.alertWho')}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rules.data.map(rule => (
                  <TableRow key={rule.id}>
                    <TableCell>{kindLabel(rule.kind)}</TableCell>
                    <TableCell>{marketOf(rule)}</TableCell>
                    <TableCell>{describeCondition(rule.kind, rule.condition)}</TableCell>
                    <TableCell>{rule.user_ids.map(nameOf).join(', ')}</TableCell>
                    <TableCell>
                      <span className={styles.actions}>
                        <Button
                          variant="ghost"
                          tone="neutral"
                          size="sm"
                          disabled={update.isPending}
                          onClick={() =>
                            update.mutate({ id: rule.id, rule: toRule(rule, !rule.enabled) })
                          }
                        >
                          {rule.enabled ? t('signals.alertPause') : t('signals.alertResume')}
                        </Button>
                        <Button
                          variant="ghost"
                          tone="danger"
                          size="sm"
                          disabled={remove.isPending}
                          onClick={() => remove.mutate(rule.id)}
                        >
                          {t('common.delete')}
                        </Button>
                      </span>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </DialogBody>
        <DialogForm
          onSubmit={event => {
            event.preventDefault();
            create.mutate(
              {
                kind,
                locale: locale === '' ? null : locale,
                condition: isStatus
                  ? { type: 'statuses', statuses }
                  : { type: 'threshold', value: toStored(kind, Number(threshold)) },
                user_ids: users,
                enabled: true
              },
              { onSuccess: () => setUsers([]) }
            );
          }}
        >
          <DialogBody>
            <Field>
              <FieldLabel>{t('signals.kind')}</FieldLabel>
              <select
                className={styles.select}
                value={kind}
                onChange={event => setKind(event.target.value as SignalKind)}
              >
                {SIGNAL_KINDS.map(option => (
                  <option key={option} value={option}>
                    {kindLabel(option)}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel>{t('signals.locale')}</FieldLabel>
              <select
                className={styles.select}
                value={locale}
                onChange={event => setLocale(event.target.value)}
              >
                <option value="">{t('signals.alertEveryMarket')}</option>
                {(locales.data ?? []).map(option => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </select>
            </Field>
            {isStatus ? (
              <Field>
                <FieldLabel>{t('signals.alertStatuses')}</FieldLabel>
                {LISTING_STATUSES.map(status => (
                  <Checkbox
                    key={status}
                    checked={statuses.includes(status)}
                    onCheckedChange={checked => setStatuses(toggled(statuses, status, checked))}
                  >
                    {statusLabel(status)}
                  </Checkbox>
                ))}
              </Field>
            ) : (
              <Field>
                <FieldLabel>
                  {kind === 'return_rate'
                    ? t('signals.alertAboveRate')
                    : t(isHigherWorse(kind) ? 'signals.alertAbove' : 'signals.alertBelow')}
                </FieldLabel>
                <Input
                  type="number"
                  step="any"
                  value={threshold}
                  onChange={event => setThreshold(event.target.value)}
                />
              </Field>
            )}
            <Field>
              <FieldLabel>{t('signals.alertWho')}</FieldLabel>
              {recipients.isSuccess && recipients.data.length === 0 && (
                <p>{t('signals.alertNoRecipients')}</p>
              )}
              {(recipients.data ?? []).map(person => (
                <Checkbox
                  key={person.id}
                  checked={users.includes(person.id)}
                  onCheckedChange={checked => setUsers(toggled(users, person.id, checked))}
                >
                  {person.display_name}
                </Checkbox>
              ))}
            </Field>
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose}>{t('common.close')}</DialogCancel>
            <DialogConfirm type="submit" disabled={!ready || create.isPending}>
              {t('signals.alertAdd')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
