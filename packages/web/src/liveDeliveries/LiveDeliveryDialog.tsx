import type {
  LiveDelivery,
  LiveSelection,
  WhenUnmatched
} from '@hyllahq/api-types/liveDeliveriesContract';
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
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, type ReactNode, useId, useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { savedViewsQuery } from '../catalog/views/savedViewQueries';
import channelStyles from '../channels/ChannelsPage.module.css';
import { ChannelTargetsField } from '../channels/ChannelTargetsField';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { CriteriaField } from '../criteria/CriteriaField';
import { NO_CRITERIA, useCriteria } from '../criteria/useCriteria';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { format, t } from '../i18n/i18n';
import { RecurrenceFields } from '../recurring/RecurrenceFields';
import { draftOf, newRecurrence, recurrenceOf } from '../recurring/recurrenceTime';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './LiveDeliveries.module.css';
import { useChannelTargets, useLivePreview, useSaveLiveDelivery } from './liveDeliveryQueries';
import { targetProblem, withoutPlace } from './liveDeliveryText';

/** A few ways to go, of which one is chosen, each explained. */
const Modes = <Value extends string>({
  legend,
  value,
  modes,
  children,
  onChange
}: {
  legend: string;
  value: Value;
  modes: readonly { value: Value; label: string; text: string }[];
  children?: ReactNode;
  onChange: (value: Value) => void;
}) => {
  const name = useId();
  return (
    <fieldset className={styles.group}>
      <legend>{legend}</legend>
      <div className={channelStyles.modes}>
        {modes.map(mode => (
          <label key={mode.value} className={channelStyles.mode}>
            <input
              type="radio"
              name={name}
              value={mode.value}
              checked={value === mode.value}
              onChange={() => onChange(mode.value)}
            />
            <span>
              <strong>{mode.label}</strong>
              <span className={channelStyles.muted}>{mode.text}</span>
            </span>
          </label>
        ))}
      </div>
      {children}
    </fieldset>
  );
};

/** Makes or edits a live delivery: which products go to which targets, and how often. */
export const LiveDeliveryDialog = ({
  delivery,
  onSaved,
  onClose
}: {
  /** Left out for a new one */
  delivery?: LiveDelivery;
  onSaved: (delivery: LiveDelivery) => void;
  onClose: () => void;
}) => {
  const workspace = useWorkspaceId();
  const offset = format().utcOffset(new Date());
  const [name, setName] = useState(delivery?.name ?? '');
  const [targets, setTargets] = useState(() => delivery?.targets.map(target => target.id) ?? []);
  const [products, setProducts] = useState<'everything' | 'criteria'>(
    delivery?.selection ? 'criteria' : 'everything'
  );
  const [chosenType, setChosenType] = useState(delivery?.selection?.entity_type_id ?? '');
  const [viewId, setViewId] = useState(delivery?.selection?.view_id ?? '');
  const [whenUnmatched, setWhenUnmatched] = useState<WhenUnmatched>(
    delivery?.when_unmatched ?? 'remove'
  );
  const [recurrence, setRecurrence] = useState(() =>
    delivery ? draftOf(delivery.recurrence, offset) : newRecurrence()
  );
  const [runUnchanged, setRunUnchanged] = useState(delivery?.run_unchanged ?? false);
  const [tried, setTried] = useState(false);
  const save = useSaveLiveDelivery(delivery?.id, onSaved);

  const available = useChannelTargets();
  const types = useQuery(entityTypesQuery(workspace));
  const typeId = chosenType || (types.data?.[0]?.id ?? '');
  const views = useQuery({ ...savedViewsQuery(workspace, typeId), enabled: typeId !== '' });
  const all = available.channels.flatMap(channel => channel.targets);
  const first = all.find(target => target.id === targets[0]);
  // The conditions need some channel and language to be complete; each target then has its own
  const own = { channel: first?.channel ?? '', locale: first?.locale ?? '' };

  const saved = delivery?.selection?.entity_type_id === typeId ? delivery : undefined;
  const view = views.data?.find(one => one.id === viewId);
  // A view of somebody else is not listed, but what it asks for is known
  const follows = saved?.selection?.view_id === viewId && viewId !== '';
  const criteria = useCriteria({
    of: `${typeId}:${viewId}`,
    filter:
      viewId !== ''
        ? (view?.record_filter ?? (follows ? (saved?.criteria?.record_filter ?? null) : null))
        : (saved?.selection?.record_filter ?? NO_CRITERIA),
    own,
    editing: viewId === ''
  });
  const viewName = view?.name ?? (follows ? saved?.criteria?.view : null);
  const selectionWith = (record_filter: typeof criteria.filter): LiveSelection | null => {
    if (products === 'everything') return null;
    return viewId !== '' && criteria.draft === null
      ? { entity_type_id: typeId, view_id: viewId }
      : { entity_type_id: typeId, record_filter };
  };
  const preview = useLivePreview(
    criteria.unfinished || typeId === '' ? null : selectionWith(criteria.counted),
    targets
  );
  const incomplete =
    targets.length === 0 ||
    (products === 'criteria' && (typeId === '' || criteria.unfinished)) ||
    (recurrence.type === 'weekdays' && recurrence.days.length === 0);
  const discontinues =
    products === 'criteria' &&
    whenUnmatched === 'remove' &&
    all.some(target => targets.includes(target.id) && target.format === 'gdsn_xml');

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (incomplete) {
      setTried(true);
      if (targets.length === 0) {
        event.currentTarget
          .querySelector<HTMLElement>(
            '[data-field=targets] [role=checkbox]:not([aria-disabled=true]):not([disabled])'
          )
          ?.focus();
      }
      return;
    }
    save.mutate({
      name,
      targets,
      selection: selectionWith(criteria.filter),
      when_unmatched: whenUnmatched,
      recurrence: recurrenceOf(recurrence, offset),
      run_unchanged: runUnchanged
    });
  };

  return (
    <Dialog open onOpenChange={open => !open && !save.isPending && onClose()}>
      <DialogContent className={channelStyles.wide}>
        <DialogHeader>
          <DialogTitle>
            {delivery ? t('recurring.editTitle', { name: delivery.name }) : t('liveDeliveries.new')}
          </DialogTitle>
          <DialogDescription>
            {t(delivery ? 'recurring.editHelp' : 'liveDeliveries.newHelp')}
          </DialogDescription>
        </DialogHeader>
        <DialogForm onSubmit={submit}>
          <DialogBody>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                maxLength={100}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            <div data-field="targets">
              <ChannelTargetsField
                problemOf={target => targetProblem(target, delivery?.id)}
                noteOf={target => (target.enabled ? null : t('channels.deliveryDisabled'))}
                available={available}
                selected={targets}
                previews={products === 'criteria' ? preview.data : undefined}
                missing={tried}
                onChange={setTargets}
              />
            </div>
            <Modes
              legend={t('common.products')}
              value={products}
              modes={[
                {
                  value: 'everything',
                  label: t('liveDeliveries.everything'),
                  text: t('liveDeliveries.everythingText')
                },
                {
                  value: 'criteria',
                  label: t('liveDeliveries.matching'),
                  text: t('liveDeliveries.matchingText')
                }
              ]}
              onChange={setProducts}
            />
            {products === 'criteria' && (
              <>
                <div className={channelStyles.pair}>
                  <Field>
                    <FieldLabel>{t('common.entityType')}</FieldLabel>
                    <ChoiceSelect
                      label={t('common.entityType')}
                      value={typeId}
                      items={(types.data ?? []).map(({ id, label }) => ({ value: id, label }))}
                      onChange={type => {
                        setChosenType(type);
                        setViewId('');
                      }}
                    />
                  </Field>
                  <Field>
                    <FieldLabel>{t('channels.releaseCriteriaFrom')}</FieldLabel>
                    <ChoiceSelect
                      label={t('channels.releaseCriteriaFrom')}
                      value={viewId}
                      items={[
                        { value: '', label: t('liveDeliveries.ownCriteria') },
                        ...(views.data ?? []).map(({ id, name: label }) => ({
                          value: id,
                          label: t('channels.releaseSavedView', { view: label })
                        })),
                        ...(viewId !== '' && views.data && !view
                          ? [
                              {
                                value: viewId,
                                label: viewName
                                  ? t('channels.releaseSavedView', { view: viewName })
                                  : t('liveDeliveries.viewGone')
                              }
                            ]
                          : [])
                      ]}
                      onChange={setViewId}
                    />
                  </Field>
                </div>
                {typeId !== '' && (
                  <CriteriaField
                    entityTypeId={typeId}
                    criteria={criteria}
                    shown={withoutPlace(criteria.filter)}
                    view={viewId === '' ? null : viewName}
                    own={own}
                  />
                )}
                <p className={styles.muted}>{t('liveDeliveries.scoredPerTarget')}</p>
                {preview.error && <p role="alert">{errorMessage(preview.error)}</p>}
                <Modes
                  legend={t('liveDeliveries.whenUnmatched')}
                  value={whenUnmatched}
                  modes={[
                    {
                      value: 'remove',
                      label: t('liveDeliveries.remove'),
                      text: t('liveDeliveries.removeText')
                    },
                    {
                      value: 'keep',
                      label: t('liveDeliveries.keep'),
                      text: t('liveDeliveries.keepText')
                    }
                  ]}
                  onChange={setWhenUnmatched}
                >
                  {discontinues && <p role="status">{t('liveDeliveries.gdsnWarning')}</p>}
                </Modes>
              </>
            )}
            <RecurrenceFields
              recurrence={recurrence}
              runUnchanged={runUnchanged}
              onChange={setRecurrence}
              onRunUnchangedChange={setRunUnchanged}
            />
            {save.error && (
              <p className={styles.error} role="alert">
                {errorMessage(save.error)}
              </p>
            )}
            {tried && incomplete && (
              <p className={styles.error} role="alert">
                {t('liveDeliveries.incomplete')}
              </p>
            )}
          </DialogBody>
          <DialogActions>
            <DialogCancel onClick={onClose} disabled={save.isPending}>
              {t('common.cancel')}
            </DialogCancel>
            <DialogConfirm type="submit" disabled={save.isPending}>
              {t(delivery ? 'common.save' : 'common.create')}
            </DialogConfirm>
          </DialogActions>
        </DialogForm>
      </DialogContent>
    </Dialog>
  );
};
