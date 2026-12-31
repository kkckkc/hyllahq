import { useQuery } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { type RequirementOwner, useRequirementOwners } from '../entities/channelRequirements';
import { RequirementOwnerLink } from '../entities/RequirementOwnerLink';
import { t } from '../i18n/i18n';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';

/** Which records it holds for, when the name of the entity type or family does not say so. */
const scopeOf = (owner: RequirementOwner, owners: readonly RequirementOwner[]) => {
  if (owner.family !== null) return t('channels.requirementsFamily', { type: owner.entityType });
  return owners.some(other => other.family !== null && other.entityTypeId === owner.entityTypeId)
    ? t('channels.requirementsAllFamilies')
    : null;
};

/** The attributes a channel requires, by the entity type or family where that is set. */
export const ChannelRequirements = ({ channel }: { channel: string }) => {
  const { owners, loaded, error } = useRequirementOwners(channel);
  const attributes = useQuery(attributesQuery(useWorkspaceId()));
  const failure = error ?? attributes.error;
  return (
    <section aria-labelledby="channel-requirements" className={styles.panel}>
      <h2 id="channel-requirements">{t('channels.requirements')}</h2>
      <p className={styles.note}>{t('channels.requirementsHint')}</p>
      {failure && <p role="alert">{errorMessage(failure)}</p>}
      {loaded && owners.length === 0 && (
        <p className={styles.note}>{t('channels.requirementsNone')}</p>
      )}
      {loaded && attributes.data && owners.length > 0 && (
        <dl className={styles.facts} data-wide>
          {owners.map(owner => {
            const about = scopeOf(owner, owners);
            return (
              <div key={owner.familyId ?? owner.entityTypeId} className={styles.fact}>
                <dt>
                  <RequirementOwnerLink owner={owner} className={styles.textLink}>
                    {owner.family ?? owner.entityType}
                  </RequirementOwnerLink>
                  {about && <div className={styles.note}>{about}</div>}
                </dt>
                <dd>
                  {attributes.data
                    .filter(attribute => owner.attributeIds.includes(attribute.id))
                    .map(attribute => attribute.label)
                    .join(', ')}
                </dd>
              </div>
            );
          })}
        </dl>
      )}
    </section>
  );
};
