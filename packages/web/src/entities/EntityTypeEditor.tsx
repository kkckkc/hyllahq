import type { AttributeGroup } from '@hyllahq/api-types/attributesContract';
import type { EntityType } from '@hyllahq/api-types/entityTypesContract';
import type { Requirement } from '@hyllahq/api-types/requirementsContract';
import { Button } from '@hyllahq/components/Button';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import dialogStyles from '../attributes/AttributeDialog.module.css';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { api } from '../lib/apiClient';
import { CriteriaEditor } from '../quality/CriteriaEditor';
import { PageHeader } from '../routes/PageHeader';
import { AddAttributesDialog } from './AddAttributesDialog';
import { EditableTitle } from './EditableTitle';
import { hasRequirement } from './entityTypeDraft';
import { channelsQuery, typeRequirementsQuery } from './entityTypeQueries';
import styles from './EntityTypesPage.module.css';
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
  const editable = canEdit && entityType.plugin === null;

  const [labelDraft, setLabelDraft] = useState<string | null>(null);
  const [groupDraft, setGroupDraft] = useState<string[] | null>(null);
  const [requirementDraft, setRequirementDraft] = useState<Requirement[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const label = labelDraft ?? entityType.label;
  const groupIds = groupDraft ?? entityType.base_group_ids;
  const requirements = requirementDraft ?? saved.data ?? [];

  const savedRequirements = saved.data ?? [];
  const labelChanged = label.trim() !== '' && label !== entityType.label;
  const groupsChanged =
    groupDraft !== null &&
    [...groupDraft].sort().join() !== [...entityType.base_group_ids].sort().join();
  const requirementsChanged =
    requirementDraft !== null &&
    (requirementDraft.length !== savedRequirements.length ||
      requirementDraft.some(requirement => !hasRequirement(savedRequirements, requirement)));
  const dirty = labelChanged || groupsChanged || requirementsChanged;

  const discard = () => {
    setLabelDraft(null);
    setGroupDraft(null);
    setRequirementDraft(null);
    setError(null);
  };

  const save = useMutation({
    mutationFn: async () => {
      if (labelChanged || groupsChanged) {
        await api.entityTypes.update({
          workspace,
          id: entityType.id,
          ...(labelChanged && { label }),
          ...(groupsChanged && { base_group_ids: groupIds })
        });
      }
      if (requirementsChanged) {
        await api.requirements.setForEntityType({
          workspace,
          id: entityType.id,
          requirements
        });
      }
    },
    onSuccess: async () => {
      await Promise.all(
        ['entityTypes', 'families', 'requirements'].map(key =>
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
        eyebrow="Entity type"
        title={
          <EditableTitle
            value={label}
            label={`Name of ${entityType.code}`}
            editable={editable}
            onChange={setLabelDraft}
          />
        }
        subtitle={
          <>
            <code>{entityType.code}</code> · {entityType.plugin ?? 'Custom'}
          </>
        }
      >
        {dirty && (
          <Button type="button" variant="ghost" tone="neutral" onClick={discard}>
            Discard
          </Button>
        )}
        {editable && (
          <>
            <Button type="button" variant="outline" tone="neutral" onClick={onNewFamily}>
              New family
            </Button>
            <Button type="button" variant="outline" tone="neutral" onClick={() => setAdding(true)}>
              Add attributes
            </Button>
            <Button type="button" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
              Save entity type
            </Button>
          </>
        )}
      </PageHeader>
      {entityType.plugin !== null && (
        <p className={styles.muted}>
          This type comes from the {entityType.plugin} plugin and cannot be changed.
        </p>
      )}
      {entityType.warnings?.map(warning => (
        <p key={warning} className={styles.muted}>
          {warning}
        </p>
      ))}
      <section aria-label="Required in every family, per channel" className={styles.section}>
        <p className={styles.muted}>
          Every family includes the attributes of these groups, and the requirements set here apply
          to all of them.
        </p>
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
        {failure && (
          <p className={dialogStyles.error} role="alert">
            {errorMessage(failure)}
          </p>
        )}
      </section>
      {/* Criteria are not part of the type, so a plugin's type can have them too */}
      <CriteriaEditor entityTypeId={entityType.id} editable={canEdit} />
      {adding && (
        <AddAttributesDialog
          groups={groups}
          value={groupIds}
          lockedIds={[]}
          description="Every family of the type has the attributes of the groups you choose. The change is kept when you save the entity type."
          onApply={setGroupDraft}
          onClose={() => setAdding(false)}
        />
      )}
    </div>
  );
};
