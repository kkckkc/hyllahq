import { codeFromLabel } from '@hyllahq/api-types/codeFromLabel';
import { typeHint } from '../i18n/labels';
import { t } from '../i18n/i18n';
import type {
  Attribute,
  AttributeGroup,
  AttributeMigrationReport,
  AttributeType
} from '@hyllahq/api-types/attributesContract';
import { Button } from '@hyllahq/components/Button';
import { Input } from '@hyllahq/components/Input';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hyllahq/components/Select';
import { Switch } from '@hyllahq/components/Switch';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { api } from '../lib/apiClient';
import styles from './AttributeEditorPage.module.css';
import {
  configFrom,
  createPayload,
  type Draft,
  draftFrom,
  draftPolicy,
  emptyDraft,
  withPrimaryGroup
} from './attributeDraft';
import { attributeGroupsQuery, attributesQuery, errorMessage } from './attributeQueries';
import { TypeSettings } from './AttributeTypeSettings';
import { findAttributeType, listAttributeTypes } from '@hyllahq/api-types/attributeTypes/registry';
import { widgetOf } from '../attributeTypes/registry';
import { typeLabel } from '../i18n/labels';
import { AttributeSources } from './AttributeSources';
import { isUiEditable, ownerOf } from '@hyllahq/api-types/attributeOwnership';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

const NO_GROUP = '__none__';

const hasSettings = (type: AttributeType) => {
  const { Component, hidden } = widgetOf(type).settings;
  return Component !== undefined && !hidden;
};

const Editor = ({
  attribute,
  groups,
  defaultGroupId
}: {
  attribute: Attribute | null;
  groups: AttributeGroup[];
  defaultGroupId: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const editing = attribute !== null;
  // What a plugin added only the plugin changes; an admin still decides which groups it is in
  const plugin = attribute?.scope.kind === 'plugin' ? attribute.scope.id : null;
  const fromPlugin = plugin !== null;
  const pluginGroupIds = new Set(
    groups.filter(group => group.scope.kind === 'plugin').map(group => group.id)
  );
  const ownGroups = groups.filter(group => !pluginGroupIds.has(group.id));
  const [draft, setDraft] = useState<Draft>(() =>
    attribute
      ? draftFrom(attribute)
      : { ...emptyDraft(), groupIds: defaultGroupId ? [defaultGroupId] : [] }
  );
  const [codeEdited, setCodeEdited] = useState(editing);
  // A change of the locale or channel settings of an attribute with values is previewed first
  const [preview, setPreview] = useState<{ draft: Draft; report: AttributeMigrationReport } | null>(
    null
  );
  const migration = preview?.draft === draft ? preview.report : null;

  const change = (changes: Partial<Draft>) => {
    setDraft(current => ({ ...current, ...changes }));
  };

  const leave = () =>
    navigate(
      defaultGroupId
        ? {
            to: '/$workspace/attributes/$groupId',
            params: { workspace, groupId: defaultGroupId }
          }
        : { to: '/$workspace/attributes', params: { workspace } }
    );

  const save = useMutation({
    mutationFn: async (confirmed: AttributeMigrationReport | null) => {
      if (!attribute) {
        await api.attributes.create({ workspace, ...createPayload(draft) });
        return 'saved' as const;
      }

      if (fromPlugin) {
        await api.attributes.update({ workspace, id: attribute.id, group_ids: draft.groupIds });
        return 'saved' as const;
      }

      const target = {
        workspace,
        id: attribute.id,
        localizable: draft.localizable,
        scopable: draft.scopable,
        // The settings of a type that is not installed cannot be checked, so they are left alone
        ...(findAttributeType(draft.type) ? { config: configFrom(draft) } : {})
      };
      if (
        !confirmed &&
        (draft.localizable !== attribute.localizable || draft.scopable !== attribute.scopable)
      ) {
        const report = await api.attributes.previewMigration(target);
        const blocked = report.problems.find(problem => problem.kind === 'blocked');
        if (blocked) throw new Error(blocked.message);
        if (report.value_count > 0) {
          setPreview({ draft, report });
          return 'review' as const;
        }
      }

      await api.attributes.update({
        ...target,
        label: draft.label,
        description: draft.description,
        group_ids: draft.groupIds,
        key_attribute: draft.keyAttribute,
        overridable: draft.overridable,
        sources: draft.sources,
        archived: draft.archived,
        migration: confirmed
          ? {
              discard_incompatible: confirmed.problems.some(
                problem => problem.kind === 'misplaced_value'
              )
            }
          : undefined
      });
      return 'saved' as const;
    },
    onError: () => setPreview(null),
    onSuccess: async result => {
      if (result === 'review') return;
      await queryClient.invalidateQueries({ queryKey: ['attributes'] });
      await queryClient.invalidateQueries({ queryKey: ['audit'] });
      await leave();
    }
  });

  const [sample, unit] = widgetOf(draft.type).sample(draft);
  const policy = draftPolicy(draft, groups);
  const badges = [
    ...(draft.localizable ? [t('attributes.perLanguage')] : []),
    ...(draft.scopable ? [t('attributes.perChannel')] : []),
    ...(draft.keyAttribute ? [t('attributes.keyBadge')] : []),
    ...(isUiEditable(policy.sources)
      ? []
      : [t('attributes.ownedBy', { owner: ownerOf(policy.sources) })])
  ];
  const groupLabel = groups.find(group => group.id === draft.groupIds[0])?.label;
  const label = draft.label.trim() === '' ? t('attributes.untitledAttribute') : draft.label;

  return (
    <form
      className={styles.page}
      onSubmit={event => {
        event.preventDefault();
        save.mutate(migration);
      }}
    >
      <header className={styles.head}>
        <div className={styles.eyebrow}>
          <Link to="/$workspace/attributes" params={{ workspace }}>
            {t('common.attributes')}
          </Link>{' '}
          / {editing ? attribute.label : t('attributes.new')}
        </div>
        <h1 className={styles.title}>
          {editing
            ? t('attributes.edit', { attribute: attribute.label })
            : t('common.newAttribute')}
        </h1>
        <p className={styles.subtitle}>
          {t('attributes.anAttributeIsDefinedOnce')}{' '}
          {editing ? t('attributes.theCodeAndTypeAre') : t('attributes.theCodeAndTypeCannot')}
        </p>
        {fromPlugin && (
          <p className={styles.subtitle}>{t('attributes.addedByThePluginSo', { plugin })}</p>
        )}
      </header>

      <div className={styles.body}>
        <section aria-label={t('attributes.definition')} className={styles.definition}>
          <div className={styles.identity}>
            <div className={styles.group} inert={fromPlugin}>
              <span className={styles.heading}>{t('common.label')}</span>
              <Input
                aria-label={t('common.label')}
                required
                value={draft.label}
                onChange={event =>
                  change({
                    label: event.target.value,
                    ...(codeEdited ? {} : { code: codeFromLabel(event.target.value) })
                  })
                }
              />
            </div>
            <div className={styles.group} inert={fromPlugin}>
              <span className={styles.heading}>{t('common.code')}</span>
              <Input
                aria-label={t('common.code')}
                required
                readOnly={editing}
                pattern="[a-z][a-z0-9_]*"
                maxLength={64}
                value={draft.code}
                onChange={event => {
                  setCodeEdited(true);
                  change({ code: event.target.value });
                }}
              />
            </div>
            <div className={styles.group}>
              <span className={styles.heading}>{t('attributes.group')}</span>
              <Select
                value={draft.groupIds.find(id => !pluginGroupIds.has(id)) ?? NO_GROUP}
                items={[
                  { value: NO_GROUP, label: t('common.noGroup') },
                  ...ownGroups.map(group => ({
                    value: group.id,
                    label: group.label
                  }))
                ]}
                onValueChange={value =>
                  change({
                    groupIds: [
                      ...draft.groupIds.filter(id => pluginGroupIds.has(id)),
                      ...withPrimaryGroup(
                        draft.groupIds.filter(id => !pluginGroupIds.has(id)),
                        value === NO_GROUP ? null : value
                      )
                    ]
                  })
                }
              >
                <SelectTrigger aria-label={t('attributes.group')} />
                <SelectContent>
                  <SelectItem value={NO_GROUP}>{t('common.noGroup')}</SelectItem>
                  {ownGroups.map(group => (
                    <SelectItem key={group.id} value={group.id}>
                      {group.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className={styles.group} inert={fromPlugin}>
            <span className={styles.heading}>
              {t('attributes.description')}{' '}
              <span className={styles.hint}>{t('attributes.optional')}</span>
            </span>
            <Input
              aria-label={t('common.description')}
              value={draft.description}
              onChange={event => change({ description: event.target.value })}
            />
          </div>

          <div className={styles.group} inert={fromPlugin}>
            <span className={styles.heading}>{t('common.type')}</span>
            <div role="radiogroup" aria-label={t('common.type')} className={styles.types}>
              {listAttributeTypes().map(({ code, hint }) => (
                // biome-ignore lint/a11y/useSemanticElements: a card that acts as a radio button
                <button
                  key={code}
                  type="button"
                  role="radio"
                  aria-checked={draft.type === code}
                  disabled={editing}
                  className={styles.type}
                  onClick={() => change({ type: code as AttributeType })}
                >
                  <span className={styles.typeName}>{typeLabel(code)}</span>
                  <span className={styles.hint}>{typeHint(code, hint)}</span>
                </button>
              ))}
            </div>
          </div>

          <div className={styles.card} inert={fromPlugin}>
            <span className={styles.cardTitle}>
              {t('attributes.settings', { typeLabel: typeLabel(draft.type) })}
            </span>
            {hasSettings(draft.type) ? (
              <TypeSettings draft={draft} editing={editing} change={change} />
            ) : (
              <span className={styles.hint}>{t('attributes.noExtraSettingsForThis')}</span>
            )}
          </div>

          <div className={styles.options} inert={fromPlugin}>
            <div className={styles.switches}>
              <span className={styles.heading}>{t('attributes.variesBy')}</span>
              <div className={styles.switchRow}>
                <Switch
                  size="sm"
                  checked={draft.localizable}
                  onCheckedChange={localizable => change({ localizable })}
                >
                  {t('attributes.language')}{' '}
                  <span className={styles.hint}>{t('attributes.oneValuePerLocaleWith')}</span>
                </Switch>
              </div>
              <div className={styles.switchRow}>
                <Switch
                  size="sm"
                  checked={draft.scopable}
                  onCheckedChange={scopable => change({ scopable })}
                >
                  {t('attributes.variesByChannelAndCatalog')}{' '}
                  <span className={styles.hint}>{t('attributes.eGAShorterGoogle')}</span>
                </Switch>
              </div>
            </div>
            <div className={styles.switches}>
              <span className={styles.heading}>{t('attributes.behaviour')}</span>
              <Switch
                size="sm"
                checked={draft.keyAttribute}
                onCheckedChange={keyAttribute => change({ keyAttribute })}
              >
                {t('attributes.keyAttribute')}{' '}
                <span className={styles.hint}>{t('attributes.aColumnInTheRecord')}</span>
              </Switch>
              <Switch
                size="sm"
                checked={draft.overridable}
                onCheckedChange={overridable => change({ overridable })}
              >
                {t('attributes.overridable')}{' '}
                <span className={styles.hint}>{t('attributes.aVariantCanSetIts')}</span>
              </Switch>
              {editing && (
                <Switch
                  size="sm"
                  checked={draft.archived}
                  onCheckedChange={archived => change({ archived })}
                >
                  {t('attributes.archived')}
                </Switch>
              )}
            </div>
          </div>

          <div className={styles.group} inert={fromPlugin}>
            <span className={styles.heading}>
              {t('attributes.sources')}{' '}
              <span className={styles.hint}>{t('attributes.whoMayWriteItHighest')}</span>
            </span>
            <Switch
              size="sm"
              checked={draft.sources !== null}
              onCheckedChange={own => change({ sources: own ? [...policy.sources] : null })}
            >
              {t('attributes.itsOwnPrecedence')}{' '}
              <span className={styles.hint}>{t('attributes.otherwiseItsGroupsOrThe')}</span>
            </Switch>
            {draft.sources === null ? (
              <>
                <span className={styles.hint}>{policy.origin}:</span>
                <AttributeSources sources={[...policy.sources]} />
              </>
            ) : (
              <AttributeSources sources={draft.sources} onChange={sources => change({ sources })} />
            )}
            {policy.overlap.length > 0 && (
              <p className={styles.error} role="alert">
                {t('attributes.theGroupsEachSetA', { join: policy.overlap.join(', ') })}
              </p>
            )}
            {!isUiEditable(policy.sources) && (
              <span className={styles.hint}>
                {t('attributes.ownedBySoItIs', { ownerOf: ownerOf(policy.sources) })}
              </span>
            )}
          </div>
        </section>

        <aside aria-label={t('common.preview')} className={styles.preview}>
          <div className={styles.eyebrow}>{t('attributes.previewInTheRecordEditor')}</div>
          <div className={styles.previewBox}>
            <span className={styles.previewLabel}>
              {label}
              {badges.map(badge => (
                <span key={badge} className={styles.badge}>
                  {badge}
                </span>
              ))}
            </span>
            <div className={styles.sample}>
              <span>{sample}</span>
              <span className={styles.muted}>{unit}</span>
            </div>
          </div>
          <span className={styles.hint}>
            {groupLabel
              ? t('attributes.shownInTheGroup', { groupLabel })
              : t('attributes.notInAGroup')}
          </span>
        </aside>
      </div>

      <footer className={styles.footer}>
        <div className={styles.summary}>
          {migration ? (
            <div className={styles.review} role="status">
              <strong>
                {t(
                  migration.value_count === 1
                    ? 'attributes.storedValueAffected'
                    : 'attributes.storedValuesAffected',
                  {
                    count: migration.value_count
                  }
                )}
              </strong>
              {migration.problems.length > 0 ? (
                <p>
                  {t('attributes.willBeRemovedBecauseThey', { total: migration.problems.length })}
                </p>
              ) : (
                <p>{t('attributes.allStoredValuesAreKept')}</p>
              )}
            </div>
          ) : groupLabel ? (
            t('attributes.typeInGroup', { type: typeLabel(draft.type), group: groupLabel })
          ) : (
            typeLabel(draft.type)
          )}
          {save.error && (
            <p className={styles.error} role="alert">
              {errorMessage(save.error)}
            </p>
          )}
        </div>
        <Button type="button" variant="ghost" tone="neutral" onClick={() => leave()}>
          {t('common.cancel')}
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {migration
            ? t('attributes.applyMigration')
            : editing
              ? t('common.save')
              : t('attributes.createAttribute')}
        </Button>
      </footer>
    </form>
  );
};

/** Creates an attribute, or edits the one with `attributeId`. */
export const AttributeEditorPage = ({
  attributeId,
  defaultGroupId
}: {
  attributeId?: string | undefined;
  defaultGroupId?: string | undefined;
}) => {
  const workspace = useWorkspaceId();
  const attributes = useQuery(attributesQuery(workspace));
  const groups = useQuery(attributeGroupsQuery(workspace));
  const failure = attributes.error ?? groups.error;
  const attribute =
    attributeId === undefined
      ? null
      : (attributes.data?.find(candidate => candidate.id === attributeId) ?? null);

  if (failure) {
    return (
      <p className={styles.message} role="alert">
        {errorMessage(failure)}
      </p>
    );
  }
  if (!attributes.data || !groups.data) return null;
  if (attributeId !== undefined && !attribute) {
    return (
      <p className={styles.message}>
        {t('attributes.doesNotExist')}{' '}
        <Link to="/$workspace/attributes" params={{ workspace }}>
          {t('attributes.backToAttributes')}
        </Link>
      </p>
    );
  }
  return (
    <Editor
      // A fresh form for each attribute
      key={attributeId ?? 'new'}
      attribute={attribute}
      groups={groups.data}
      defaultGroupId={defaultGroupId}
    />
  );
};
