import type { Channel } from '@hyllahq/api-types/channelsContract';
import { FILLED } from '@hyllahq/api-types/formatAttributes';
import { Link } from '@tanstack/react-router';
import { t } from '../i18n/i18n';
import { Note } from '../lib/Note';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type Layout, missingAttributes } from './formatLayout';
import styles from './Targets.module.css';

/** How many attributes a format requires that nothing is sent for, once that is known. */
export const MissingAttributes = ({
  layout,
  channel,
  listed = false
}: {
  layout: Layout;
  channel: Channel;
  /** Whether to name them, where they are not marked in a table */
  listed?: boolean;
}) => {
  const workspace = useWorkspaceId();
  const missing = missingAttributes(layout);
  const lacksImage = missing?.some(name => FILLED[layout.format][name] === 'main_image');
  return (
    <div role="status">
      {missing?.length === 0 && <Note>{t('targets.requiredComplete')}</Note>}
      {missing !== undefined && missing.length > 0 && (
        <Note tone="warn">
          <p>
            <strong>{t('targets.requiredMissing', { count: missing.length })}</strong>{' '}
            {t('targets.requiredMissingText')}
          </p>
          {listed && (
            <ul className={styles.missing}>
              {missing.map(name => (
                <li key={name}>
                  <code>{name}</code>
                </li>
              ))}
            </ul>
          )}
          {lacksImage && (
            <p>
              {t('targets.imagesWithoutUrl')}{' '}
              <Link
                to="/$workspace/channels/$channel"
                params={{ workspace, channel: channel.code }}
                search={{ tab: 'products' }}
              >
                {t('targets.showImageSettings')}
              </Link>
            </p>
          )}
        </Note>
      )}
    </div>
  );
};
