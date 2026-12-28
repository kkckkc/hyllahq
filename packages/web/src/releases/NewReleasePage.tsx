import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { savedViewsQuery } from '../catalog/views/savedViewQueries';
import overview from '../channels/ChannelOverview.module.css';
import channelStyles from '../channels/ChannelsPage.module.css';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { CriteriaField } from '../criteria/CriteriaField';
import { NO_CRITERIA, useCriteria } from '../criteria/useCriteria';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useChannelTargets } from '../liveDeliveries/liveDeliveryQueries';
import { withoutPlace } from '../liveDeliveries/liveDeliveryText';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ForecastPanel } from './ForecastPanel';
import { optionsComplete, ReleaseOptionsFields } from './ReleaseOptionsFields';
import styles from './Releases.module.css';
import { useCreateRelease } from './releaseQueries';
import { NEW_OPTIONS, placeOfTargets } from './releaseText';

/** Makes a release from criteria or a saved view, beside a preview of what it will contain. */
export const NewReleasePage = () => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [chosenType, setChosenType] = useState('');
  const [viewId, setViewId] = useState('');
  const [options, setOptions] = useState(NEW_OPTIONS);
  const available = useChannelTargets();
  const types = useQuery(entityTypesQuery(workspace));
  const typeId = chosenType || (types.data?.[0]?.id ?? '');
  const views = useQuery({ ...savedViewsQuery(workspace, typeId), enabled: typeId !== '' });
  const view = views.data?.find(one => one.id === viewId);
  // The conditions need some channel and locale to be complete; each target then has its own
  const own = placeOfTargets(available, options.targets, { channel: '', locale: '' });
  const criteria = useCriteria({
    of: `${typeId}:${viewId}`,
    filter: view?.record_filter ?? NO_CRITERIA,
    own,
    editing: viewId === ''
  });
  const selectionWith = (record_filter: RecordFilter) =>
    viewId !== '' && criteria.draft === null
      ? { entity_type_id: typeId, view_id: viewId }
      : { entity_type_id: typeId, record_filter };
  const create = useCreateRelease();
  const incomplete =
    name.trim() === '' || typeId === '' || criteria.unfinished || !optionsComplete(options);
  // Products are left out of what was chosen; of something else they say nothing
  const startOver = () => setOptions(current => ({ ...current, exclusions: [] }));
  return (
    <div className={styles.page}>
      <PageHeader
        eyebrow={
          <nav aria-label={t('catalog.breadcrumb')} className={overview.breadcrumb}>
            <Link to="/$workspace/releases" params={{ workspace }} search={{}}>
              {t('channels.releases')}
            </Link>
          </nav>
        }
        title={t('releases.new')}
        subtitle={t('releases.newText')}
      />
      <div className={styles.planner}>
        <div className={styles.plan}>
          <form
            className={[styles.panel, styles.form].join(' ')}
            aria-label={t('releases.new')}
            onSubmit={event => {
              event.preventDefault();
              if (incomplete) return;
              create.mutate(
                { name, options, selection: selectionWith(criteria.filter) },
                {
                  onSuccess: ({ id }) =>
                    void navigate({ to: '/$workspace/releases/$id', params: { workspace, id } })
                }
              );
            }}
          >
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                maxLength={100}
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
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
                    startOver();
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
                    }))
                  ]}
                  onChange={id => {
                    setViewId(id);
                    startOver();
                  }}
                />
              </Field>
            </div>
            {typeId !== '' && (
              <CriteriaField
                entityTypeId={typeId}
                criteria={criteria}
                shown={withoutPlace(criteria.filter)}
                view={view?.name}
                own={own}
              />
            )}
            {viewId !== '' && criteria.draft === null && (
              <p className={styles.muted}>{t('channels.releaseFollowsText')}</p>
            )}
            <ReleaseOptionsFields available={available} options={options} onChange={setOptions} />
            {(create.error ?? types.error ?? views.error) && (
              <p role="alert">{errorMessage(create.error ?? types.error ?? views.error)}</p>
            )}
            {incomplete && <p className={styles.muted}>{t('releases.incomplete')}</p>}
            <div>
              <Button type="submit" disabled={incomplete || create.isPending}>
                {t('channels.createRelease')}
              </Button>
            </div>
          </form>
          <ForecastPanel
            selection={
              typeId === '' || criteria.unfinished ? null : selectionWith(criteria.counted)
            }
            options={options}
            onExclusionsChange={exclusions => setOptions({ ...options, exclusions })}
          />
        </div>
      </div>
    </div>
  );
};
