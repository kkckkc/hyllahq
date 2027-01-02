import type { RecordFilter } from '@hyllahq/api-types/recordFilter';
import { Button } from '@hyllahq/components/Button';
import { Field, FieldDescription, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { savedViewsQuery } from '../catalog/views/savedViewQueries';
import { ChoiceSelect } from '../channels/ChoiceSelect';
import { CriteriaField } from '../criteria/CriteriaField';
import { NO_CRITERIA, useCriteria } from '../criteria/useCriteria';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { t } from '../i18n/i18n';
import { useChannelTargets } from '../targets/targetQueries';
import { Modes } from '../targets/Modes';
import { withoutPlace } from '../targets/targetText';
import { PageHeader } from '../routes/PageHeader';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { ForecastPanel } from './ForecastPanel';
import { optionsComplete, ReleaseOptionsFields } from './ReleaseOptionsFields';
import { ReleaseBreadcrumb, useReleasesSearch } from './ReleaseBreadcrumb';
import styles from './Releases.module.css';
import { useCreateRelease, useReleaseForecast } from './releaseQueries';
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
  const selection = typeId === '' || criteria.unfinished ? null : selectionWith(criteria.counted);
  // The preview asks for the same, and says why where the criteria cannot be used
  const places = useReleaseForecast(selection, options, 0).data?.places ?? [];
  const previews = available.channels
    .flatMap(({ targets }) => targets)
    .flatMap(({ id, channel, locale }) => {
      const place = places.find(one => one.channel === channel && one.locale === locale);
      return place?.problem === null
        ? [{ target_id: id, matched: place.matched, problem: null }]
        : [];
    });
  const backSearch = useReleasesSearch();
  const create = useCreateRelease();
  const incomplete =
    name.trim() === '' || typeId === '' || criteria.unfinished || !optionsComplete(options);
  // Products are left out of what was chosen; of something else they say nothing
  const chooseView = (id: string) => {
    setViewId(id);
    setOptions(current => ({ ...current, exclusions: [] }));
  };
  const firstView = views.data?.[0];
  return (
    <div className={styles.planner}>
      <div className={styles.plannerHead}>
        <ReleaseBreadcrumb page={t('releases.new')} />
        <PageHeader
          eyebrow={t('releases.release')}
          title={t('releases.new')}
          subtitle={t('releases.newText')}
        >
          <Button
            tone="neutral"
            onClick={() =>
              void navigate({
                to: '/$workspace/releases',
                params: { workspace },
                search: backSearch
              })
            }
          >
            {t('common.cancel')}
          </Button>
        </PageHeader>
      </div>
      <div className={styles.plannerBody}>
        <form
          className={styles.form}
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
          <div className={styles.basics}>
            <Field>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                required
                maxLength={100}
                value={name}
                onChange={event => setName(event.target.value)}
              />
              <FieldDescription>{t('releases.nameText')}</FieldDescription>
            </Field>
            <Field>
              <FieldLabel>{t('common.entityType')}</FieldLabel>
              <ChoiceSelect
                label={t('common.entityType')}
                value={typeId}
                items={(types.data ?? []).map(({ id, label }) => ({ value: id, label }))}
                onChange={type => {
                  setChosenType(type);
                  chooseView('');
                }}
              />
            </Field>
          </div>
          <Modes
            legend={t('common.products')}
            stacked
            value={viewId === '' ? 'own' : 'view'}
            modes={[
              { value: 'own', label: t('targets.ownCriteria'), text: t('releases.ownText') },
              {
                value: 'view',
                label: t('releases.savedView'),
                text: t(firstView === undefined ? 'releases.noViews' : 'releases.viewText'),
                disabled: firstView === undefined
              }
            ]}
            onChange={mode => chooseView(mode === 'view' ? (firstView?.id ?? '') : '')}
          >
            {viewId !== '' && (
              <Field className={styles.short}>
                <FieldLabel>{t('releases.savedView')}</FieldLabel>
                <ChoiceSelect
                  label={t('releases.savedView')}
                  value={viewId}
                  items={(views.data ?? []).map(({ id, name: label }) => ({ value: id, label }))}
                  onChange={chooseView}
                />
                {criteria.draft === null && (
                  <FieldDescription>{t('channels.releaseFollowsText')}</FieldDescription>
                )}
              </Field>
            )}
            {typeId !== '' && (
              <CriteriaField
                entityTypeId={typeId}
                criteria={criteria}
                shown={withoutPlace(criteria.filter)}
                view={view?.name}
                own={own}
              />
            )}
          </Modes>
          <ReleaseOptionsFields
            available={available}
            previews={previews}
            stacked
            options={options}
            onChange={setOptions}
          />
          {(create.error ?? types.error ?? views.error) && (
            <p role="alert">{errorMessage(create.error ?? types.error ?? views.error)}</p>
          )}
          <div className={styles.formEnd}>
            <p className={styles.hint}>{incomplete && t('releases.incomplete')}</p>
            <Button type="submit" disabled={incomplete || create.isPending}>
              {t('channels.createRelease')}
            </Button>
          </div>
        </form>
        <ForecastPanel
          selection={selection}
          options={options}
          onExclusionsChange={exclusions => setOptions({ ...options, exclusions })}
        />
      </div>
    </div>
  );
};
