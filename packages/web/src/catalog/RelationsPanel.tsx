import { useStructuralEdits } from '../changes/structuralEdits';
import { t } from '../i18n/i18n';
import type { EntityRelation } from '@hyllahq/api-types/relationsContract';
import type { RelationOption } from './relationGroups';
import { Button } from '@hyllahq/components/Button';
import { CloseIcon, PlusIcon } from '@hyllahq/components/icons';
import { useToast } from '@hyllahq/components/Toast';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { errorMessage } from '../attributes/attributeQueries';
import { assetThumbnailUrl } from '../assets/assetFiles';
import { entityTypesQuery } from '../entities/entityTypeQueries';
import { api } from '../lib/apiClient';
import { relationTypesQuery } from '../relations/relationQueries';
import { AddRelationDialog } from './AddRelationDialog';
import styles from './ClassificationPanel.module.css';
import { ClassificationSection, ErrorBanner, RelationsIcon } from './ClassificationSection';
import { entityRelationsQuery } from './entityClassificationQueries';
import { groupRelations } from './relationGroups';
import { useWorkspaceId } from '../workspaces/currentWorkspace';

/** The main image of the related record, or the first letter of its title when it has none. */
const RelationThumbnail = ({ item }: { item: EntityRelation }) => {
  const workspace = useWorkspaceId();
  const image = item.other_image;
  const src = image
    ? `${assetThumbnailUrl(workspace, image.asset_id)}?v=${encodeURIComponent(image.updated_at)}`
    : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  return (
    <span className={styles.swatch} aria-hidden="true">
      {src !== null && failedSrc !== src ? (
        <img src={src} alt="" className={styles.swatchImage} onError={() => setFailedSrc(src)} />
      ) : item.restricted ? (
        '·'
      ) : (
        item.other_title.slice(0, 1).toUpperCase()
      )}
    </span>
  );
};

/** The relations of a record, grouped by type and direction, as cards. */
export const RelationsPanel = ({
  entityId,
  entityTitle,
  entityTypeCode,
  canEdit
}: {
  entityId: string;
  entityTitle: string;
  entityTypeCode: string;
  canEdit: boolean;
}) => {
  const structural = useStructuralEdits();
  const workspace = useWorkspaceId();
  const queryClient = useQueryClient();
  const toasts = useToast();
  const relations = useQuery(entityRelationsQuery(workspace, entityId));
  const types = useQuery(relationTypesQuery(workspace));
  const entityTypes = useQuery(entityTypesQuery(workspace));
  const [editing, setEditing] = useState<EntityRelation | null>(null);
  const [adding, setAdding] = useState<
    { typeCode: string; direction: RelationOption['direction'] } | 'any' | null
  >(null);
  const [failure, setFailure] = useState<{
    message: string;
    retry: () => void;
  } | null>(null);

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ['entities', 'relations', workspace]
    });

  type Item = NonNullable<typeof relations.data>[number];
  const remove = useMutation({
    mutationFn: async (item: Item) => {
      if (structural)
        await structural.stage({
          kind: 'relation.delete',
          entity_id: entityId,
          relation_id: item.relation.id,
          source_id: item.relation.source_id,
          target_id: item.relation.target_id
        });
      else await api.relations.delete({ workspace, id: item.relation.id });
    }
  });

  const removeWithUndo = async (item: Item) => {
    setFailure(null);
    try {
      await remove.mutateAsync(item);
    } catch (error) {
      setFailure({
        message: t('catalog.couldntSaveRemovingFailedNothing3', {
          other_title: item.other_title,
          errorMessage: errorMessage(error)
        }),
        retry: () => void removeWithUndo(item)
      });
      return;
    }
    await refresh();
    if (structural) return;
    const { relation } = item;
    toasts.add({
      title: t('catalog.removedRelationTo', { other_title: item.other_title }),
      description: t('catalog.bothRecordsStay'),
      actionProps: {
        children: 'Undo',
        onClick: () =>
          api.relations
            .create({
              workspace,
              type_code: relation.type_code,
              source_id: relation.source_id,
              target_id: relation.target_id,
              data: relation.data,
              sort_order: relation.sort_order
            })
            .then(refresh, error =>
              setFailure({
                message: t('catalog.couldntRestoreTheRelationTo', {
                  other_title: item.other_title,
                  errorMessage: errorMessage(error)
                }),
                retry: () => void removeWithUndo(item)
              })
            )
      }
    });
  };

  const groups = groupRelations(
    structural?.preview?.relations ?? relations.data ?? [],
    types.data ?? []
  );
  const typeLabel = (id: string) => entityTypes.data?.find(type => type.id === id)?.label ?? '';
  const loadFailure = relations.error ?? types.error;

  return (
    <ClassificationSection
      id="relations-heading"
      icon={<RelationsIcon />}
      title={t('catalog.relations')}
      count={t('catalog.relationCount', {
        count: (structural?.preview?.relations ?? relations.data)?.length ?? 0
      })}
      actions={
        canEdit && (
          <Button
            variant="outline"
            tone="neutral"
            size="sm"
            disabled={!types.data}
            onClick={() => setAdding('any')}
          >
            <PlusIcon />
            {t('catalog.addRelation')}
          </Button>
        )
      }
    >
      {loadFailure && (
        <ErrorBanner
          message={t('catalog.couldntLoadTheRelations', {
            errorMessage: errorMessage(loadFailure)
          })}
          actionLabel={t('catalog.retry')}
          onAction={() => {
            void relations.refetch();
            void types.refetch();
          }}
        />
      )}
      {failure && (
        <ErrorBanner
          message={failure.message}
          actionLabel={t('catalog.tryAgain')}
          onAction={() => {
            const { retry } = failure;
            setFailure(null);
            retry();
          }}
        />
      )}
      {groups.map(group => (
        <div key={group.key} className={styles.group}>
          <span className={styles.groupLabel}>{group.label}</span>
          <div className={styles.cards}>
            {group.relations.map(item => (
              <div key={item.relation.id} className={styles.relation}>
                <RelationThumbnail item={item} />
                <span className={styles.relationBody}>
                  {item.other === null ? (
                    <span className={styles.relationTitle}>{t('catalog.restrictedRecord')}</span>
                  ) : (
                    <Link
                      to="/$workspace/catalog/$entityTypeId/$entityId"
                      params={{
                        workspace,
                        entityTypeId: item.other.entity_type_id,
                        entityId: item.other.id
                      }}
                      search={{}}
                      className={styles.relationTitle}
                    >
                      {item.other_title}
                    </Link>
                  )}
                  <span className={styles.meta}>
                    {item.other !== null && <span>{typeLabel(item.other.entity_type_id)}</span>}
                    {Object.entries(item.relation.data).map(([key, value]) => (
                      <span key={key} className={styles.tag}>
                        {key}: {String(value)}
                      </span>
                    ))}
                  </span>
                </span>
                {canEdit && !item.restricted && (
                  <button
                    type="button"
                    className={styles.relationEdit}
                    aria-label={t('catalog.editRelationTo', { other_title: item.other_title })}
                    onClick={() => setEditing(item)}
                  />
                )}
                {canEdit && !item.restricted && (
                  <button
                    type="button"
                    className={`${styles.iconButton} ${styles.relationRemove}`}
                    title={t('common.remove')}
                    aria-label={t('catalog.removeRelationTo', { other_title: item.other_title })}
                    disabled={remove.isPending}
                    onClick={() => void removeWithUndo(item)}
                  >
                    <CloseIcon />
                  </button>
                )}
              </div>
            ))}
            {canEdit && (
              <button
                type="button"
                className={styles.addCard}
                aria-label={t('catalog.addRelation2', { toLowerCase: group.label.toLowerCase() })}
                onClick={() =>
                  setAdding({
                    typeCode: group.relations[0]!.relation.type_code,
                    direction: group.direction
                  })
                }
              >
                {t('catalog.add2')}
              </button>
            )}
          </div>
        </div>
      ))}
      {groups.length === 0 && !relations.isPending && (
        <p className={styles.empty}>{t('catalog.thisRecordHasNoRelations')}</p>
      )}
      {(adding !== null || editing !== null) && (
        <AddRelationDialog
          entityId={entityId}
          entityTitle={entityTitle}
          entityTypeCode={entityTypeCode}
          types={types.data ?? []}
          initial={adding === 'any' || adding === null ? undefined : adding}
          editing={editing ?? undefined}
          onClose={() => {
            setAdding(null);
            setEditing(null);
          }}
        />
      )}
    </ClassificationSection>
  );
};
