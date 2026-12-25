import { t } from '../i18n/i18n';
import type { QualityCriterion } from '@hyllahq/api-types/qualityContract';
import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type { Attribute, AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import type { DocumentRequirement, Requirement } from '@hyllahq/api-types/requirementsContract';
import { Field, FieldLabel } from '@hyllahq/components/Field';
import { Input } from '@hyllahq/components/Input';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Switch } from '@hyllahq/components/Switch';
import { Button } from '@hyllahq/components/Button';
import { Tab, Tabs, TabsList, TabsPanel } from '@hyllahq/components/Tabs';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useId, useState } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CodeField, useCodeDraft } from '../lib/CodeField';
import { CriteriaEditor } from '../quality/CriteriaEditor';
import { criteriaChanged, criteriaChanges } from '../quality/criteriaDraft';
import { criteriaQuery } from '../quality/qualityQueries';
import { PageHeader } from '../routes/PageHeader';
import { AddAttributesDialog } from './AddAttributesDialog';
import { AssetRolesEditor } from './AssetRolesEditor';
import { DisallowedAssetLinks } from './DisallowedAssetLinks';
import { EntityTypeIconField } from './EntityTypeIconField';
import { DocumentRequirementsEditor } from './DocumentRequirementsEditor';
import type { PrimaryIdentifier } from '@hyllahq/api-types/identifierTypes';
import { documentsChanged, hasRequirement, inOrder, sameOrder, toggleId } from './entityTypeDraft';
import { GroupOrderList } from './GroupOrderList';
import {
  identifierTypeChanges,
  identifierTypesChanged,
  samePrimaryIdentifier,
  type IdentifierTypeRow
} from './identifierTypesDraft';
import {
  channelsQuery,
  identifierTypesQuery,
  entityTypesQuery,
  typeDocumentsQuery,
  typeRequirementsQuery
} from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
import { assetRolesChanged } from './typeAssetRolesDraft';
import { IdentifierTypesEditor } from './IdentifierTypesEditor';
import { PrimaryIdentifierField } from './PrimaryIdentifierField';
import { TitleAttributeField } from './TitleAttributeField';
import { RequirementsEditor } from './RequirementsEditor';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

type ListDraft<T> = { saved: readonly T[]; value: T[] };

/** What a new entity type starts from, before it exists */
const blankEntityType = (workspace: string): EntityType => ({
  id: '',
  workspace,
  code: '',
  label: '',
  icon: null,
  plugin: null,
  base_group_ids: [],
  hidden_attribute_ids: [],
  default_family_id: '',
  asset_roles: [],
  can_be_categorized: false,
  identifier_types: [],
  primary_identifier: null,
  title_attribute_id: null,
  sort_order: 0,
  created_at: '',
  updated_at: ''
});

/**
 * One entity type: its name, base groups and the attributes every family must have per channel.
 * Changes are kept as a draft and written when the type is saved.
 */
export const EntityTypeEditor = ({
  entityType: existing,
  groups,
  canEdit,
  onNewFamily
}: {
  /** The type to edit; null to define a new one, which is created when the editor is saved */
  entityType: EntityType | null;
  groups: AttributeGroup[];
  canEdit: boolean;
  onNewFamily: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const isNew = existing === null;
  const entityType = existing ?? blankEntityType(workspace);
  const attributes = useQuery(attributesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const saved = useQuery({
    ...typeRequirementsQuery(workspace, entityType.id),
    enabled: !isNew
  });
  const savedDocuments = useQuery({
    ...typeDocumentsQuery(workspace, entityType.id),
    enabled: !isNew
  });
  const assetRoles = useQuery(assetRolesQuery(workspace));
  const savedIdentifierTypes = useQuery({
    ...identifierTypesQuery(workspace, entityType.id),
    enabled: !isNew
  });
  const savedCriteria = useQuery({ ...criteriaQuery(workspace, entityType.id), enabled: !isNew });
  const toasts = useToast();
  const editable = canEdit && entityType.plugin === null;

  const displayId = useId();
  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [iconDraft, setIconDraft] = useState<EntityTypeIconId | null>();
  const [groupDraft, setGroupDraft] = useState<string[] | null>(null);
  const [hiddenDraft, setHiddenDraft] = useState<string[] | null>(null);
  const [requirementDraft, setRequirementDraft] = useState<Requirement[] | null>(null);
  const [documentDraft, setDocumentDraft] = useState<DocumentRequirement[] | null>(null);
  const [assetRolesDraft, setAssetRolesDraft] = useState<TypeAssetRoles>();
  const [categorizedDraft, setCategorizedDraft] = useState<boolean>();
  const [identifierTypesDraft, setIdentifierTypesDraft] =
    useState<ListDraft<IdentifierTypeRow> | null>(null);
  const [titleDraft, setTitleDraft] = useState<string | null>();
  const [primaryDraft, setPrimaryDraft] = useState<PrimaryIdentifier | null>();
  const [criteriaDraft, setCriteriaDraft] = useState<ListDraft<QualityCriterion> | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const label = labelDraft ?? entityType.label;
  const codeDraft = useCodeDraft(label);
  const icon = iconDraft === undefined ? entityType.icon : iconDraft;
  const groupIds = groupDraft ?? entityType.base_group_ids;
  const requirements = requirementDraft ?? saved.data ?? [];
  const acceptedRoles = assetRolesDraft === undefined ? entityType.asset_roles : assetRolesDraft;
  // A document is no longer required in a role that stops being accepted
  const documentRoles = new Set(
    narrowRoles(assetRoles.data ?? [], acceptedRoles).flatMap(role =>
      role.kinds.includes('document') ? [role.code] : []
    )
  );
  const documents = (documentDraft ?? savedDocuments.data ?? []).filter(({ role_code }) =>
    documentRoles.has(role_code)
  );

  const savedIdentifierRows = savedIdentifierTypes.data ?? [];
  const identifierTypes = identifierTypesDraft?.value ?? savedIdentifierRows;
  const identifierTypesDirty =
    identifierTypesDraft !== null &&
    identifierTypesChanged(identifierTypesDraft.saved, identifierTypesDraft.value);
  const savedCriteriaList = savedCriteria.data ?? [];
  const criteria = criteriaDraft?.value ?? savedCriteriaList;
  const criteriaDirty =
    criteriaDraft !== null && criteriaChanged(criteriaDraft.saved, criteriaDraft.value);
  const titleAttributeId = titleDraft === undefined ? entityType.title_attribute_id : titleDraft;
  const titleChanged = titleAttributeId !== entityType.title_attribute_id;
  const primaryIdentifier =
    primaryDraft === undefined ? entityType.primary_identifier : primaryDraft;
  const primaryChanged = !samePrimaryIdentifier(primaryIdentifier, entityType.primary_identifier);
  const savedRequirements = saved.data ?? [];
  const labelChanged = label.trim() !== '' && label !== entityType.label;
  const canCreate = label.trim() !== '' && codeDraft.code !== '';
  const iconChanged = icon !== entityType.icon;
  const typeGroups = inOrder(groups, groupIds);
  const groupsChanged = !sameOrder(groupIds, entityType.base_group_ids);
  // Another order of the same groups leaves the attributes as they are
  const regrouped = !sameOrder([...groupIds].sort(), [...entityType.base_group_ids].sort());
  const inGroups = (attribute: Attribute) =>
    attribute.group_ids.some(groupId => groupIds.includes(groupId));
  // Taking a group away also forgets what was hidden of it, as the server does
  const hiddenIds = (hiddenDraft ?? entityType.hidden_attribute_ids).filter(
    hiddenId =>
      !regrouped ||
      (attributes.data ?? []).some(attribute => attribute.id === hiddenId && inGroups(attribute))
  );
  const hiddenChanged =
    hiddenDraft !== null &&
    [...hiddenIds].sort().join() !== [...entityType.hidden_attribute_ids].sort().join();
  const requirementsChanged =
    requirementDraft !== null &&
    (requirementDraft.length !== savedRequirements.length ||
      requirementDraft.some(requirement => !hasRequirement(savedRequirements, requirement)));
  const documentsDirty = documentsChanged(documentDraft, savedDocuments.data ?? []);
  const assetRolesDirty = assetRolesChanged(
    assetRolesDraft,
    entityType.asset_roles,
    assetRoles.data ?? []
  );
  const canBeCategorized = categorizedDraft ?? entityType.can_be_categorized;
  const categorizedChanged = canBeCategorized !== entityType.can_be_categorized;
  const settings = {
    ...(labelChanged && { label }),
    ...(iconChanged && { icon }),
    ...(groupsChanged && { base_group_ids: groupIds }),
    ...(assetRolesDirty && { asset_roles: acceptedRoles }),
    ...(categorizedChanged && { can_be_categorized: canBeCategorized })
  };
  const settingsChanged = Object.keys(settings).length > 0;
  const dirty =
    isNew ||
    settingsChanged ||
    hiddenChanged ||
    requirementsChanged ||
    documentsDirty ||
    identifierTypesDirty ||
    titleChanged ||
    primaryChanged ||
    criteriaDirty;

  const discard = () => {
    setLabelDraft(null);
    setIconDraft(undefined);
    setGroupDraft(null);
    setHiddenDraft(null);
    setRequirementDraft(null);
    setDocumentDraft(null);
    setIdentifierTypesDraft(null);
    setCriteriaDraft(null);
    setTitleDraft(undefined);
    setPrimaryDraft(undefined);
    setAssetRolesDraft(undefined);
    setCategorizedDraft(undefined);
    setError(null);
  };

  const save = useMutation({
    mutationFn: () =>
      api.entityTypeDrafts.save({
        workspace,
        target: isNew
          ? {
              kind: 'create',
              settings: {
                code: codeDraft.code,
                label,
                icon,
                base_group_ids: groupIds,
                asset_roles: acceptedRoles,
                can_be_categorized: canBeCategorized,
                identifier_types: identifierTypes.map(({ usage_count: _, ...type }) => type)
              }
            }
          : {
              kind: 'update',
              id: entityType.id,
              ...(settingsChanged && { settings })
            },
        ...(requirementsChanged && { requirements }),
        ...(documentsDirty && { document_requirements: documents }),
        ...(hiddenChanged && { hidden_attribute_ids: hiddenIds }),
        ...(titleChanged && { title_attribute_id: titleAttributeId }),
        ...(primaryChanged && { primary_identifier: primaryIdentifier }),
        ...(!isNew &&
          identifierTypesDirty && {
            identifier_types: identifierTypeChanges(
              identifierTypesDraft.saved,
              identifierTypesDraft.value
            )
          }),
        ...(criteriaDirty && {
          quality_criteria: criteriaChanges(criteriaDraft.saved, criteriaDraft.value)
        })
      }),
    onMutate: () => setError(null),
    onSuccess: async ({ id, warnings }) => {
      if (warnings?.length) {
        toasts.add({
          title: t('entities.savedWithNotes'),
          description: warnings.join('. ')
        });
      }
      await Promise.all(
        ['families', 'requirements', 'entityAssets', 'disallowedLinks', 'completeness'].map(key =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      );
      // Nearly every page shows titles or attributes
      if (titleChanged || hiddenChanged || groupsChanged) await queryClient.invalidateQueries();
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['quality', workspace] }),
        queryClient.invalidateQueries({ queryKey: entityTypesQuery(workspace).queryKey }),
        queryClient.invalidateQueries({ queryKey: ['entities'] }),
        queryClient.invalidateQueries({ queryKey: identifierTypesQuery(workspace, id).queryKey })
      ]);
      if (isNew) {
        await navigate({
          to: '/$workspace/entity-types/$entityTypeId',
          params: { workspace, entityTypeId: id }
        });
      } else {
        discard();
      }
    },
    onError: setError
  });

  /** Why the attribute cannot be hidden in this draft; the server also asks the families. */
  const usedAs = (attribute: Attribute) => {
    if (attribute.id === titleAttributeId) return t('entities.titleAttribute');
    if (
      primaryIdentifier?.kind === 'attribute' &&
      primaryIdentifier.attribute_id === attribute.id
    ) {
      return t('entities.primaryIdentifier');
    }
    return requirements.some(({ attribute_id }) => attribute_id === attribute.id)
      ? t('entities.required')
      : null;
  };

  const canEditDraft = canEdit && !save.isPending;
  const failure = error ?? saved.error ?? savedDocuments.error ?? assetRoles.error;
  return (
    <div className={styles.family}>
      <Tabs defaultValue="general" className={styles.tabs}>
        <section className={styles.hero}>
          <PageHeader
            eyebrow={t('common.entityType')}
            title={
              label.trim() === '' ? (isNew ? t('entities.newEntityType') : entityType.label) : label
            }
            subtitle={
              isNew ? undefined : (
                <>
                  <code>{entityType.code}</code> · {entityType.plugin ?? t('entities.custom')}
                </>
              )
            }
          >
            {editable && !isNew && (
              <Button
                type="button"
                variant="outline"
                tone="neutral"
                disabled={save.isPending}
                onClick={onNewFamily}
              >
                {t('entities.newFamily')}
              </Button>
            )}
          </PageHeader>
          <TabsList className={styles.tabList}>
            <Tab value="general">{t('entities.tabGeneral')}</Tab>
            <Tab value="attributes">{t('common.attributes')}</Tab>
            <Tab value="assets">{t('common.assets')}</Tab>
            <Tab value="quality">{t('common.quality')}</Tab>
          </TabsList>
        </section>
        {entityType.plugin !== null && (
          <p className={styles.muted}>
            {t('entities.thisTypeComesFromThe', { plugin: entityType.plugin })}
          </p>
        )}
        {entityType.warnings?.map(warning => (
          <p key={warning} className={styles.muted}>
            {warning}
          </p>
        ))}
        <TabsPanel value="general" className={styles.tabPanel}>
          <div className={styles.identity}>
            <Field disabled={!editable || save.isPending}>
              <FieldLabel>{t('common.name')}</FieldLabel>
              <Input
                value={label}
                aria-label={t('common.name')}
                onChange={event => setLabelDraft(event.target.value)}
              />
            </Field>
            {isNew && (
              <CodeField
                code={codeDraft.code}
                locked={save.isPending}
                onChange={codeDraft.setCode}
              />
            )}
            <EntityTypeIconField
              icon={icon}
              onChange={setIconDraft}
              disabled={!editable || save.isPending}
            />
          </div>
          <Switch
            size="sm"
            description={t('entities.canBeCategorizedHint')}
            checked={canBeCategorized}
            onCheckedChange={checked => setCategorizedDraft(checked)}
            disabled={!editable || save.isPending}
          >
            {t('entities.canBeCategorized')}
          </Switch>
          {/* None of these is part of the type as a plugin gives it, so a plugin's type can have them too */}
          <section aria-labelledby={displayId} className={styles.section}>
            <h2 id={displayId} className={styles.sectionTitle}>
              {t('entities.recordDisplay')}
            </h2>
            <div className={styles.identity}>
              <TitleAttributeField
                entityType={entityType}
                value={titleAttributeId}
                hiddenIds={hiddenIds}
                disabled={save.isPending}
                editable={canEdit}
                onChange={setTitleDraft}
              />
              <PrimaryIdentifierField
                entityType={entityType}
                value={primaryIdentifier}
                hiddenIds={hiddenIds}
                identifierTypes={identifierTypes}
                disabled={save.isPending}
                editable={canEdit}
                onChange={setPrimaryDraft}
              />
            </div>
          </section>
          <IdentifierTypesEditor
            entityTypeId={entityType.id}
            value={identifierTypes}
            error={savedIdentifierTypes.error}
            editable={canEdit}
            disabled={save.isPending || (!isNew && savedIdentifierTypes.data === undefined)}
            onChange={types => {
              setIdentifierTypesDraft(draft => ({
                saved: draft?.saved ?? savedIdentifierRows,
                value: types
              }));
              if (
                primaryIdentifier?.kind === 'identifier_type' &&
                !types.some(type => type.code === primaryIdentifier.code)
              ) {
                setPrimaryDraft(null);
              }
            }}
          />
        </TabsPanel>
        <TabsPanel value="attributes" className={styles.tabPanel}>
          <section aria-label={t('entities.requiredInEveryFamilyPer')} className={styles.section}>
            <div className={styles.panelHead}>
              <p className={styles.muted}>
                {t('entities.everyFamilyIncludesTheAttributes')} {t('entities.hideAttributesHint')}
              </p>
              {editable && (
                <Button
                  type="button"
                  variant="outline"
                  tone="neutral"
                  size="sm"
                  disabled={save.isPending}
                  onClick={() => setAdding(true)}
                >
                  {t('entities.selectAttributeGroups')}
                </Button>
              )}
            </div>
            {typeGroups.length > 1 && (
              <>
                <h2 className={styles.sectionTitle}>{t('entities.groupOrder')}</h2>
                <p className={styles.muted}>{t('entities.groupOrderHint')}</p>
                <GroupOrderList
                  groups={typeGroups}
                  disabled={save.isPending}
                  onChange={editable ? setGroupDraft : undefined}
                />
              </>
            )}
            <RequirementsEditor
              attributes={(attributes.data ?? []).filter(
                attribute =>
                  // One hidden before it left the groups stays listed, so that it can be shown again
                  !attribute.archived && (inGroups(attribute) || hiddenIds.includes(attribute.id))
              )}
              groups={typeGroups}
              channels={channels.data ?? []}
              value={requirements}
              editable={editable && canEditDraft && (isNew || saved.data !== undefined)}
              disabledIds={hiddenIds}
              extraColumns={[
                {
                  header: t('entities.shown'),
                  render: attribute => {
                    const hidden = hiddenIds.includes(attribute.id);
                    const use = hidden ? null : usedAs(attribute);
                    return (
                      <span className={styles.shown}>
                        <Checkbox
                          aria-label={t('entities.isShown', { attribute: attribute.label })}
                          checked={!hidden}
                          disabled={
                            !editable ||
                            !canEditDraft ||
                            use !== null ||
                            (!isNew && saved.data === undefined)
                          }
                          onCheckedChange={() => setHiddenDraft(toggleId(hiddenIds, attribute.id))}
                        />
                        {use !== null && <span className={styles.muted}>{use}</span>}
                      </span>
                    );
                  }
                }
              ]}
              onChange={setRequirementDraft}
            />
          </section>
        </TabsPanel>
        <TabsPanel value="assets" className={styles.tabPanel}>
          <section aria-label={t('common.assetRoles')} className={styles.section}>
            <p className={styles.muted}>{t('entities.assetRolesHint')}</p>
            <AssetRolesEditor
              roles={assetRoles.data ?? []}
              value={acceptedRoles}
              editable={canEditDraft && assetRoles.data !== undefined}
              onChange={setAssetRolesDraft}
            />
          </section>
          {!isNew && (
            <DisallowedAssetLinks entityTypeId={entityType.id} roles={assetRoles.data ?? []} />
          )}
          <section aria-label={t('entities.requiredDocuments')} className={styles.section}>
            <p className={styles.muted}>{t('entities.requiredDocumentsHint')}</p>
            <DocumentRequirementsEditor
              assetRoles={acceptedRoles}
              channels={channels.data ?? []}
              value={documents}
              editable={editable && canEditDraft && (isNew || savedDocuments.data !== undefined)}
              onChange={setDocumentDraft}
            />
          </section>
        </TabsPanel>
        <TabsPanel value="quality" className={styles.tabPanel}>
          <CriteriaEditor
            entityTypeId={entityType.id}
            value={criteria}
            error={savedCriteria.error}
            editable={canEdit}
            disabled={save.isPending || (!isNew && savedCriteria.data === undefined)}
            onChange={value =>
              setCriteriaDraft(draft => ({ saved: draft?.saved ?? savedCriteriaList, value }))
            }
          />
        </TabsPanel>
      </Tabs>
      {canEdit && (
        <footer className={styles.footer}>
          <div className={styles.footerSummary}>
            {failure && (
              <p className={dialogStyles.error} role="alert">
                {errorMessage(failure)}
              </p>
            )}
          </div>
          {dirty && !isNew && (
            <Button
              type="button"
              variant="ghost"
              tone="neutral"
              disabled={save.isPending}
              onClick={discard}
            >
              {t('common.discard')}
            </Button>
          )}
          <Button
            type="button"
            disabled={!dirty || save.isPending || (isNew && !canCreate)}
            onClick={() => save.mutate()}
          >
            {isNew ? t('entities.createEntityType') : t('entities.saveEntityType')}
          </Button>
        </footer>
      )}
      {adding && (
        <AddAttributesDialog
          groups={groups}
          value={groupIds}
          lockedIds={[]}
          title={t('entities.selectAttributeGroups')}
          description={t('entities.everyFamilyOfTheType')}
          onApply={setGroupDraft}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
};
