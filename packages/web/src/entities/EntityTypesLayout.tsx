import { t } from '../i18n/i18n';
import { Button } from '@hyllahq/components/Button';
import { PlusIcon } from '@hyllahq/components/icons';
import { useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { SecondaryChildren, SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { EntityTypeDialog } from './EntityTypeDialog';
import { EntityTypeIcon } from './EntityTypeIcon';
import { entityTypesQuery, familiesQuery } from './entityTypeQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The secondary sidebar of the entity types. The selected type shows its families below it. */
export const EntityTypesLayout = () => {
  const workspace = useWorkspaceId();
  const navigate = useNavigate();
  const { entityTypeId } = useParams({ strict: false });
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const families = useQuery({
    ...familiesQuery(workspace, entityTypeId ?? ''),
    enabled: entityTypeId !== undefined
  });
  const canEdit = useCan('schema.edit');
  const [adding, setAdding] = useState(false);

  return (
    <SecondaryLayout
      label={t('common.entityTypes')}
      action={
        canEdit && (
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label={t('entities.newEntityType')}
            onClick={() => setAdding(true)}
          >
            <PlusIcon />
          </Button>
        )
      }
    >
      {(entityTypes.data ?? []).map(entityType => (
        <Fragment key={entityType.id}>
          {/* Exact, so that the entry of a family is the one marked when a family is selected */}
          <Link
            to="/$workspace/entity-types/$entityTypeId"
            params={{ workspace, entityTypeId: entityType.id }}
            activeOptions={{ exact: true }}
            className={secondaryLinkClass}
          >
            <EntityTypeIcon icon={entityType.icon} />
            {entityType.label}
          </Link>
          {entityType.id === entityTypeId && (families.data?.length ?? 0) > 0 && (
            <SecondaryChildren>
              {families.data?.map(family => (
                <Link
                  key={family.id}
                  to="/$workspace/entity-types/$entityTypeId/families/$familyId"
                  params={{
                    workspace,
                    entityTypeId: entityType.id,
                    familyId: family.id
                  }}
                  className={secondaryLinkClass}
                >
                  {family.label}
                </Link>
              ))}
            </SecondaryChildren>
          )}
        </Fragment>
      ))}
      {canEdit && (
        <Link to="/$workspace/suggest-model" params={{ workspace }} className={secondaryLinkClass}>
          {t('modelProposals.title')}…
        </Link>
      )}
      {adding && (
        <EntityTypeDialog
          onCreated={entityType =>
            navigate({
              to: '/$workspace/entity-types/$entityTypeId',
              params: { workspace, entityTypeId: entityType.id }
            })
          }
          onClose={() => setAdding(false)}
        />
      )}
    </SecondaryLayout>
  );
};
