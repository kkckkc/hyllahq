import { t } from '../i18n/i18n';
import { narrowRoles, type TypeAssetRoles } from '@hyllahq/api-types/allowedAssetRoles';
import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { EntityTypeIconId } from '@hyllahq/api-types/entityTypeIcons';
import type { DocumentRequirement, Requirement } from '@hyllahq/api-types/requirementsContract';
import { Checkbox } from '@hyllahq/components/Checkbox';
import { Button } from '@hyllahq/components/Button';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { assetRolesQuery } from '../assets/entityAssetQueries';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CriteriaEditor } from '../quality/CriteriaEditor';
import { PageHeader } from '../routes/PageHeader';
import { AddAttributesDialog } from './AddAttributesDialog';
import { AssetRolesEditor } from './AssetRolesEditor';
import { DisallowedAssetLinks } from './DisallowedAssetLinks';
import { EditableTitle } from './EditableTitle';
import { EntityTypeIconField } from './EntityTypeIconField';
import { DocumentRequirementsEditor } from './DocumentRequirementsEditor';
import { documentsChanged, hasRequirement } from './entityTypeDraft';
import {
  channelsQuery,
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

/**
 * One entity type: its name, base groups and the attributes every family must have per channel.
 * Changes are kept as a draft and written when the type is saved.
 */
export const EntityTypeEditor = ({
  entityType,
  groups,
  canEdit,
  onNewFamily
}: {
  entityType: EntityType;
  groups: AttributeGroup[];
  canEdit: boolean;
  onNewFamily: () => void;
}) => {
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const attributes = useQuery(attributesQuery(workspace));
  const channels = useQuery(channelsQuery(workspace));
  const saved = useQuery(typeRequirementsQuery(workspace, entityType.id));
  const savedDocuments = useQuery(typeDocumentsQuery(workspace, entityType.id));
  const assetRoles = useQuery(assetRolesQuery(workspace));
  const toasts = useToast();
  const editable = canEdit && entityType.plugin === null;

  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [iconDraft, setIconDraft] = useState<EntityTypeIconId | null>();
  const [groupDraft, setGroupDraft] = useState<string[] | null>(null);
  const [requirementDraft, setRequirementDraft] = useState<Requirement[] | null>(null);
  const [documentDraft, setDocumentDraft] = useState<DocumentRequirement[] | null>(null);
  const [assetRolesDraft, setAssetRolesDraft] = useState<TypeAssetRoles>();
  const [categorizedDraft, setCategorizedDraft] = useState<boolean>();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const label = labelDraft ?? entityType.label;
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

  const savedRequirements = saved.data ?? [];
  const labelChanged = label.trim() !== '' && label !== entityType.label;
  const iconChanged = icon !== entityType.icon;
  const groupsChanged =
    groupDraft !== null &&
    [...groupDraft].sort().join() !== [...entityType.base_group_ids].sort().join();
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
  const dirty =
    categorizedChanged ||
    assetRolesDirty ||
    labelChanged ||
    iconChanged ||
    groupsChanged ||
    requirementsChanged ||
    documentsDirty;

  const discard = () => {
    setLabelDraft(null);
    setIconDraft(undefined);
    setGroupDraft(null);
    setRequirementDraft(null);
    setDocumentDraft(null);
    setAssetRolesDraft(undefined);
    setCategorizedDraft(undefined);
    setError(null);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (labelChanged || iconChanged || groupsChanged || assetRolesDirty || categorizedChanged) {
        const updated = await api.entityTypes.update({
          workspace,
          id: entityType.id,
          ...(labelChanged && { label }),
          ...(iconChanged && { icon }),
          ...(groupsChanged && { base_group_ids: groupIds }),
          ...(assetRolesDirty && { asset_roles: acceptedRoles }),
          ...(categorizedChanged && { can_be_categorized: canBeCategorized })
        });
        if (updated.warnings) {
          toasts.add({
            title: t('entities.savedWithNotes'),
            description: updated.warnings.join('. ')
          });
        }
        await queryClient.invalidateQueries({ queryKey: entityTypesQuery(workspace).queryKey });
      }
      if (requirementsChanged) {
        await api.requirements.setForEntityType({
          workspace,
          id: entityType.id,
          requirements
        });
      }
      if (documentsDirty) {
        await api.requirements.setDocumentsForEntityType({
          workspace,
          id: entityType.id,
          requirements: documents
        });
      }
    },
    onSuccess: async () => {
      await Promise.all(
        ['families', 'requirements', 'entityAssets', 'disallowedLinks', 'completeness'].map(key =>
          queryClient.invalidateQueries({ queryKey: [key] })
        )
      );
      discard();
    },
    onError: setError
  });

  const failure = error ?? saved.error;
  return (
    <div className={styles.family}>
      <PageHeader
        eyebrow={t('common.entityType')}
        title={
          <EditableTitle
            value={label}
            label={t('entities.nameOf', { entityType: entityType.code })}
            editable={editable}
            onChange={setLabelDraft}
          />
        }
        subtitle={
          <>
            <code>{entityType.code}</code> · {entityType.plugin ?? t('entities.custom')}
          </>
        }
      >
        {dirty && (
          <Button type="button" variant="ghost" tone="neutral" onClick={discard}>
            {t('common.discard')}
          </Button>
        )}
        {editable && (
          <>
            <Button type="button" variant="outline" tone="neutral" onClick={onNewFamily}>
              {t('entities.newFamily')}
            </Button>
            <Button type="button" variant="outline" tone="neutral" onClick={() => setAdding(true)}>
              {t('entities.addAttributes')}
            </Button>
            <Button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
              {t('entities.saveEntityType')}
            </Button>
          </>
        )}
      </PageHeader>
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
      <EntityTypeIconField
        className={styles.iconField}
        icon={icon}
        onChange={setIconDraft}
        disabled={!editable || save.isPending}
      />
      <section aria-label={t('common.categories')} className={styles.section}>
        <Checkbox
          checked={canBeCategorized}
          onCheckedChange={checked => setCategorizedDraft(checked === true)}
          disabled={!editable || save.isPending}
        >
          {t('entities.canBeCategorized')}
        </Checkbox>
        <p className={styles.muted}>{t('entities.canBeCategorizedHint')}</p>
      </section>
      <section aria-label={t('entities.requiredInEveryFamilyPer')} className={styles.section}>
        <p className={styles.muted}>{t('entities.everyFamilyIncludesTheAttributes')}</p>
        <RequirementsEditor
          attributes={(attributes.data ?? []).filter(
            attribute =>
              !attribute.archived && attribute.group_ids.some(id => groupIds.includes(id))
          )}
          groups={groups.filter(group => groupIds.includes(group.id))}
          channels={channels.data ?? []}
          value={requirements}
          editable={editable}
          onChange={setRequirementDraft}
        />
      </section>
      <section aria-label={t('common.assetRoles')} className={styles.section}>
        <h2 className={styles.sectionTitle}>{t('common.assetRoles')}</h2>
        <p className={styles.muted}>{t('entities.assetRolesHint')}</p>
        <AssetRolesEditor
          roles={assetRoles.data ?? []}
          value={acceptedRoles}
          editable={editable && assetRoles.data !== undefined}
          onChange={setAssetRolesDraft}
        />
      </section>
      <DisallowedAssetLinks entityTypeId={entityType.id} roles={assetRoles.data ?? []} />
      <section aria-label={t('entities.requiredDocuments')} className={styles.section}>
        <p className={styles.muted}>{t('entities.requiredDocumentsHint')}</p>
        <DocumentRequirementsEditor
          assetRoles={acceptedRoles}
          channels={channels.data ?? []}
          value={documents}
          editable={editable}
          onChange={setDocumentDraft}
        />
        {failure && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(failure)}
          </p>
        )}
      </section>
      {/* None of these is part of the type as a plugin gives it, so a plugin's type can have them too */}
      <TitleAttributeField entityType={entityType} editable={canEdit} />
      <PrimaryIdentifierField entityType={entityType} editable={canEdit} />
      <IdentifierTypesEditor entityTypeId={entityType.id} editable={canEdit} />
      <CriteriaEditor entityTypeId={entityType.id} editable={canEdit} />
      {adding && (
        <AddAttributesDialog
          groups={groups}
          value={groupIds}
          lockedIds={[]}
          description={t('entities.everyFamilyOfTheType')}
          onApply={setGroupDraft}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
};
