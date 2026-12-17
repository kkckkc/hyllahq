import type { AiProposalSource } from '@hyllahq/api-types/aiContract';
import { assetFileUrl } from '../assets/assetFiles';
import { t } from '../i18n/i18n';
import { rich } from '../i18n/rich';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import styles from './Ai.module.css';

/** The file a value was read from, and what in it says so. */
export const SourceNote = ({ source }: { source: AiProposalSource }) => {
  const workspace = useWorkspaceId();
  return (
    <span className={styles.meta}>
      {rich(t('ai.readFromFile'), {
        name: (
          <a href={assetFileUrl(workspace, source.asset_id)} target="_blank" rel="noreferrer">
            {source.name}
          </a>
        )
      })}
      {source.evidence && <q className={styles.evidence}>{source.evidence}</q>}
    </span>
  );
};
