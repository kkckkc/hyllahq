import { Button } from '@hyllahq/components/Button';
import { PlusIcon } from '@hyllahq/components/icons';
import { useQuery } from '@tanstack/react-query';
import { Fragment } from 'react';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { currentUserQuery } from '../auth/session';
import { SecondaryChildren, SecondaryLayout, secondaryLinkClass } from '../routes/SecondaryLayout';
import { entityTypesQuery, familiesQuery } from './entityTypeQueries';

/** The secondary sidebar of the entity types. The selected type shows its families below it. */
export const EntityTypesLayout = () => {
  const navigate = useNavigate();
  const { data: user } = useQuery(currentUserQuery);
  const { entityTypeId } = useParams({ strict: false });
  const entityTypes = useQuery(entityTypesQuery);
  const families = useQuery({
    ...familiesQuery(entityTypeId ?? ''),
    enabled: entityTypeId !== undefined
  });
  const canEdit = user?.is_admin === true;

  return (
    <SecondaryLayout
      label="Entity types"
      action={
        canEdit && (
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            aria-label="New entity type"
            onClick={() => navigate({ to: '/entity-types/new' })}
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
            to="/entity-types/$entityTypeId"
            params={{ entityTypeId: entityType.id }}
            activeOptions={{ exact: true }}
            className={secondaryLinkClass}
          >
            {entityType.label}
          </Link>
          {entityType.id === entityTypeId && (families.data?.length ?? 0) > 0 && (
            <SecondaryChildren>
              {families.data?.map(family => (
                <Link
                  key={family.id}
                  to="/entity-types/$entityTypeId/families/$familyId"
                  params={{ entityTypeId: entityType.id, familyId: family.id }}
                  className={secondaryLinkClass}
                >
                  {family.label}
                </Link>
              ))}
            </SecondaryChildren>
          )}
        </Fragment>
      ))}
    </SecondaryLayout>
  );
};
