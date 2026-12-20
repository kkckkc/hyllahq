import type { PublicationStructurePreview } from '@hyllahq/api-types/workspacePublicationsContract';
import { t } from '../i18n/i18n';
import styles from './SharedWorkspaces.module.css';

export const StructureChanges = ({ changes }: { changes: PublicationStructurePreview }) =>
  changes.total > 0 && (
    <div>
      <h3>{t('workspacePublications.structureChanges', { total: changes.total })}</h3>
      <ul className={styles.list}>
        {changes.items.map(item => (
          <li key={`${item.id}/${item.field}`}>
            <strong>{item.title ?? item.id}</strong>
            {' · '}
            {item.field === 'family_id'
              ? t('workspacePublications.structureFamily')
              : t('workspacePublications.structureParent')}{' '}
            {item.from ?? t('workspacePublications.structureRoot')} →{' '}
            {item.to ?? t('workspacePublications.structureRoot')}
            {item.action === 'preserved' && <> · {t('workspacePublications.structurePreserved')}</>}
            {item.action === 'blocked' && <> · {t('workspacePublications.structureBlocked')}</>}
          </li>
        ))}
        {changes.total > changes.items.length && (
          <li>
            {t('workspacePublications.andMore', { count: changes.total - changes.items.length })}
          </li>
        )}
      </ul>
    </div>
  );
