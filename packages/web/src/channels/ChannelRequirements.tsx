import { useQuery } from '@tanstack/react-query';
import { attributesQuery, errorMessage } from '../attributes/attributeQueries';
import { useRequirementOwners } from '../entities/channelRequirements';
import { RequirementOwnerLink } from '../entities/RequirementOwnerLink';
import { t } from '../i18n/i18n';
import { Pill } from '../lib/Pill';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './ChannelOverview.module.css';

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
        <ul className={styles.stack}>
          {owners.map(owner => (
            <li key={owner.familyId ?? owner.entityTypeId}>
              <RequirementOwnerLink owner={owner} className={styles.textLink}>
                {owner.family === null
                  ? owner.entityType
                  : t('channels.requirementsFamily', {
                      type: owner.entityType,
                      family: owner.family
                    })}
              </RequirementOwnerLink>
              <span className={styles.pills}>
                {attributes.data
                  .filter(attribute => owner.attributeIds.includes(attribute.id))
                  .map(attribute => (
                    <Pill key={attribute.id}>{attribute.label}</Pill>
                  ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
