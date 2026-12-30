import type { ReadinessIssue } from '@hyllahq/api-types/readinessContract';
import { Button } from '@hyllahq/components/Button';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useCan } from '../auth/workspaceAccess';
import { t } from '../i18n/i18n';
import { rulesQuery } from '../rules/ruleQueries';
import { useWorkspaceId } from '../workspaces/currentWorkspace';
import { type FixAction, fixesOf } from './readinessFix';
import styles from './ReadinessPanel.module.css';

/** Where an issue is fixed, as links, and the button that dismisses a rejection. */
export const ReadinessFixes = ({
  issue,
  channel,
  shownId,
  entityTypeId,
  canEdit,
  dismissing,
  onDismiss,
  onChannelSetup
}: {
  issue: ReadinessIssue;
  channel: string;
  /** The record to fix it on when several have it; see `fixesOf` */
  shownId: string;
  entityTypeId: string;
  canEdit: boolean;
  dismissing: boolean;
  onDismiss: (rejectionId: string) => void;
  /** Opens the settings of the channel on its own page; left out elsewhere */
  onChannelSetup?: () => void;
}) => {
  const workspace = useWorkspaceId();
  const isAdmin = useCan('schema.edit');
  const rules = useQuery({
    ...rulesQuery(workspace),
    enabled: isAdmin && issue.code === 'check'
  });

  const action = (fix: FixAction) => {
    switch (fix.kind) {
      case 'content':
        return (
          <Link
            key="content"
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: fix.entityId }}
            search={fix.focus}
            className={styles.action}
          >
            {canEdit ? t('readiness.editValue') : t('readiness.showValue')}
          </Link>
        );
      case 'assets':
        return (
          <Link
            key="assets"
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: fix.entityId }}
            search={{ tab: 'assets' }}
            className={styles.action}
          >
            {t('readiness.openAssets')}
          </Link>
        );
      case 'categories':
        return (
          <Link
            key="categories"
            to="/$workspace/catalog/$entityTypeId/$entityId"
            params={{ workspace, entityTypeId, entityId: fix.entityId }}
            search={{ tab: 'classification' }}
            className={styles.action}
          >
            {t('readiness.openCategories')}
          </Link>
        );
      case 'channel':
        if (!isAdmin) return null;
        return onChannelSetup ? (
          <Button key="channel" variant="outline" tone="neutral" size="sm" onClick={onChannelSetup}>
            {t('readiness.openChannel')}
          </Button>
        ) : (
          <Link
            key="channel"
            to="/$workspace/channels/$channel"
            params={{ workspace, channel }}
            search={{ tab: 'products' }}
            className={styles.action}
          >
            {t('readiness.openChannel')}
          </Link>
        );
      case 'rule': {
        const rule = rules.data?.find(({ id }) => id === fix.ruleId);
        return rule ? (
          <Link
            key="rule"
            to="/$workspace/rules/$code/edit"
            params={{ workspace, code: rule.code }}
            className={styles.action}
          >
            {t('readiness.openRule')}
          </Link>
        ) : null;
      }
      case 'dismiss':
        return canEdit ? (
          <Button
            key="dismiss"
            variant="ghost"
            size="sm"
            disabled={dismissing}
            onClick={() => onDismiss(fix.rejectionId)}
          >
            {t('readiness.dismiss')}
          </Button>
        ) : null;
    }
  };

  return <div className={styles.actions}>{fixesOf(issue, channel, shownId).map(action)}</div>;
};
